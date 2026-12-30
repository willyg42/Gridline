// The right-click menu on a pivot's cells: copy what is selected (with its
// headings and row labels, if asked), sort the rows
// by the value or the label clicked, show the rows behind it, and open the
// value's settings, its number format, conditional formatting or the Pivot
// panel. It calls what the headings, the double-click and the panels already do.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { emailOffered } from "./email-offer.js";
import { showToast } from "./toast.js";
import { openPivotFieldMenu } from "./pivot-field-menu.js";
import { pickPivotCell, pivotGroupAt, togglePivotGroup, writePivotSelection, writePivotShown } from "./pivot-selection.js";
import { sortPivotLabelsTo, sortPivotRowsBy, sortProblem } from "./pivot-grid.js";
import { compareFromHeading, headingComparison, openPivotSettings, openPivotValueSettings, updatePivotNow } from "./pivot-panel.js";
import { openConditionalFormatPanel } from "./conditional-format.js";
import { openNoteEditor } from "./cell-notes.js";
import { activeColumnSort, shownOrder } from "./pivot-draft.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { openSortOrder } from "./sort-order-dialog.js";
import { orderableColumn } from "./sort-order.js";

// pivotCellMenu is what the menu offers for a cell: kind is "value", "label"
// or "other"; measure is the value's index (or -1), drill whether the cell
// has rows behind it, sorted the rows' current order, and collapse and expand
// the names of the groups of rows that can be closed or opened from there.
export function pivotCellMenu({ kind, measure = -1, drill = false, sorted = {}, hasNote = false, collapse = "", expand = "", email = false }) {
	const entries = [{ id: "copy", label: "Copy" }, { id: "copy-headers", label: "Copy with headers" }, { id: "copy-shown", label: "Copy as shown" }, { id: "copy-shown-headers", label: "Copy as shown with headers" }];
	if (kind === "value" && measure >= 0) {
		entries.push(
			...valueSorts(sorted.measure === measure ? sorted.direction : "", sorted.problem),
		);
	}
	if (kind === "label") {
		entries.push(
			{ id: "label-asc", label: "Sort A to Z", disabled: sorted.labels === "asc", reason: "The rows are in this order" },
			{ id: "label-desc", label: "Sort Z to A", disabled: sorted.labels === "desc", reason: "The rows are in this order" },
		);
	}
	if (kind === "value" || kind === "label") entries.push({ id: "drill", label: "Show the rows behind this", disabled: !drill, reason: "A total covers many cells; double-click a cell inside the pivot instead" });
	if (kind === "value" && measure >= 0) {
		entries.push({ id: "number-format", label: "Number format…" });
		entries.push({ id: "conditional-format", label: "Conditional formatting…" });
		entries.push({ id: "value-settings", label: "Value field settings…" });
		entries.push({ id: "note", label: hasNote ? "Edit note…" : "New note…" });
	}
	if (collapse) entries.push({ id: "collapse", label: `Collapse ${collapse}`, keys: "Alt+Shift+ArrowLeft" });
	if (expand) entries.push({ id: "expand", label: `Expand ${expand}`, keys: "Alt+Shift+ArrowRight" });
	entries.push({ id: "update", label: "Update pivot", keys: "Alt+F5" });
	if (email) entries.push({ id: "email", label: "Email this pivot…" });
	entries.push({ id: "settings", label: "Pivot settings…" });
	return entries;
}

function describe(cell) {
	const drillButton = cell.querySelector?.(".pivot-drill, button[aria-label^='Show underlying rows']");
	if (cell.classList.contains("pivot-value")) return { kind: "value", measure: cell.dataset.measure === undefined ? -1 : Number(cell.dataset.measure), drill: cell.dataset.drill !== undefined, hasNote: cell.classList.contains("has-note") };
	if (cell.classList.contains("pivot-row-label") || cell.classList.contains("pivot-field-label")) return { kind: "label", drill: Boolean(drillButton) };
	return { kind: "other" };
}

// sorts runs a menu's sort, if that is what was chosen. The menu had the
// keyboard: it goes back to the grid first, not to the page.
function sorts(id, measure, column = null) {
	if (!["sort-desc", "sort-asc", "label-asc", "label-desc"].includes(id)) return false;
	elements.grid.focus({ preventScroll: true });
	if (id.startsWith("label-")) sortPivotLabelsTo(id === "label-asc" ? "asc" : "desc");
	else sortPivotRowsBy(measure, id === "sort-desc" ? "desc" : "asc", column);
	return true;
}

