import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient }, { elements }, sel, { forgetColumnTotals }] = await loadBrowserModules(["./state.js", "./elements.js", "./grid-selection.js", "./column-totals.js"]);

function setUp() {
	const calls = fakeActions({ renderFormattingToolbar: () => {}, globalRowNumber: (row) => row + 1 });
	state.availableColumns = [];
	state.calculatedColumns = [];
	state.page = {
		columns: [{ key: "net", label: "Net", type: "number" }, { key: "name", label: "Name", type: "text" }, { key: "pct", label: "Pct", type: "percent" }],
		rows: [{ net: 10, name: "x", pct: 0.5 }, { net: 20, name: "", pct: "n/a" }, { net: 30, name: "z", pct: 0.25 }, { net: null, name: "w", pct: 1 }],
		rowIds: ["a", "b", "c", "d"],
	};
	state.pageRowNumbers = [1, 2, 3, 4];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.virtualWindow = { start: 0, end: 4 };
	state.virtualColumnWindow = { renderedIndices: [0, 1, 2] };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	state.formulaEditing = true;
	elements.body = { querySelector: () => null };
	elements.head = { querySelector: () => null };
	elements.grid.focus = () => {};
	elements.selectionSummary = { textContent: "" };
	elements.reference = { value: "" };
	elements.formula = { value: "", classList: { toggle() {} } };
	return calls;
}

test("selecting a cell moves both ends of the selection and keeps it on the page", () => {
	setUp();
	sel.selectCell(2, 1);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 2, anchorColumn: 1, focusRow: 2, focusColumn: 1 });
	sel.selectCell(99, -4);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 3, anchorColumn: 0, focusRow: 3, focusColumn: 0 });
});

test("extending keeps the anchor and moves the focus", () => {
	setUp();
	sel.selectCell(1, 1);
	sel.selectCell(3, 2, { extend: true });
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 3, focusColumn: 2 });
	sel.extendCellSelection(0, 0);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 0, focusColumn: 0 });
});

test("with no rows loaded selecting a cell or everything does nothing", () => {
	setUp();
	state.page.rows = [];
	const before = { ...state.selection };
	sel.selectCell(1, 1);
	sel.selectAllCells();
	assert.deepEqual(state.selection, before);
});

test("selecting a row spans every column, and extending keeps the first row", () => {
	setUp();
	sel.selectRow(1);
	assert.deepEqual(state.selection, { mode: "rows", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 0 }, "the row's first cell is active");
	sel.selectRow(3, true);
	assert.deepEqual(state.selection, { mode: "rows", anchorRow: 1, anchorColumn: 2, focusRow: 3, focusColumn: 0 });
	sel.selectRow(2, false, 1);
	assert.equal(state.selection.focusColumn, 1, "Shift+Space keeps the active cell's column");
});

test("selecting a column spans every row, and extending keeps the first column", () => {
	setUp();
	sel.selectColumn(1);
	assert.deepEqual(state.selection, { mode: "columns", anchorRow: 3, anchorColumn: 1, focusRow: 0, focusColumn: 1 }, "the column's first cell is active, so the formula bar shows it");
	sel.selectColumn(2, true);
	assert.deepEqual(state.selection, { mode: "columns", anchorRow: 3, anchorColumn: 1, focusRow: 0, focusColumn: 2 });
	sel.selectColumn(1, false, 2);
	assert.equal(state.selection.focusRow, 2, "Ctrl+Space keeps the active cell's row");
});

test("select all covers the loaded page", () => {
	setUp();
	sel.selectCell(2, 1);
	sel.selectAllCells();
	assert.deepEqual(state.selection, { mode: "all", anchorRow: 3, anchorColumn: 2, focusRow: 2, focusColumn: 1 }, "the active cell stays where it was");
	assert.deepEqual(sel.selectionBounds(), { startRow: 0, endRow: 3, startColumn: 0, endColumn: 2 });
	assert.equal(sel.selectedCellCount(), 12);
});

