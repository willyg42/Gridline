// Several areas selected at once: Ctrl+click, Shift+F8, and what each command
// does with them.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient }, { elements }, sel, events, clipboard, edits, format, copyRows, charts, columnsPanel, totals, names, { actions }] = await loadBrowserModules([
	"./state.js", "./elements.js", "./grid-selection.js", "./grid-events.js", "./clipboard-actions.js", "./cell-edits.js", "./format-toolbar.js", "./copy-rows.js", "./chart-cells.js", "./columns-panel.js", "./column-totals.js", "./name-manager.js", "./actions.js",
]);

const keys = ["region", "restaurant", "sales", "count"];
let toasts;
function setUp({ first = 1, size = 4, more = false } = {}) {
	toasts = [];
	fakeActions({ showToast: (text) => toasts.push(text), globalRowNumber: (row) => state.pageRowNumbers[row], renderFormattingToolbar: () => {} });
	state.pageRowNumbers = Array.from({ length: size }, (_, index) => first + index);
	state.page = {
		columns: keys.map((key, index) => ({ key, label: key, type: index < 2 ? "text" : "number", width: 100 })),
		rows: state.pageRowNumbers.map((row) => ({ region: `r${row}`, restaurant: `s${row}`, sales: row * 10, count: row })),
		rowIds: state.pageRowNumbers.map((row) => `id${row}`), nextCursor: more ? "more" : "", previousCursor: "",
	};
	Object.assign(state, {
		source: "DB.S.T", availableColumns: state.page.columns, calculatedColumns: [], formulas: {}, values: {}, formats: {}, formulaValueCache: new Map(), calculatedColumnCache: new Map(),
		selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 }, virtualWindow: { start: 0, end: size }, virtualColumnWindow: { renderedIndices: [0, 1, 2, 3] },
		columnLayout: { order: [...keys], hidden: [], pinned: [], widths: {} }, editUndo: [], editRedo: [], pivotResult: null, exactCount: more ? 5000 : null, pageSize: size, connectedTableError: "",
		filters: [], search: "", sort: "", thenBy: [], unique: false,
	});
	elements.body = { querySelector: () => null };
	elements.head = { querySelector: () => null };
	elements.grid.focus = () => {};
	state.pageSegments = [{ page: { nextCursor: more ? "more" : "" } }];
	elements.selectionSummary = { textContent: "" };
	elements.reference = { value: "" };
	elements.formula = { value: "", classList: { toggle() {} } };
}

const add = { add: true };
const summary = () => elements.selectionSummary.textContent;
const ctrlColumns = (...indexes) => indexes.forEach((index, at) => sel.selectColumn(index, false, 0, at ? add : {}));

test("Ctrl+click adds a column, keeps the first, and takes one out when it is clicked again", () => {
	setUp();
	ctrlColumns(0, 2);
	assert.deepEqual(sel.wholeColumnsSelected(), [0, 2]);
	assert.equal(state.selection.focusColumn, 2, "the last one added holds the active cell");
	assert.equal(elements.reference.value, "C1");
	assert.equal(elements.reference.title, "A:A, C:C");
	assert.equal(sel.selectColumn(2, false, 0, add), false);
	assert.deepEqual(state.selection, { mode: "columns", anchorRow: 3, anchorColumn: 0, focusRow: 0, focusColumn: 0 }, "one area is a selection like any other");
	sel.selectColumn(0, false, 0, add);
	assert.deepEqual(sel.wholeColumnsSelected(), [0], "the only thing selected stays");
});

test("a drag or Shift extends the last area; a plain click goes back to one", () => {
	setUp();
	sel.selectCell(0, 0);
	sel.selectCell(1, 2, add);
	sel.extendCellSelection(3, 3);
	assert.equal(sel.selectedCells().length, 7);
	assert.equal(sel.selectedCellCount(), 7);
	assert.match(summary(), /^2 areas {2}· {2}Count 7 {2}· {2}Sum 99 /);
	sel.selectCell(2, 2, add);
	assert.equal(sel.selectedCellCount(), 6, "a cell inside the range is taken out of it");
	sel.selectCell(3, 3);
	assert.equal(state.selection.others, undefined);
	assert.equal(sel.severalAreas(), false);
});

