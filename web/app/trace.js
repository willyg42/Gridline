// Trace precedents and dependents. Ctrl+[ selects the cells the active cell's
// formula refers to, and Ctrl+] the formulas that refer to the active cell, as
// separate cells. Trace precedents and Trace dependents (right-click menu or
// the command palette) outline them instead, until Escape in the grid, Remove
// trace, or any edit. Only the loaded rows are looked at; a whole-column
// reference marks its column. The rules are in trace-model.js.
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { formulaCellKey, formulaReads, traceLocator } from "./cell-values.js";
import { selectSeparateCells } from "./grid-selection.js";
import { activeCellOf } from "./selection.js";
import { readsCell, traceSummary, wholeColumns } from "./trace-model.js";

// Most formulas Ctrl+] looks through, so a very large sheet stays responsive.
export const dependentFormulaLimit = 10000;

// The trace on screen. Cells are kept by row identity and column key, so a
// sort or a page load keeps them on their rows; `formulas` is the worksheet's
// own formulas, so another worksheet never shows this trace.
let shown = null;

function activeCell() {
	if (!state.page?.rows.length || state.pivotResult) return null;
	return activeCellOf(state.selection, state.pageRowNumbers);
}

// precedentsOf lists the loaded cells a formula refers to and the columns it
// reads whole, or null when the cell holds no formula.
export function precedentsOf(row, column, locator = traceLocator()) {
	const reads = formulaReads(row, column, locator);
	if (!reads) return null;
	const columns = wholeColumns(reads.formula.expression);
	return { cells: reads.cells.filter((cell) => !columns.includes(cell.column)), columns, unloaded: reads.unloaded };
}

// dependentsOf lists the loaded cells whose formulas refer to a cell, and
// whether the search stopped at the limit.
export function dependentsOf(row, column, limit = dependentFormulaLimit) {
	const locator = traceLocator();
	const columns = new Map(state.page.columns.map((candidate, index) => [candidate.key, index]));
	// The worksheet's formulas that sit on loaded rows, in grid order.
	const formulaCells = [];
	for (const key of Object.keys(state.formulas)) {
		const split = key.lastIndexOf("\u001f");
		const formulaRow = locator.rows.get(key.slice(0, split));
		const formulaColumn = columns.get(key.slice(split + 1));
		if (formulaRow !== undefined && formulaColumn !== undefined && !(formulaRow === row && formulaColumn === column)) formulaCells.push({ row: formulaRow, column: formulaColumn });
	}
	formulaCells.sort((left, right) => left.row - right.row || left.column - right.column);
	const found = [];
	for (const [checked, cell] of formulaCells.entries()) {
		if (checked >= limit) return { cells: found, stopped: true };
		const reads = precedentsOf(cell.row, cell.column, locator);
		if (reads && readsCell(reads, row, column)) found.push(cell);
	}
	return { cells: found, stopped: false };
}

function work(kind) {
	const cell = activeCell();
	if (!cell) {
		showToast("Tracing works on the cells of a connected table");
		return null;
	}
	if (kind === "precedents") {
		const reads = precedentsOf(cell.row, cell.column);
		if (!reads) {
			showToast("This cell holds no formula to trace");
			return null;
		}
		return { cell, cells: reads.cells, columns: reads.columns, summary: traceSummary(kind, { cells: reads.cells.length, columns: reads.columns.length, unloaded: reads.unloaded }) };
	}
	const { cells, stopped } = dependentsOf(cell.row, cell.column);
	return { cell, cells, columns: [], summary: traceSummary(kind, { cells: cells.length, stopped }) };
}

// selectTrace selects what a trace finds (Ctrl+[ and Ctrl+]).
export function selectTrace(kind) {
	const found = work(kind);
	if (!found) return;
	if (!found.cells.length) {
		showToast(found.columns.length ? `${found.summary}. Trace precedents outlines whole columns.` : found.summary);
		return;
	}
	selectSeparateCells(found.cells);
	showToast(found.summary);
}

// showTrace outlines what a trace finds and keeps it on screen.
export function showTrace(kind) {
	const found = work(kind);
	if (!found) return;
	const columnKey = (column) => state.page.columns[column].key;
	shown = {
		kind,
		formulas: state.formulas,
		source: formulaCellKey(found.cell.row, found.cell.column),
		cells: new Set(found.cells.map(({ row, column }) => formulaCellKey(row, column))),
		columns: new Set(found.columns.map(columnKey)),
	};
	actions.render();
	showToast(found.summary);
}

// forgetTrace drops the trace without redrawing; an edit calls it, since the
// cells a formula refers to may have changed.
export function forgetTrace() {
	shown = null;
}

export function removeTrace() {
	if (!tracing()) return false;
	shown = null;
	actions.render();
	return true;
}

export const tracing = () => Boolean(shown) && shown.formulas === state.formulas;

// traceClasses are the classes the grid gives a drawn cell while a trace shows.
export function traceClasses(row, column) {
	if (!tracing()) return [];
	const key = formulaCellKey(row, column);
	const classes = [];
	if (key === shown.source) classes.push("trace-source");
	if (shown.cells.has(key) || shown.columns.has(state.page.columns[column].key)) classes.push(shown.kind === "precedents" ? "trace-precedent" : "trace-dependent");
	return classes;
}