test("the summary counts filled cells and totals only numeric columns", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 1 };
	sel.renderSelectionSummary();
	// net: 10, 20, 30 (null is empty); name: x, z, w (one blank) => 6 filled cells.
	assert.equal(elements.selectionSummary.textContent, "Count 6  ·  Sum 60  ·  Average 20  ·  Min 10  ·  Max 30");
});

test("a column selection is totalled over every row in Snowflake, saying so while it works", async (t) => {
	const { totals: unstubbed } = querySessionClient;
	t.after(() => { querySessionClient.totals = unstubbed; });
	setUp();
	forgetColumnTotals();
	state.page.nextCursor = "more";
	state.exactCount = 5000;
	const asked = [];
	querySessionClient.totals = async (query, columns) => { asked.push(columns); return { rows: 5000, count: 4990, numbers: 4990, sum: 1234.5, average: 0.25, minimum: 0, maximum: 9 }; };
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelectionSummary();
	assert.equal(elements.selectionSummary.textContent, "Loaded rows only (4), totalling all rows…  ·  Count 3  ·  Sum 60  ·  Average 20  ·  Min 10  ·  Max 30");
	await new Promise((resolve) => setTimeout(resolve, 260));
	assert.deepEqual(asked, [["net"]]);
	assert.match(elements.selectionSummary.textContent, /^All 5,000 rows  ·  Count 4,990  ·  Sum 1,234\.5/);
	sel.renderSelectionSummary();
	assert.equal(asked.length, 1, "the answer is remembered for the same columns and query");
	state.exactCount = null;
});

test("a whole-column total read elsewhere answers the summary at once and is not asked again", async (t) => {
	const { totals: unstubbed } = querySessionClient;
	t.after(() => { querySessionClient.totals = unstubbed; });
	setUp();
	forgetColumnTotals();
	const { expectWholeColumnTotals } = await import("./column-totals.js");
	state.page.nextCursor = "more";
	state.exactCount = 5000;
	const asked = [];
	querySessionClient.totals = async (query, columns) => { asked.push(columns); return null; };
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	const share = expectWholeColumnTotals(["net"], () => sel.renderSelectionSummary());
	sel.renderSelectionSummary();
	assert.match(elements.selectionSummary.textContent, /^Loaded rows only \(4\), totalling all rows…/);
	share.settle({ rows: 5000, count: 4990, numbers: 4990, sum: 1234.5, average: 0.25, minimum: 0, maximum: 9 });
	assert.match(elements.selectionSummary.textContent, /^All 5,000 rows  ·  Count 4,990  ·  Sum 1,234\.5/, "shown as soon as it arrives");
	sel.selectCell(0, 1);
	sel.selectColumn(0);
	sel.renderSelectionSummary();
	await new Promise((resolve) => setTimeout(resolve, 260));
	assert.deepEqual(asked, [], "selecting the column again reuses the total");
	assert.match(elements.selectionSummary.textContent, /^All 5,000 rows/);
	state.exactCount = null;
});

test("whole-column totals follow the columns' shown format", async (t) => {
	const { totals: unstubbed } = querySessionClient;
	t.after(() => { querySessionClient.totals = unstubbed; });
	setUp();
	forgetColumnTotals();
	state.page.nextCursor = "more";
	state.exactCount = 5000;
	state.page.columns[0] = { key: "net", label: "Net", type: "currency" };
	querySessionClient.totals = async () => ({ rows: 5000, count: 4990, numbers: 4990, sum: 35055128205.1282, average: 29500.17123, minimum: 1.5, maximum: 9 });
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelectionSummary();
	await new Promise((resolve) => setTimeout(resolve, 260));
	assert.match(elements.selectionSummary.textContent, /Sum \$35,055,128,205\.13  ·  Average \$29,500\.17  ·  Min \$1\.50/);
	// A number format set on the whole column is followed too.
	forgetColumnTotals();
	state.page.columns[0] = { key: "net", label: "Net", type: "number" };
	const { columnFormatKey } = await import("./cell-values.js");
	state.formats = { [columnFormatKey("net")]: { numberFormat: "number", decimals: 0 } };
	sel.renderSelectionSummary();
	await new Promise((resolve) => setTimeout(resolve, 260));
	assert.match(elements.selectionSummary.textContent, /Sum 35,055,128,205  ·  Average 29,500  ·/);
	state.exactCount = null;
});

