// Restricting a column and lifting the restriction, as one step each in the
// undo order of cell edits, sorts and layouts. A step is
// { label, domain: "restriction", previous, next }, both sides
// { restriction, on }: `restriction` is what was restricted ({ source, key,
// label }), with how things were before (`made`) and what it took out of
// schedules (`schedules`). Undoing puts the column, the search and the pivots
// back; the schedules stay as they are, and the message says so.
import { state } from "./state.js";
import { elements } from "./elements.js";
import { actions } from "./actions.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { withoutRestriction, withRestriction } from "./column-layout.js";
import { restrictAcross, searchScopeWithout } from "./restricted-columns.js";
import { activeConnectedTable } from "./workbook-access.js";
import { automaticSearchColumnLimit, textTypes } from "./search-scope.js";
import { updateSearchScope } from "./search-scope-view.js";
import { forgetSheetCells } from "./sheet-cells.js";
import { keepOutOfSearch } from "./query-history.js";
import { forgetResults } from "./pivot-steps.js";
import { sheetsShowing } from "./pivot-restricted.js";
import { leaveOutEverywhere, putBackEverywhere } from "./pivot-put-back.js";
import { forgetPivotValues } from "./pivot-values.js";
import { hideRestrictedPivot, refreshPivotPanel } from "./pivot-panel.js";
import { isPivotActive } from "./worksheet-state.js";
import { noteChange } from "./change-log.js";
import { renderColumnPanel } from "./columns-panel.js";

const tablesOn = (source) => (state.worksheets || []).flatMap((sheet) => (sheet.objects || []).filter((object) => object.type === "connectedTable" && object.source === source));
const layoutOf = (table) => (table === activeConnectedTable() ? state.columnLayout : table.columnLayout);

// Steps of a sheet that is not showing wait here until it is shown: what it
// had read, its undo order included, is dropped when a column is restricted.
const held = new WeakMap();
export function takeHeldSteps(table) {
	const steps = held.get(table) || [];
	held.delete(table);
	return steps;
}

const isOf = (step, { source, key }) => step.domain === "restriction" && step.next.restriction.source === source && step.next.restriction.key === key;

// recordStep makes the change the last step here, and on each other sheet it
// changed; an earlier step for the column goes from those, so that a
// restriction is never undone twice.
function recordStep(step, others) {
	pushAction(state.editUndo, step, editHistoryLimit);
	state.editRedo = [];
	placeElsewhere(step, others);
}

function placeElsewhere(step, others) {
	forgetElsewhere(step.next.restriction);
	for (const table of others) {
		if (table.runtime?.editUndo) {
			pushAction(table.runtime.editUndo, step, editHistoryLimit);
			table.runtime.editRedo = [];
		} else held.set(table, [...(held.get(table) || []), step]);
	}
}

function forgetElsewhere(restriction) {
	const active = activeConnectedTable();
	for (const sheet of state.worksheets || []) {
		for (const table of sheet.objects || []) {
			if (table.type !== "connectedTable" || table === active) continue;
			const without = (steps) => (steps || []).filter((step) => !isOf(step, restriction));
			if (table.runtime?.editUndo) Object.assign(table.runtime, { editUndo: without(table.runtime.editUndo), editRedo: without(table.runtime.editRedo) });
			if (held.has(table)) held.set(table, without(held.get(table)));
		}
	}
}

// read asks for what changed: the rows when their columns did, else the pivot.
function read(rows, pivot, message) {
	if (rows) actions.resetPaging(message, { recordHistory: false });
	else if (pivot) actions.loadPivot({ automatic: true });
	else actions.render();
}