// copyPivotCells copies the pivot's selected cells: by "copy", "copy-headers",
// "copy-shown" or "copy-shown-headers".
export function copyPivotCells(id) {
	const headers = id.endsWith("-headers");
	const shown = id.startsWith("copy-shown");
	elements.grid.focus({ preventScroll: true });
	// The copy goes wherever the page's text selection is, so this one copy is
	// caught at the document and given the pivot's selected cells.
	let written = false;
	const write = (event) => {
		event.preventDefault();
		event.stopImmediatePropagation();
		written = (shown ? writePivotShown : writePivotSelection)(event.clipboardData, { headers });
	};
	document.addEventListener("copy", write, { capture: true, once: true });
	const copied = document.execCommand?.("copy");
	document.removeEventListener("copy", write, { capture: true });
	if (!copied) showToast(shown ? "The browser did not allow that copy" : "Press Ctrl+C to copy the selected cells");
	else if (!written) showToast("Select cells of the pivot to copy");
}

function run(id, cell, measure) {
	if (["copy", "copy-headers", "copy-shown", "copy-shown-headers"].includes(id)) {
		copyPivotCells(id);
	} else if (sorts(id, measure, cell.pivotColumn || null)) return;
	else if (id === "collapse" || id === "expand") togglePivotGroup(id === "collapse");
	else if (id === "drill") {
		const button = cell.querySelector(".pivot-drill, button[aria-label^='Show underlying rows']");
		if (button) button.click();
		else cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	} else if (id === "value-settings") openPivotValueSettings(measure);
	else if (id === "number-format") {
		// The value's format lives in its settings; open them at that list.
		openPivotValueSettings(measure);
		elements.pivotValueFormat?.focus();
	} else if (id === "conditional-format") openConditionalFormatPanel({ columnIndex: measure });
	else if (id === "note") openNoteEditor();
	else if (id === "update") {
		elements.grid.focus({ preventScroll: true });
		updatePivotNow();
	}
	else if (id === "email") {
		elements.grid.focus({ preventScroll: true });
		actions.emailPivot();
	}
	else if (id === "settings") openPivotSettings();
}

// valueSorts are a menu's two sorts by a value: `direction` is the order the
// rows are in by it already, and `problem` why they cannot be.
export function valueSorts(direction, problem = "") {
	return [["desc", "Sort largest to smallest"], ["asc", "Sort smallest to largest"]].map(([way, label]) => ({
		id: `sort-${way}`, label, disabled: Boolean(problem) || direction === way, reason: problem || "The rows are in this order",
	}));
}

// sortedBy is the order the rows are in by a value under `column` (null for
// the total), or "" when they are in another. A Top N or a value rule keeps
// only some rows, so sorting is still offered.
export function sortedBy(pivot, measure, column) {
	const rule = pivot.rowRule;
	if (!rule || rule.limit || rule.operator || rule.measureIndex !== measure) return "";
	return (activeColumnSort(pivot)?.key || "") === (column?.key || "") ? shownOrder(rule) : "";
}

// orderEntries are the heading menu's "Custom order…", one for each text field
// among `keys` (a heading over several names each).
export function orderEntries(keys, columns, restricted = []) {
	const fields = (keys || []).map((key) => columns.find((column) => column.key === key)).filter((column) => orderableColumn(column) && !restricted.includes(column.key));
	return fields.map((column) => ({ id: `order:${column.key}`, label: fields.length > 1 ? `Custom order of ${column.label}…` : "Custom order…" }));
}

// headingFields are the fields a heading's labels come from: a row heading's
// own, or all of them where one heading stands over several; the column fields
// for a heading over the columns.
function headingFields(heading, labels, column) {
	const { rows = [], columns = [] } = state.pivot;
	if (!labels) return column || heading.classList.contains("pivot-band-cell") ? columns : [];
	const headings = [...heading.parentElement.children].filter((cell) => cell.dataset.sortsLabels !== undefined);
	return headings.length === rows.length ? [rows[headings.indexOf(heading)]] : rows;
}