test("a column selection says when only loaded rows are counted", () => {
	setUp();
	forgetColumnTotals();
	state.page.nextCursor = "more";
	// A very large table the person has not agreed to read: no automatic scan.
	state.exactCount = 2_000_000_000;
	state.scanApproved = new Set();
	const dialog = elements.scanDialog;
	elements.scanDialog = { showModal() {} };
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelectionSummary();
	elements.scanDialog = dialog;
	state.exactCount = null;
	assert.equal(elements.selectionSummary.textContent, "Loaded rows only (4)  ·  Count 3  ·  Sum 60  ·  Average 20  ·  Min 10  ·  Max 30");
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	sel.renderSelectionSummary();
	assert.ok(!elements.selectionSummary.textContent.startsWith("Loaded"), "a range inside the loaded rows is exactly what it says");
});

test("the summary skips text that is not a number and omits totals when nothing is numeric", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 3, focusColumn: 1 };
	sel.renderSelectionSummary();
	assert.equal(elements.selectionSummary.textContent, "Count 3");
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	sel.renderSelectionSummary();
	assert.equal(elements.selectionSummary.textContent, "Count 1");
});

test("rendering a selection with no data resets the summary", () => {
	setUp();
	state.page.rows = [];
	sel.renderSelection();
	assert.equal(elements.selectionSummary.textContent, "No cells selected");
});

test("rendering pulls an out-of-range selection back onto the page and refreshes the formula bar", () => {
	const calls = setUp();
	state.selection = { mode: "cells", anchorRow: 9, anchorColumn: 9, focusRow: 9, focusColumn: 9 };
	sel.renderSelection();
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 3, anchorColumn: 2, focusRow: 3, focusColumn: 2 });
	assert.equal(elements.reference.value, "C4");
	assert.equal(elements.formula.value, "1");
	assert.equal(state.formulaEditing, false);
	assert.equal(elements.selectionSummary.textContent, "Count 1  ·  Sum 100.0%  ·  Average 100.0%  ·  Min 100.0%  ·  Max 100.0%", "a percent column is summed as a percent");
	assert.equal(calls.filter((call) => call[0] === "renderFormattingToolbar").length, 1);
});

test("rendering can leave the formula bar alone", () => {
	setUp();
	elements.formula.value = "typing";
	sel.renderSelection(false, { updateInspector: false });
	assert.equal(elements.formula.value, "typing");
	assert.equal(state.formulaEditing, true);
});

test("scrolling to a selection far below the rendered rows asks for a redraw", () => {
	const calls = setUp();
	state.virtualWindow = { start: 0, end: 2 };
	elements.grid.clientHeight = 400;
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelection(true);
	assert.deepEqual(calls.filter((call) => call[0] === "renderVirtualRows"), [["renderVirtualRows", true]]);
});

// A tiny stand-in for the rendered grid: cells that remember their classes.
function fakeGrid() {
	const make = () => {
		const classes = new Set();
		const node = { classes, children: [], removed: false, scrolled: 0,
			classList: { add: (...names) => names.forEach((name) => classes.add(name)), remove: (...names) => names.forEach((name) => classes.delete(name)) },
			append(child) { node.children.push(child); }, setAttribute() {}, remove() { node.removed = true; }, scrollIntoView() { node.scrolled += 1; } };
		return node;
	};
	const cells = new Map();
	const rowHeaders = new Map();
	const columnHeaders = new Map();
	for (let row = 0; row < 4; row += 1) {
		rowHeaders.set(String(row), make());
		for (let column = 0; column < 3; column += 1) cells.set(`${row},${column}`, make());
	}
	for (let column = 0; column < 3; column += 1) columnHeaders.set(String(column), make());
	const handle = make();
	const all = [...cells.values(), ...rowHeaders.values(), ...columnHeaders.values()];
	elements.body = { querySelector: (selector) => {
		let match = selector.match(/td\[data-row="(\d+)"\]\[data-column="(\d+)"\]/);
		if (match) return cells.get(`${match[1]},${match[2]}`) || null;
		match = selector.match(/data-row-header="(\d+)"/);
		return match ? rowHeaders.get(match[1]) || null : null;
	} };
	elements.head = { querySelector: (selector) => columnHeaders.get(selector.match(/data-column="(\d+)"/)[1]) || null };
	globalThis.document.querySelectorAll = (selector) => (selector.includes("fill-handle") ? [handle] : all);
	globalThis.document.createElement = () => make();
	return { cells, rowHeaders, columnHeaders, handle };
}