// restrictNow restricts the column on every sheet and takes it out of their
// pivots. It returns { pivots } (what each became), or null when the column
// is the last one showing.
function restrictNow(restriction, how = "") {
	const { source, key, label } = restriction;
	const active = activeConnectedTable();
	const here = state.source === source;
	const change = here ? withRestriction(state.columnLayout, key) : null;
	if (here && !change) return null;
	const made = { layouts: new Map(tablesOn(source).map((table) => [table, { hidden: Boolean(layoutOf(table)?.hidden?.includes(key)), pinned: [...(layoutOf(table)?.pinned || [])] }])) };
	const wasShown = here && !state.columnLayout.hidden.includes(key);
	// What formulas elsewhere remember of a pivot that shows it goes too.
	const showing = sheetsShowing(state.worksheets, source, key);
	if (here) Object.assign(state.columnLayout, change);
	restrictAcross(state.worksheets, source, key, true, here ? active : null);
	let searchChanged = false;
	if (here) {
		const scopeWithout = (searchColumns) => searchScopeWithout(searchColumns, state.availableColumns, key, { textTypes, limit: automaticSearchColumnLimit, restricted: new Set(state.columnLayout.restricted || []) });
		const scope = scopeWithout(state.searchColumns);
		searchChanged = scope.join("\u001f") !== state.searchColumns.join("\u001f");
		made.search = { table: active, before: [...state.searchColumns], after: scope };
		made.queries = [...state.editUndo, ...state.editRedo].filter((action) => action.domain === "query").map((action) => ({ action, previous: [...(action.previous.searchColumns || [])], next: [...(action.next.searchColumns || [])] }));
		state.searchColumns = scope;
		updateSearchScope();
		keepOutOfSearch(scopeWithout);
	}
	restriction.made = made;
	forgetResults();
	for (const id of showing) forgetPivotValues(id);
	// So do the rows that formulas on other sheets read of it.
	forgetSheetCells();
	hideRestrictedPivot();
	const pivots = leaveOutEverywhere();
	const changed = pivots.filter((each) => !each.stuck);
	// The names here hold no condition's value: the history keeps them.
	noteChange({ action: "restrict", source, text: `Restricted ${label}${how}${changed.map((each) => `; the pivot on ${each.sheet.name} ${each.plain}`).join("")}`, columns: [key] });
	return { pivots, rows: wasShown || (searchChanged && Boolean(state.search)), pivot: pivots.some((each) => each.active) };
}

// liftNow lifts it. `putBack` (an undo) also shows the column where it showed.
function liftNow(restriction, how = "", putBack = false) {
	const { source, key, label, made } = restriction;
	const active = activeConnectedTable();
	const here = state.source === source;
	if (here) {
		Object.assign(state.columnLayout, withoutRestriction(state.columnLayout, key));
		if (!state.columnLayout.restricted.length) delete state.columnLayout.restricted;
	}
	restrictAcross(state.worksheets, source, key, false, here ? active : null);
	let rows = false;
	if (putBack) {
		for (const [table, before] of made?.layouts || []) {
			const layout = layoutOf(table);
			if (!layout || before.hidden || !layout.hidden?.includes(key)) continue;
			const without = before.pinned.filter((pinned) => pinned !== key);
			const pinned = before.pinned.includes(key) && JSON.stringify(layout.pinned || []) === JSON.stringify(without) ? before.pinned : layout.pinned;
			const shown = { ...layout, hidden: layout.hidden.filter((hidden) => hidden !== key), pinned };
			if (table === active) {
				Object.assign(state.columnLayout, shown);
				rows = true;
			} else {
				table.columnLayout = shown;
				table.runtime = null;
			}
		}
		if (made?.search?.table === active && here) {
			const { before, after } = made.search;
			const back = (now) => (JSON.stringify(now || []) === JSON.stringify(after) ? [...before] : now);
			const restored = back(state.searchColumns);
			if (state.search && restored !== state.searchColumns) rows = true;
			state.searchColumns = restored;
			if (state.queryBaseline) state.queryBaseline = { ...state.queryBaseline, searchColumns: back(state.queryBaseline.searchColumns) };
			for (const { action, previous, next } of made.queries || []) Object.assign(action, { previous: { ...action.previous, searchColumns: previous }, next: { ...action.next, searchColumns: next } });
			updateSearchScope();
		}
	}
	forgetResults();
	const pivots = putBackEverywhere(source, key);
	for (const each of pivots) forgetPivotValues(each.sheet.id);
	noteChange({ action: "lift", source, text: `Lifted the restriction on ${label}${how}` });
	return { pivots, rows, pivot: pivots.some((each) => each.active && !each.changed) };
}