// chooseOrder opens the Custom order dialog for a pivot field. Rows ranked by a
// value would hide the order, so a row field's are put in label order with it.
function chooseOrder(key, labels) {
	const field = state.availableColumns.find((column) => column.key === key);
	const rule = state.pivot.rowRule;
	const ranked = Boolean(rule) && !rule.limit && !rule.operator;
	elements.grid.focus({ preventScroll: true });
	openSortOrder(field, labels && (ranked || state.pivot.labelSort === "desc") ? () => sortPivotLabelsTo("asc") : undefined);
}

// headingMenu is the menu of a pivot's heading: a row field's heading sorts
// the rows by label, a value's by it, in the total or under its column (Sep
// 2026), as clicking them does.
function headingMenu(heading, event) {
	const labels = heading.dataset.sortsLabels !== undefined;
	const measure = heading.dataset.measure === undefined ? -1 : Number(heading.dataset.measure);
	// The line above the values' names: Sep 2026, over its sales and change.
	const band = heading.classList.contains("pivot-band-cell") && !heading.classList.contains("pivot-total-cell");
	if (!labels && !band && measure < 0) return false;
	event.preventDefault();
	const column = heading.pivotColumn || null;
	const entries = labels
		? [
			{ id: "label-asc", label: "Sort A to Z", disabled: state.pivot.labelSort === "asc", reason: "The rows are in this order" },
			{ id: "label-desc", label: "Sort Z to A", disabled: state.pivot.labelSort === "desc", reason: "The rows are in this order" },
		]
		: band ? [] : valueSorts(sortedBy(state.pivot, measure, column), sortProblem(measure, column?.key));
	const comparison = labels || band || column ? headingComparison(labels ? "rows" : "columns") : null;
	if (comparison) entries.push({ id: "compare", label: comparison.label });
	if (!isBlankSheetSource(state.source)) entries.push(...orderEntries(headingFields(heading, labels, column), state.availableColumns, state.columnLayout.restricted));
	entries.push({ id: "settings", label: "Pivot settings…" });
	const rect = heading.getBoundingClientRect();
	const x = event.clientX || rect.left + 12;
	const y = event.clientY || rect.bottom;
	const anchor = { getBoundingClientRect: () => ({ left: x, bottom: y - 2 }), focus: () => elements.grid.focus({ preventScroll: true }) };
	openPivotFieldMenu(anchor, "", entries, (id) => {
		if (sorts(id, measure, column)) return;
		if (id.startsWith("order:")) chooseOrder(id.slice("order:".length), labels);
		else if (id === "compare") {
			elements.grid.focus({ preventScroll: true });
			compareFromHeading(comparison.column);
		} else if (id === "settings") openPivotSettings();
	}, "Pivot heading actions");
	return true;
}

function onContextMenu(event) {
	if (!state.pivotResult || elements.pivotBanner.hidden) return;
	const heading = event.target?.closest?.("thead th");
	if (heading && elements.grid.contains?.(heading) && headingMenu(heading, event)) return;
	const fromKeyboard = event.target === elements.grid;
	const cell = pickPivotCell(fromKeyboard ? null : event.target);
	if (!cell) return;
	event.preventDefault();
	const about = describe(cell);
	const sorted = { measure: about.measure, direction: sortedBy(state.pivot, about.measure, cell.pivotColumn), problem: sortProblem(about.measure, cell.pivotColumn?.key), labels: state.pivot.labelSort || "" };
	const rect = cell.getBoundingClientRect();
	const x = event.clientX || rect.left + 12;
	const y = event.clientY || rect.bottom;
	// The menu opens at the pointer; Escape puts the focus back on the grid.
	const anchor = { getBoundingClientRect: () => ({ left: x, bottom: y - 2 }), focus: () => elements.grid.focus({ preventScroll: true }) };
	openPivotFieldMenu(anchor, "", pivotCellMenu({ ...about, sorted, collapse: pivotGroupAt(cell, true)?.label, expand: pivotGroupAt(cell, false)?.label, email: emailOffered() }), (id) => run(id, cell, about.measure), "Pivot cell actions");
}

export function registerPivotContextMenu() {
	elements.grid.addEventListener("contextmenu", onContextMenu);
	elements.grid.addEventListener("keydown", (event) => {
		if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
		if (!state.pivotResult || elements.pivotBanner.hidden) return;
		event.preventDefault();
		onContextMenu({ target: elements.grid, clientX: 0, clientY: 0, preventDefault() {} });
	});
}