test("the selected range is painted with its edges, headers and active cell", () => {
	setUp();
	const grid = fakeGrid();
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 2, focusColumn: 1 };
	sel.renderSelection();
	const classes = (row, column) => [...grid.cells.get(`${row},${column}`).classes].sort();
	assert.deepEqual(classes(1, 0), ["active-cell", "range-left", "range-selected", "range-top"], "the active cell is where the range began");
	assert.deepEqual(classes(1, 1), ["range-right", "range-selected", "range-top"]);
	assert.deepEqual(classes(2, 0), ["range-bottom", "range-left", "range-selected"]);
	assert.deepEqual(classes(2, 1), ["range-bottom", "range-fill-corner", "range-right", "range-selected"]);
	assert.deepEqual(classes(0, 0), []);
	assert.deepEqual(classes(3, 2), []);
	assert.equal(grid.cells.get("2,1").children.length, 1, "the fill handle sits on the corner");
	for (const row of [1, 2]) assert.ok(grid.rowHeaders.get(String(row)).classes.has("header-selected"));
	for (const column of [0, 1]) assert.ok(grid.columnHeaders.get(String(column)).classes.has("header-selected"));
	assert.equal(grid.rowHeaders.get("0").classes.size, 0);
	assert.equal(grid.columnHeaders.get("2").classes.size, 0);
	assert.equal(grid.handle.removed, true, "the previous fill handle is taken away");
});

test("moving the selection clears the old paint, and whole-row selections get no fill handle", () => {
	setUp();
	const grid = fakeGrid();
	grid.cells.get("0,0").classes.add("range-selected");
	grid.cells.get("0,0").classes.add("active-cell");
	sel.selectRow(3);
	assert.equal(grid.cells.get("0,0").classes.size, 0);
	assert.ok(grid.cells.get("3,2").classes.has("range-selected"));
	assert.equal(grid.cells.get("3,2").children.length, 0);
	assert.equal(grid.cells.get("3,2").classes.has("range-fill-corner"), false);
});

test("only rendered rows and columns are painted", () => {
	setUp();
	const grid = fakeGrid();
	state.virtualWindow = { start: 1, end: 3 };
	state.virtualColumnWindow = { renderedIndices: [1] };
	sel.selectAllCells();
	assert.deepEqual([...grid.cells].filter(([, cell]) => cell.classes.has("range-selected")).map(([id]) => id), ["1,1", "2,1"]);
});

test("selecting with the keyboard scrolls the active cell into view and selecting with the mouse can skip that", () => {
	setUp();
	const grid = fakeGrid();
	sel.selectCell(2, 1);
	assert.equal(grid.cells.get("2,1").scrolled, 1);
	sel.selectCell(1, 1, { scroll: false });
	assert.equal(grid.cells.get("1,1").scrolled, 0);
});

test("selecting a cell focuses the grid unless asked not to", () => {
	setUp();
	const focused = [];
	elements.grid.focus = (options) => focused.push(options);
	sel.selectCell(1, 1);
	sel.selectCell(1, 2, { focus: false });
	sel.selectRow(1);
	sel.selectColumn(1);
	sel.selectAllCells();
	assert.equal(focused.length, 4);
	assert.deepEqual(focused[0], { preventScroll: true });
});