function finish(result, message) {
	actions.persistWorkbook();
	renderColumnPanel();
	if (result.pivot || isPivotActive(state.pivot)) refreshPivotPanel();
	read(result.rows, result.pivot, message);
}

// restrictStep and liftStep are the dialog's two answers. Each returns what
// it did ({ restriction, pivots }), or null when it could not.
export function restrictStep(key, label) {
	const restriction = { source: state.source, key, label };
	const result = restrictNow(restriction);
	if (!result) return null;
	recordStep({ label: `Restricting ${label}`, domain: "restriction", previous: { restriction, on: false }, next: { restriction, on: true } }, othersOf(state.source, result.pivots));
	finish(result, "Updating Snowflake projection…");
	return { restriction, pivots: result.pivots };
}
export function liftStep(key, label) {
	const last = [...state.editUndo].reverse().find((step) => isOf(step, { source: state.source, key }) && step.next.on);
	const restriction = { source: state.source, key, label, schedules: last?.next.restriction.schedules };
	const result = liftNow(restriction);
	recordStep({ label: `Lifting the restriction on ${label}`, domain: "restriction", previous: { restriction, on: true }, next: { restriction, on: false } }, othersOf(state.source, result.pivots));
	finish(result, "");
	return { restriction, pivots: result.pivots };
}

// othersOf are the other tables it changed: those of its source, and pivots
// elsewhere compared with it.
function othersOf(source, pivots) {
	const active = activeConnectedTable();
	return [...new Set([...tablesOn(source), ...pivots.filter((each) => !each.changed).map((each) => each.table)])].filter((table) => table !== active);
}

// keptPivots names the pivots changed since the restriction, which stay as
// they are when it goes, or "".
export function keptPivots(pivots) {
	const names = pivots.filter((each) => each.changed).map((each) => each.sheet.name);
	return names.length ? ` The pivot on ${names.join(" and ")} was changed since, so it stays as it is.` : "";
}

// restoreRestriction is a step undone or redone (cell-edits.js). `after` tells
// the schedules and says what they do (restrict-column.js).
export const restrictionHooks = { after: null, mayLift: null };
export function restoreRestriction(side) {
	const { restriction, on } = side;
	const step = [...state.editUndo, ...state.editRedo].find((each) => each.domain === "restriction" && each.next.restriction === restriction);
	const asked = on ? null : restrictionHooks.mayLift?.(restriction.source, restriction.key, step?.next.on === on ? "redo" : "undo");
	if (!asked) return restoreNow(side);
	return asked.then((may) => (may ? restoreNow(side) : putStepBack(step)));
}

// putStepBack returns a step that was not taken to the pile it came from.
function putStepBack(step) {
	const from = state.editRedo.includes(step) ? "editRedo" : state.editUndo.includes(step) ? "editUndo" : "";
	if (!from) return;
	state[from] = state[from].filter((each) => each !== step);
	pushAction(from === "editRedo" ? state.editUndo : state.editRedo, step, editHistoryLimit);
	actions.render();
}

function restoreNow({ restriction, on }) {
	const step = [...state.editUndo, ...state.editRedo].find((each) => each.domain === "restriction" && each.next.restriction === restriction);
	const redone = step?.next.on === on;
	const how = redone ? ", by redo" : ", by undo";
	const result = on ? restrictNow(restriction, how) : liftNow(restriction, how, Boolean(restriction.made));
	if (!result) {
		actions.showToast("At least one column must remain visible");
		return;
	}
	// Done again, it can be undone on any sheet it changed.
	if (redone) placeElsewhere(step, othersOf(restriction.source, result.pivots));
	else forgetElsewhere(restriction);
	if (elements.restrictColumnDialog?.open) elements.restrictColumnDialog.close();
	finish(result, on ? "Updating Snowflake projection…" : "Reading the column again…");
	restrictionHooks.after?.({ restriction, on, redone, label: step?.label || "", pivots: result.pivots });
}
