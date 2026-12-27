// Changes to a pivot's definition, whoever makes them (the panel's Update, a
// click on a heading, an offer in the banner): each is a step for Ctrl+Z, and
// the pivot that was showing stays on screen, greyed, until the new one is
// built or the build is cancelled. The results lately shown are kept a while,
// so undoing a step asks Snowflake nothing.
import { state } from "./state.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { activeConnectedTable } from "./workbook-access.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";

// pivotSnapshot is a pivot worksheet's definition, for a step to put back.
export function pivotSnapshot() {
	return { pivot: structuredClone(state.pivot), pivotSheet: Boolean(activeConnectedTable()?.pivotSheet), collapsed: [...(state.pivotCollapsed || [])] };
}

// Runtime only, as every result is: few, and bounded by the values in them.
const maximumKept = 8;
const maximumKeptValues = 1_000_000;
const kept = new Map();

const valuesIn = (result) => [result.leaf, result.rowTotals, result.columnTotals, ...(result.levelTotals || []).flatMap((level) => [level.rows, level.cells])]
	.reduce((total, part) => total + ((part?.rows?.length || 0) * Math.max(1, part?.columns?.length || 1)), 0);

// keyFor names everything a result depends on: the pivot, and the rows it is of.
// An added connection's label has its role; changing the main one reloads the page.
function keyFor(pivot) {
	const table = activeConnectedTable();
	return JSON.stringify([state.activeWorksheetId, table?.connection || "", table?.asOf || "", state.source, state.search || "", state.searchColumns || [], state.filters || [], calculatedColumnSpecs(state.calculatedColumns || [], state.worksheets || []), pivot]);
}

// keepResult remembers the result on screen as the applied pivot's. One out
// of date is of other rows, so it is not kept.
export function keepResult() {
	if (!state.pivotResult || state.pivotStale) return;
	const key = keyFor(state.pivot);
	kept.delete(key);
	kept.set(key, { result: state.pivotResult, values: valuesIn(state.pivotResult) });
	let held = [...kept.values()].reduce((total, each) => total + each.values, 0);
	for (const [oldest, { values }] of kept) {
		if (kept.size <= maximumKept && held <= maximumKeptValues) break;
		kept.delete(oldest);
		held -= values;
	}
}

// keptResult is the result kept for the applied pivot over the rows as they are, or null.
export const keptResult = () => kept.get(keyFor(state.pivot))?.result || null;

// forgetResults drops them all: a refresh asks for the data as it is now.
export const forgetResults = () => kept.clear();

// holdPivot is called before the pivot changes to one that must be read: the
// one on screen steps aside but stays there. A change made while another is
// building keeps the pivot from before both.
export function holdPivot() {
	if (state.pivotResult) {
		keepResult();
		state.pivotHeld = { sheet: state.activeWorksheetId, epoch: state.requestEpoch, pivot: state.pivot, result: state.pivotResult, collapsed: state.pivotCollapsed, stale: state.pivotStale, takeBack: [] };
	}
	state.pivotResult = null;
	state.pivotStale = false;
}

// heldPivot is the pivot kept on screen while its replacement builds, or null:
// none once the worksheet, its rows or its search changed.
export function heldPivot() {
	const held = state.pivotHeld;
	return held && !state.pivotResult && held.sheet === state.activeWorksheetId && held.epoch === state.requestEpoch ? held : null;
}

// asHeld runs draw with that pivot as the applied one, for the rows a scroll
// draws of it meanwhile.
export function asHeld(held, draw) {
	const now = { pivot: state.pivot, pivotResult: state.pivotResult, pivotCollapsed: state.pivotCollapsed };
	Object.assign(state, { pivot: held.pivot, pivotResult: held.result, pivotCollapsed: held.collapsed });
	try {
		return draw();
	} finally {
		Object.assign(state, now);
	}
}

// putBackHeld makes the held pivot the applied one again, when its
// replacement was cancelled, and takes back the steps that replaced it. False
// when there is none.
export function putBackHeld() {
	const held = heldPivot();
	state.pivotHeld = null;
	if (!held) return false;
	Object.assign(state, { pivot: held.pivot, pivotResult: held.result, pivotCollapsed: held.collapsed, pivotStale: held.stale, pivotStatus: held.stale ? "outdated" : "" });
	for (const takeBack of held.takeBack.reverse()) takeBack();
	return true;
}

// recordPivotStep puts the change since `previous` on the undo stack. It does
// nothing when the pivot is as it was.
export function recordPivotStep(label, previous) {
	const next = pivotSnapshot();
	if (JSON.stringify(previous.pivot) === JSON.stringify(next.pivot)) return;
	const step = { label, domain: "pivot", previous, next };
	const redo = state.editRedo;
	pushAction(state.editUndo, step, editHistoryLimit);
	state.editRedo = [];
	heldPivot()?.takeBack.push(() => {
		if (state.editUndo.at(-1) !== step) return;
		state.editUndo.pop();
		state.editRedo = redo;
	});
}

// noteRestored is called as undo or redo puts a snapshot back, its step moved
// to the other stack already: cancelling the read moves it back.
export function noteRestored(snapshot) {
	const undone = state.editRedo.at(-1);
	const redone = state.editUndo.at(-1);
	const [from, to, step] = undone?.previous === snapshot ? ["editRedo", "editUndo", undone] : redone?.next === snapshot ? ["editUndo", "editRedo", redone] : [];
	if (!step) return;
	heldPivot()?.takeBack.push(() => {
		if (state[from].at(-1) === step) state[to].push(state[from].pop());
	});
}

// changePivot applies a change to the pivot as one step and reads it. A sort
// that can be drawn from the result already here says so with `read` false.
export function changePivot(next, label, { read = true } = {}) {
	const previous = pivotSnapshot();
	if (read) holdPivot();
	else keepResult();
	state.pivot = next;
	recordPivotStep(label, previous);
}

// shownRead is when what is on screen was read: { at, before }, where before
// says that "all" or "some" of a pivot's figures were read earlier than it was
// asked for (the server held them), and `at` is when the oldest were. A pivot kept in view over newer rows keeps its own time.
export function shownRead(table) {
	const result = state.pivotResult;
	return result?.readAt ? { at: result.readAt, before: result.readBefore || "" } : { at: table?.lastRefreshedAt || "", before: "" };
}