test("moving off the ends clamps a plain selection, and extending clamps the focus", () => {
	setUp();
	sel.extendCellSelection(-3, 40);
	assert.equal(state.selection.focusRow, 0);
	assert.equal(state.selection.focusColumn, 2);
});

test("jumping far down recentres the grid and remembers where it is", () => {
	setUp();
	fakeGrid();
	state.virtualWindow = { start: 0, end: 2 };
	elements.grid.clientHeight = 200;
	elements.grid.scrollTop = 0;
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelection(true);
	assert.ok(elements.grid.scrollTop > 0);
	assert.equal(state.lastGridScrollTop, elements.grid.scrollTop);
});

test("a column outside the rendered ones is scrolled to; pinned ones never are", () => {
	const calls = setUp();
	fakeGrid();
	state.page.columns = [
		{ key: "net", type: "number", width: 100, pinned: true },
		{ key: "name", type: "text", width: 100 },
		{ key: "pct", type: "percent", width: 100 },
	];
	state.virtualColumnWindow = { renderedIndices: [0, 1] };
	elements.grid.clientWidth = 330;
	elements.grid.scrollLeft = 0;
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 };
	sel.renderSelection(true);
	assert.equal(elements.grid.scrollLeft > 0, true, "scrolled to reveal the column");
	assert.equal(calls.filter((call) => call[0] === "renderVirtualRows").length, 1);
	// Already visible: no scroll, no redraw.
	elements.grid.scrollLeft = 0;
	elements.grid.clientWidth = 2000;
	calls.length = 0;
	sel.renderSelection(true);
	assert.equal(elements.grid.scrollLeft, 0);
	assert.equal(calls.filter((call) => call[0] === "renderVirtualRows").length, 0);
	// A pinned column is always visible.
	state.virtualColumnWindow = { renderedIndices: [1, 2] };
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	elements.grid.clientWidth = 150;
	elements.grid.scrollLeft = 50;
	sel.renderSelection(true);
	assert.equal(elements.grid.scrollLeft, 50);
});

test("scrolling left to a column that is off the left edge", () => {
	setUp();
	fakeGrid();
	state.page.columns = [
		{ key: "net", type: "number", width: 100 },
		{ key: "name", type: "text", width: 100 },
		{ key: "pct", type: "percent", width: 100 },
	];
	state.virtualColumnWindow = { renderedIndices: [2] };
	elements.grid.clientWidth = 2000;
	elements.grid.scrollLeft = 250;
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 };
	sel.renderSelection(true);
	assert.equal(elements.grid.scrollLeft, 100);
});

test("a heading picked at the grid's edge, past a frozen column, comes wholly into view", () => {
	const calls = setUp();
	fakeGrid();
	state.page.columns = [
		{ key: "net", type: "number", width: 100, pinned: true },
		{ key: "name", type: "text", width: 100 },
		{ key: "pct", type: "percent", width: 100 },
	];
	// The third column is drawn but cut by the right edge.
	state.virtualColumnWindow = { renderedIndices: [0, 1, 2] };
	elements.grid.clientWidth = 330;
	elements.grid.scrollLeft = 0;
	sel.selectColumn(2);
	assert.equal(elements.grid.scrollLeft, 0, "selecting alone leaves the view, so a drag across headings does not move");
	assert.equal(sel.revealFocusColumn(), true);
	assert.ok(elements.grid.scrollLeft > 0, "scrolled across to show the whole column");
	assert.equal(calls.filter((call) => call[0] === "renderVirtualRows").length, 1);
	// Already in view: nothing moves.
	calls.length = 0;
	assert.equal(sel.revealFocusColumn(), false);
	assert.equal(calls.filter((call) => call[0] === "renderVirtualRows").length, 0);
});