test("cells in overlapping areas are counted, cleared and formatted once", () => {
	setUp();
	sel.selectCell(0, 2);
	sel.extendCellSelection(2, 2);
	sel.selectRow(1, false, 0, add);
	assert.equal(sel.selectedCellCount(), 6);
	edits.clearSelectionOverlays();
	assert.equal(toasts.at(-1), "6 cells cleared");
	assert.equal(Object.keys(state.values).length, 6, "not only the last area");
	edits.undoEdit();
	assert.equal(Object.keys(state.values).length, 0);
});

test("a cell of a whole column cannot be taken out, and that is said", () => {
	setUp();
	ctrlColumns(0, 2);
	assert.equal(sel.selectCell(1, 2, add), false);
	assert.match(toasts.at(-1), /part of a whole column/);
	assert.deepEqual(sel.wholeColumnsSelected(), [0, 2]);
});

test("separate whole columns are totalled over every row in Snowflake", async (t) => {
	const { totals: unstubbed } = querySessionClient;
	t.after(() => { querySessionClient.totals = unstubbed; state.exactCount = null; });
	setUp({ more: true });
	totals.forgetColumnTotals();
	const asked = [];
	querySessionClient.totals = async (query, columns) => { asked.push(columns); return { rows: 5000, count: 10000, numbers: 5000, sum: 7, average: 1, minimum: 0, maximum: 9 }; };
	ctrlColumns(0, 2);
	assert.match(summary(), /^2 areas {2}· {2}Loaded rows only \(4\), totalling all rows…/);
	await new Promise((resolve) => setTimeout(resolve, 260));
	assert.deepEqual(asked, [["region", "sales"]], "the column between them is not asked for");
	assert.match(summary(), /^2 areas {2}· {2}All 5,000 rows {2}· {2}Count 10,000/);
	sel.selectCell(1, 1, add);
	assert.match(summary(), /^3 areas {2}· {2}Loaded rows only \(4\) {2}· {2}No exact total: the areas cover different rows/, "a mix says what it covers");
});

test("copy puts areas over the same rows side by side, and refuses others", () => {
	setUp();
	sel.selectCell(1, 0);
	sel.extendCellSelection(2, 0);
	sel.selectCell(1, 2, add);
	sel.extendCellSelection(2, 2);
	assert.equal(clipboard.selectionTSV().text, "r2\t20\r\nr3\t30");
	assert.equal(clipboard.selectionTSVWithHeaders().text.split("\r\n")[0], "region\tsales");
	const payload = clipboard.selectionClipboardPayload({ withHeaders: true });
	assert.deepEqual([payload.rows, payload.columns], [[1, 2, 3], [0, 2]], "each part says where it came from");
	const said = [];
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { said.push(text); }, append() {} };
	sel.selectCell(3, 3, add);
	const data = new Map();
	events.onGridCopy({ preventDefault() {}, clipboardData: { setData: (type, text) => data.set(type, text), getData: () => "" } });
	assert.equal(data.size, 0);
	assert.match(said.at(-1), /^Nothing copied: these areas cannot be copied together/);
	events.onGridCut({ preventDefault() {}, clipboardData: { setData: (type, text) => data.set(type, text), getData: () => "" } });
	assert.match(toasts.at(-1), /^Cut works on one block of cells/);
	assert.equal(Object.keys(state.values).length, 0);
});

test("a formula copied from separate columns still moves by the right distance", () => {
	setUp();
	state.formulas = {};
	const payload = { version: 1, startGlobalRow: 1, startColumn: 0, rows: [1, 4], columns: [0, 3], matrix: [[{ value: 1 }, { value: 2 }], [{ value: 3 }, { formula: "=C4", value: 1 }]] };
	sel.selectCell(0, 0);
	const { changes } = clipboard.preparePaste("1\t2\r\n3\t1", JSON.stringify(payload));
	assert.equal(changes.at(-1).next.value.expression, "=A2", "from D4 to B2, two columns and two rows back");
	sel.selectCell(2, 2);
	assert.equal(clipboard.preparePaste("1\t2\r\n3\t1", JSON.stringify(payload)).changes.at(-1).next.value.expression, "=C4");
});