test("with frozen columns a key move onto a column drawn past the right edge scrolls it wholly into view, at a column's start", () => {
	setUp();
	const grid = fakeGrid();
	state.page.columns = [
		{ key: "id", type: "text", width: 144, pinned: true },
		{ key: "date", type: "date", width: 168 },
		{ key: "avg", type: "number", width: 170, calculated: true },
	];
	// The calculated column is drawn (ahead of the edge) but mostly out of view.
	state.virtualColumnWindow = { renderedIndices: [0, 1, 2] };
	state.pageRowNumbers = [1, 2, 3, 4];
	elements.grid.clientWidth = 52 + 144 + 168 + 100;
	elements.grid.scrollWidth = 52 + 144 + 168 + 170 + 150;
	elements.grid.scrollLeft = 0;
	// The browser's own scrolling would stop part-way across a column: it must not win.
	grid.cells.get("3,2").scrollIntoView = () => { elements.grid.scrollLeft = 67; };
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 2, focusRow: 3, focusColumn: 2 };
	sel.renderSelection(true);
	assert.equal(elements.grid.scrollLeft, 168, "past the whole of the column cut at the frozen edge");
	// Back onto the column before it: it comes back whole too.
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 1, focusRow: 3, focusColumn: 1 };
	sel.renderSelection(true);
	assert.equal(elements.grid.scrollLeft, 0);
});

test("a text column that holds digits is not summed", () => {
	setUp();
	state.page.rows[0].name = "5";
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 };
	sel.renderSelectionSummary();
	assert.equal(elements.selectionSummary.textContent, "Count 1");
});

test("the selection is named like a spreadsheet range", () => {
	setUp();
	assert.equal(sel.currentSelectionReference(), "A1");
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
	assert.equal(sel.currentSelectionReference(), "B2");
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 2, focusRow: 1, focusColumn: 0 };
	assert.equal(sel.currentSelectionReference(), "A2:C4");
	// scale (round 32): a whole column read F1:F250.
	sel.selectColumn(1);
	assert.equal(sel.currentSelectionReference(), "B:B");
	assert.equal(elements.reference.value, "B:B");
	sel.selectColumn(2, true);
	assert.equal(sel.currentSelectionReference(), "B:C");
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 2, focusRow: 1, focusColumn: 0 };
	state.page.rows = [];
	assert.equal(sel.currentSelectionReference(), "A1");
});

test("the Freeze through label follows the selection while the columns panel is open", () => {
	setUp();
	elements.freezeToSelection = { textContent: "" };
	elements.columnsPanel = { hidden: false };
	sel.selectCell(1, 2);
	assert.equal(elements.freezeToSelection.textContent, "Freeze through C");
	sel.selectCell(1, 0);
	assert.equal(elements.freezeToSelection.textContent, "Freeze through A");
	elements.columnsPanel.hidden = true;
	sel.selectCell(1, 1);
	assert.equal(elements.freezeToSelection.textContent, "Freeze through A", "a closed panel is not touched");
});

test("the status bar shows a sum the way its cells show numbers", () => {
	const plain = { type: "number", format: "" };
	assert.equal(sel.summaryFormatter(null)(22.5609756), "22.560976", "a mix of formats keeps the summary's own decimals");
	assert.equal(sel.summaryFormatter({ column: plain, cellFormat: null })(22.5609756), "22.560976");
	// steward (round 24): cells of a calculated column shown as 0.33 summed to 2.333308.
	assert.equal(sel.summaryFormatter({ column: { type: "number", calculated: true }, cellFormat: null })(2.333308), "2.33", "as its cells are shown");
	assert.equal(sel.summaryFormatter({ column: { type: "currency" }, cellFormat: null })(22.5609756), "$22.56");
	assert.equal(sel.summaryFormatter({ column: plain, cellFormat: { numberFormat: "currency" } })(1234.5), "$1,234.50");
	assert.equal(sel.summaryFormatter({ column: plain, cellFormat: { numberFormat: "number", decimals: 1 } })(1234.56), "1,234.6");
	assert.equal(sel.summaryFormatter({ column: plain, cellFormat: { numberFormat: "custom", code: '#,##0.0,,"M"' } })(2_450_000), "2.5M");
	assert.equal(sel.summaryFormatter({ column: { type: "text" }, cellFormat: null })(3), "3");
});

test("a summary that arrives after the page has gone does nothing", () => {
	setUp();
	const before = elements.selectionSummary.textContent;
	state.page = null;
	assert.doesNotThrow(() => sel.renderSelectionSummary());
	assert.equal(elements.selectionSummary.textContent, before);
});

// scale (round 27): sorting, or coming back to a sheet, read the whole table
// again for a total neither can change.
test("a sort reuses the whole-column total; a filter or a refresh asks again", async (t) => {
	setUp();
	forgetColumnTotals();
	const totals = querySessionClient.totals;
	t.after(() => { querySessionClient.totals = totals; Object.assign(state, { exactCount: null, sort: "", direction: "asc", filters: [] }); forgetColumnTotals(); });
	Object.assign(state, { exactCount: 5000, sort: "", filters: [], requestEpoch: 1 });
	state.page.nextCursor = "more";
	let asked = 0;
	querySessionClient.totals = async () => { asked += 1; return { rows: 5000, count: 5000, numbers: 5000, sum: 100 + asked, average: 1, minimum: 0, maximum: 9 }; };
	const waited = () => new Promise((resolve) => setTimeout(resolve, 260));
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelectionSummary();
	await waited();
	assert.equal(asked, 1);
	Object.assign(state, { sort: "net", direction: "desc", requestEpoch: 2 });
	sel.renderSelectionSummary();
	assert.match(elements.selectionSummary.textContent, /^All 5,000 rows .*Sum 101/, "shown at once after a sort");
	state.filters = [{ column: "name", operator: "equals", value: "x" }];
	sel.renderSelectionSummary();
	await waited();
	assert.equal(asked, 2, "a filter changes the total");
	state.filters = [];
	sel.renderSelectionSummary();
	assert.match(elements.selectionSummary.textContent, /Sum 101/);
	forgetColumnTotals();
	sel.renderSelectionSummary();
	await waited();
	assert.equal(asked, 3, "Refresh reads the data again");
});

test("a view that moves on before its total is asked for does not keep another view's answer", async (t) => {
	setUp();
	forgetColumnTotals();
	const totals = querySessionClient.totals;
	t.after(() => { querySessionClient.totals = totals; Object.assign(state, { exactCount: null, filters: [] }); forgetColumnTotals(); });
	Object.assign(state, { exactCount: 5000, filters: [] });
	state.page.nextCursor = "more";
	const asked = [];
	querySessionClient.totals = async (query) => { asked.push(query.filters.length); return { rows: 1, count: 1, numbers: 1, sum: query.filters.length, average: 1, minimum: 0, maximum: 9 }; };
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelectionSummary();
	state.filters = [{ column: "name", operator: "equals", value: "x" }];
	await new Promise((resolve) => setTimeout(resolve, 520));
	assert.deepEqual(asked, [1], "only the view on screen is asked about");
	state.filters = [];
	sel.renderSelectionSummary();
	assert.match(elements.selectionSummary.textContent, /^Loaded rows only/, "the first view's total is still to be read");
});

test("rows that could not be read leave no figures of the view before", (t) => {
	setUp();
	t.after(() => { state.connectedTableError = ""; });
	elements.selectionSummary.textContent = "All 9 rows  ·  Sum 60";
	state.connectedTableError = "Today's cap was reached";
	sel.renderSelectionSummary();
	assert.equal(elements.selectionSummary.textContent, "");
});

test("the summary of loaded cells says how many typed values are in it", () => {
	setUp();
	state.values = { "a\u001fnet": 16 };
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	sel.renderSelectionSummary();
	assert.equal(elements.selectionSummary.textContent, "Count 3  ·  Includes 1 typed value  ·  Sum 66  ·  Average 22  ·  Min 16  ·  Max 30");
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	sel.renderSelectionSummary();
	assert.doesNotMatch(elements.selectionSummary.textContent, /typed/);
});