test("a format goes to every column selected, and to cells beside them", () => {
	setUp();
	ctrlColumns(0, 2);
	sel.selectCell(1, 3, add);
	assert.equal(format.applySelectionFormat({ alignment: "center" }), true);
	assert.equal(Object.keys(state.formats).length, 3);
	const place = edits.changedPlace(state.editUndo.at(-1));
	assert.equal(place.name, "columns A, C", "undo names the columns that changed, not those between");
});

test("the areas stay on their rows as others load, and what is missing is known", () => {
	setUp({ more: true });
	sel.selectCell(1, 0);
	sel.selectCell(2, 2, add);
	assert.equal(sel.missingRows(), null);
	assert.equal(copyRows.rowsToCopy(), null);
	state.pageRowNumbers = [3, 4, 5, 6];
	state.selection.anchorRow = state.selection.focusRow = 0;
	assert.deepEqual(sel.missingRows(), { from: 2, to: 3 });
	assert.deepEqual(sel.selectedCells(), [{ row: 0, column: 2 }], "only loaded cells are listed");
	assert.deepEqual(copyRows.rowsToCopy(), { from: 2, to: 3, whole: false });
});

test("Shift+F8 adds the next cells moved to, until Escape", () => {
	setUp();
	const press = (key, more = {}) => events.onGridKeydown({ key, code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault() {}, stopPropagation() {}, ...more });
	press("F8", { shiftKey: true });
	assert.match(summary(), /^Adding to the selection/);
	press("ArrowRight");
	press("ArrowRight");
	assert.deepEqual(sel.selectedCells(), [{ row: 0, column: 0 }, { row: 0, column: 2 }]);
	press("ArrowDown", { shiftKey: true });
	assert.equal(sel.selectedCellCount(), 3);
	press("F8", { shiftKey: true });
	press("ArrowRight");
	assert.equal(sel.selectedAreas().length, 3);
	press("Escape");
	assert.equal(sel.selectedAreas().length, 3, "Escape keeps what is selected");
	assert.doesNotMatch(summary(), /Adding/);
	press("ArrowDown");
	assert.equal(sel.severalAreas(), false, "then the arrows go back to one cell");
});

test("columns selected apart are charted side by side, and named so", (t) => {
	const snapshot = actions.createQuerySnapshot;
	t.after(() => { actions.createQuerySnapshot = snapshot; });
	setUp();
	actions.createQuerySnapshot = () => ({});
	ctrlColumns(0, 2);
	const { cells } = charts.tableSelection();
	assert.deepEqual([cells.categories, cells.values], [["region"], ["sales"]]);
	assert.equal(charts.cellsReference({ ...cells, last: 4 }), "A:A, C:C");
	state.pageSegments = [{ page: { nextCursor: "more" } }];
	assert.deepEqual(charts.tableSelection(), { reason: "partial", keys: ["region", "sales"] }, "a pivot takes both, not the last");
});

test("a column menu acts on every column selected; a group and a name need one block", () => {
	setUp();
	ctrlColumns(0, 2);
	assert.deepEqual(columnsPanel.selectedTogether("region"), ["region", "sales"]);
	assert.deepEqual(columnsPanel.selectedTogether("count"), ["count"], "a column not selected is on its own");
	assert.equal(columnsPanel.groupSelectedColumns(), false);
	assert.match(toasts.at(-1), /side by side/);
	assert.throws(() => names.nameSelection("Both"), /one block of cells/);
});

test("a selection holds a limited number of areas", () => {
	setUp({ size: 600 });
	sel.selectCell(0, 0);
	for (let row = 2; row < 600; row += 2) for (const column of [0, 2]) sel.selectCell(row, column, add);
	assert.equal(sel.selectedAreas().length, 500);
	assert.match(toasts.at(-1), /up to 500 separate areas/);
});