test("a calculated column's cell shows its formula in the formula bar", () => {
	setUp();
	const column = { id: "avg", key: "__calculated__avg", name: "Avg", label: "Avg", type: "number", calculated: true, expression: "=[Net]\n*2" };
	state.page.columns.push(column);
	state.page.rows.forEach((row) => { row[column.key] = 34500000000; });
	sel.selectCell(1, 3);
	assert.equal(elements.formula.value, "=[Net] *2", "on one line, as the bar has");
	sel.selectCell(1, 0);
	assert.equal(elements.formula.value, "20");
});

// marketing (round 30): #VALUE! stayed beside the formula bar on another tab.
test("an error explained beside the formula bar can be taken away", (t) => {
	const { formulaError } = elements;
	t.after(() => { elements.formulaError = formulaError; });
	elements.formulaError = { hidden: false, title: "", children: [], replaceChildren(...children) { this.children = children; }, append(...children) { this.children.push(...children); } };
	sel.renderFormulaError("#VALUE!");
	assert.equal(elements.formulaError.hidden, false);
	assert.match(elements.formulaError.title, /#VALUE!/);
	sel.renderFormulaError(null);
	assert.deepEqual([elements.formulaError.hidden, elements.formulaError.title, elements.formulaError.children], [true, "", []]);
});

// scale (round 32): the exact total went, unexplained, once a table was sorted.
test("a stretch that cannot be totalled says why, and asks nothing where its order is not fixed", async (t) => {
	setUp();
	forgetColumnTotals();
	const totals = querySessionClient.totals;
	t.after(() => { querySessionClient.totals = totals; Object.assign(state, { exactCount: null, sort: "", filters: [], requestEpoch: 1 }); forgetColumnTotals(); });
	Object.assign(state, { exactCount: 5000, sort: "", filters: [], requestEpoch: 1 });
	Object.assign(state.page, { nextCursor: "more", unfixedOrder: true });
	const asked = [];
	let answer = { unavailable: true, reason: "the demo cannot place these rows" };
	querySessionClient.totals = async (query, columns, signal, epoch, when, rows) => { asked.push(rows); return answer; };
	const waited = () => new Promise((resolve) => setTimeout(resolve, 260));
	const select = (from, to) => {
		state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0, span: { from, to, anchor: from, focus: to } };
		sel.renderSelectionSummary();
	};
	select(1, 900);
	await waited();
	assert.deepEqual(asked, [], "rows in no fixed order may not be the ones on screen");
	assert.match(elements.selectionSummary.textContent, /^Loaded rows only: 4 of the 900 selected  ·  No exact total: the rows have no fixed order until you sort, search or filter  ·  Count 3/);
	assert.equal(sel.selectionTotalQuestion(), null, "no button offers what cannot be done");
	select(1, 5000);
	await waited();
	assert.deepEqual(asked, [null], "every row is every row, whatever their order");
	forgetColumnTotals();
	delete state.page.unfixedOrder;
	select(1, 900);
	await waited();
	assert.deepEqual(asked.at(-1), { from: 1, to: 900 });
	assert.match(elements.selectionSummary.textContent, /No exact total: the demo cannot place these rows/);
	forgetColumnTotals();
	answer = { rows: 900, count: 900, numbers: 900, sum: 77, average: 1, minimum: 0, maximum: 9 };
	select(1, 900);
	await waited();
	assert.match(elements.selectionSummary.textContent, /^Rows 1–900 .*Sum 77/);
});

// scale (round 35): a column half filled in was totalled as if it were whole.
test("the summary says how many selected cells are still loading, and leaves them out of its figures", () => {
	setUp();
	state.page.rows = [{ net: 10, name: "x", pct: 0 }, { net: "#BUSY!", name: "", pct: 0 }, { net: "#BUSY!", name: "", pct: 0 }, { net: 30, name: "", pct: 0 }];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	sel.renderSelectionSummary();
	assert.match(elements.selectionSummary.textContent, /^2 cells still loading, not in these figures  ·  Count 2  ·  Sum 40/);
	state.page.rows[1].net = 1;
	state.page.rows[2].net = 2;
	sel.renderSelectionSummary();
	assert.match(elements.selectionSummary.textContent, /^Count 4  ·  Sum 43/, "and the figures follow when they arrive");
});
