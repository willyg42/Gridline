import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ cellAt, cellLayout, cellMatrix, cellTitle, chartDataOf, filledBlock, parseCells, suggestedCellChart, tableLayout }, { normalizeChartObject }, { truncationText, chartBodyState, chartValueText }, { checkChartRequest, exportedChart }, { state }, { blankSheetSource }] = await loadBrowserModules(["./cell-chart-model.js", "./globals.js", "./chart-view.js", "./charts.js", "./state.js", "./blank-sheet-model.js"]);

// sheetOf reads rows of plain values as a sheet from A1.
const sheetOf = (rows, formats = {}) => (row, key) => {
	const value = rows[row - 1]?.[key.charCodeAt(0) - 65] ?? "";
	return { value, text: String(value), format: formats[key] || {}, formula: false };
};
const keysOf = (rows) => rows[0].map((_, index) => String.fromCharCode(65 + index));
const layout = (rows, formats) => cellLayout({ first: 1, last: rows.length, keys: keysOf(rows), reference: "the cells" }, sheetOf(rows, formats));
const matrixOf = (rows, cells, formats) => cellMatrix(cells, sheetOf(rows, formats), { shown: new Set(keysOf(rows)), letterOf: (key) => key });
const drawn = (rows, config = {}, formats) => {
	const { cells } = layout(rows, formats);
	const matrix = matrixOf(rows, cells, formats);
	return chartDataOf(matrix, { type: "bar", measureIndex: 0, alsoMeasures: matrix.measures.map((_, index) => index).slice(1), cells, ...config }, { maxCategories: 100, maxSeries: 8 });
};

const sales = [["Region", "Sales", "Cost"], ["West", 1200, 800], ["East", 1500.5, 900]];

test("the first row names the series and the first column the categories", () => {
	assert.deepEqual(layout(sales).cells, { first: 1, last: 3, header: true, categories: ["A"], values: ["B", "C"] });
	const data = drawn(sales);
	assert.deepEqual(data.categories.map((item) => item.label), ["West", "East"]);
	assert.deepEqual(data.series.map((item) => [item.label, item.values]), [["Sales", [1200, 1500.5]], ["Cost", [800, 900]]]);
	assert.equal(chartValueText(1200, data.series[0].measure), "1,200", "a number reads as its cell does");
});

test("numbers alone are counted along the axis, and years are names", () => {
	assert.deepEqual(layout([[5], [7]]).cells, { first: 1, last: 2, header: false, categories: [], values: ["A"] });
	assert.deepEqual(drawn([[5], [7]]).categories.map((item) => item.label), ["1", "2"]);
	assert.deepEqual(layout([["Region", 2025, 2026], ["West", 10, 20]]).cells, { first: 1, last: 2, header: true, categories: ["A"], values: ["B", "C"] });
	assert.deepEqual(layout([["Year", "Sales"], [2024, 10], [2025, 20]]).cells.categories, ["A"]);
	assert.deepEqual(layout([["2026-01-01", 10], ["2026-02-01", 20]]).cells, { first: 1, last: 2, header: false, categories: ["A"], values: ["B"] });
});

test("cells with no numbers say why", () => {
	assert.match(layout([["Region", "Notes"], ["West", "late"]]).problem, /no numbers to chart, only text/);
	assert.match(layout([["Region", "#REF!"]]).problem, /formulas show #REF!/);
	assert.match(layout([["", ""]]).problem, /nothing in the cells/);
});

test("an error or text among the numbers is a gap, and the chart says so", () => {
	const data = drawn([["Region", "Sales"], ["West", 5], ["East", "#REF!"], ["North", "n/a"]]);
	assert.deepEqual(data.series[0].values, [5, null, null]);
	assert.equal(truncationText(data), "1 cell with an error is left out · 1 cell of text is left out");
	const cells = { first: 1, last: 2, header: true, categories: ["A"], values: ["B"] };
	const restricted = matrixOf([["Region", "Pay"], ["West", "#REF!"]], cells);
	assert.match(chartBodyState(restricted, chartDataOf(restricted, { type: "bar", cells }, {})).message, /have no numbers\. 1 cell with an error/);
});

test("switched, the columns go along the axis and the rows are the series", () => {
	const data = drawn(sales, { switched: true });
	assert.deepEqual(data.categories.map((item) => item.label), ["Sales", "Cost"]);
	assert.deepEqual(data.series.map((item) => [item.label, item.values]), [["West", [1200, 800]], ["East", [1500.5, 900]]]);
	assert.deepEqual(cellAt(data, 1, 0), { row: 2, key: "C" });
	assert.deepEqual(cellAt(drawn(sales), 1, 0), { row: 3, key: "B" });
});

test("a chart keeps where its cells are and nothing they say", () => {
	const { cells } = layout(sales);
	const data = drawn(sales);
	assert.deepEqual(data.colors.map((item) => item.name), ["column:B", "column:C"], "colours go by place");
	const chart = normalizeChartObject({ id: "x", config: { type: "bar", cells, seriesColors: data.colors } });
	assert.deepEqual(chart.config.cells, cells);
	assert.equal(chart.name, "Chart");
	assert.doesNotMatch(JSON.stringify(chart), /West|Sales|1200/);
	assert.equal(normalizeChartObject({ config: { cells: { first: 3, last: 1, values: ["A"] } } }).config.cells, undefined, "a range that is none is dropped");
});

test("more than eight columns draw the first eight, or all of them along the axis", () => {
	const months = [["Region", ...Array.from({ length: 12 }, (_, index) => `M${index + 1}`)], ["West", ...Array(12).fill(1)], ["East", ...Array(12).fill(2)]];
	const across = drawn(months);
	assert.equal(across.series.length, 8);
	assert.match(truncationText(across), /8 series · choose fewer cells/);
	assert.equal(suggestedCellChart(matrixOf(months, layout(months).cells)).switched, true);
	assert.equal(drawn(months, { switched: true }).categories.length, 12);
});

test("dates down the side start as a line, and the title names the cells", () => {
	const months = [["Month", "Sales"], ["Jan 2026", 1], ["Feb 2026", 2], ["Mar 2026", 3], ["Apr 2026", 4]];
	assert.equal(suggestedCellChart(matrixOf(months, layout(months).cells)).type, "line");
	assert.equal(suggestedCellChart(matrixOf(sales, layout(sales).cells)).type, "bar");
	assert.equal(cellTitle({}, ["Sales", "Cost"], "Region"), "Sales and Cost by Region");
	assert.equal(cellTitle({ title: "Mine" }, ["Sales"], "Region"), "Mine");
});

test("one cell takes the filled block around it, and a typed reference its own", () => {
	const filled = (row, column) => row >= 1 && row <= 3 && column >= 1 && column <= 2;
	const size = { rows: 1000, columns: 26, filled };
	const block = { startRow: 1, endRow: 3, startColumn: 1, endColumn: 2 };
	assert.deepEqual(filledBlock({ row: 2, column: 1 }, size), block);
	assert.deepEqual(filledBlock({ row: 4, column: 2 }, size), block, "from the empty cell under the last entry");
	assert.equal(filledBlock({ row: 20, column: 9 }, size), null);
	assert.deepEqual(parseCells("$b$2:C4", size), block);
	assert.deepEqual(parseCells("A:C", size), { startRow: 0, endRow: 999, startColumn: 0, endColumn: 2 });
	assert.deepEqual(parseCells("C2:C4, A2:A4", size), { startRow: 1, endRow: 3, startColumn: 0, endColumn: 2, columns: [0, 2] }, "columns apart over the same rows");
	assert.deepEqual(parseCells("A:A,C:C", size).columns, [0, 2]);
	for (const text of ["", "A", "A1:B", "A1:AB4", "A0", "Sheet!A1", "A1:A5, C1:C6", "A:A,"]) assert.equal(parseCells(text, size), null, text);
});

test("a chart waiting for its pivot is dropped when the build is cancelled or its sheet is left", (t) => {
	fakeActions();
	const before = { activeWorksheetId: state.activeWorksheetId, pivotStatus: state.pivotStatus, source: state.source };
	t.after(() => Object.assign(state, before, { chartAfterPivot: null }));
	const waiting = () => ({ sheet: "p", building: false });
	Object.assign(state, { activeWorksheetId: "p", pivotStatus: "cancelled", chartAfterPivot: waiting() });
	checkChartRequest();
	assert.ok(state.chartAfterPivot, "a cancel from before it was asked for does not count");
	for (const status of ["building", "cancelled"]) {
		state.pivotStatus = status;
		checkChartRequest();
	}
	assert.equal(state.chartAfterPivot, null);
	Object.assign(state, { activeWorksheetId: "other", chartAfterPivot: waiting() });
	checkChartRequest();
	assert.equal(state.chartAfterPivot, null);
	state.source = blankSheetSource;
	assert.equal(exportedChart(), null, "no file is given a chart of cells");
});

// firstrun (round 34): cells selected on a table made an empty pivot, though every row was loaded.
test("a block of a table's rows is named by its columns, not by its first row", () => {
	const rows = [["Central", "2025-10-01", 502], ["Central", "2025-11-01", 513], ["West", "2025-12-01", 511]];
	const names = { A: "Region", B: "Month", C: "Target sales" };
	const read = (row, key) => ({ ...sheetOf(rows)(row, key), formula: key === "C" });
	const { cells } = tableLayout({ first: 2, last: 3, keys: ["B", "C"], reference: "B2:C3" }, read, (key) => names[key]);
	assert.deepEqual(cells, { first: 2, last: 3, header: false, named: true, categories: ["B"], values: ["C"] });
	const matrix = cellMatrix(cells, read, { shown: new Set(["A", "B", "C"]), letterOf: (key) => key, nameOf: (key) => names[key] });
	const data = chartDataOf(matrix, { type: "bar", measureIndex: 0, cells }, { maxCategories: 100, maxSeries: 8 });
	assert.deepEqual(data.categories.map((item) => item.label), ["2025-11-01", "2025-12-01"], "the first selected row is a value, not a heading");
	assert.deepEqual(data.series.map((item) => [item.label, item.values]), [["Target sales", [513, 511]]]);
	assert.match(tableLayout({ first: 1, last: 3, keys: ["A"], reference: "A1:A3" }, read, (key) => names[key]).problem, /no numbers/);
});

test("a saved chart of a table's cells keeps its names, and a long column key", () => {
	const key = `C${"x".repeat(200)}`;
	const { config } = normalizeChartObject({ id: "c1", type: "chart", config: { type: "bar", cells: { first: 1, last: 9, header: false, named: true, categories: ["B"], values: [key] } } });
	assert.deepEqual(config.cells, { first: 1, last: 9, header: false, named: true, categories: ["B"], values: [key] });
});

test("Chart draws a table's selected cells when every row is loaded, and otherwise says why not", async (t) => {
	const [{ matrixOfCells, tableSelection }, { actions }] = await loadBrowserModules(["./chart-cells.js", "./actions.js"]);
	const keep = ["source", "page", "pageRowNumbers", "pageSegments", "selection", "columnLayout"];
	const kept = Object.fromEntries(keep.map((name) => [name, state[name]]));
	const numbered = actions.globalRowNumber;
	actions.globalRowNumber = (row) => row + 1;
	const snapshot = actions.createQuerySnapshot;
	actions.createQuerySnapshot = () => ({});
	t.after(() => { Object.assign(state, kept); actions.globalRowNumber = numbered; actions.createQuerySnapshot = snapshot; });
	const page = {
		columns: [{ key: "region", label: "Region", type: "text" }, { key: "month", label: "Month", type: "date" }, { key: "sales", label: "Sales", type: "currency" }],
		rows: [{ region: "West", month: "2026-01-01", sales: "10.50" }, { region: "East", month: "2026-02-01", sales: "20.25" }, { region: "East", month: "2026-03-01", sales: "30" }],
	};
	Object.assign(state, { source: "DEMO.PUBLIC.T", page, pageRowNumbers: [1, 2, 3], pageSegments: [{ page: {} }] });
	const select = (mode, anchorRow, anchorColumn, focusRow, focusColumn) => { state.selection = { mode, anchorRow, anchorColumn, focusRow, focusColumn }; };
	select("cells", 0, 1, 1, 2);
	const { cells } = tableSelection();
	assert.deepEqual([cells.first, cells.last, cells.categories, cells.values], [1, 2, ["month"], ["sales"]]);
	assert.equal(matrixOfCells(cells).measures[0].name, "Sales");
	select("cells", 0, 0, 0, 0);
	assert.equal(tableSelection(), null, "one cell names nothing to chart");
	select("cells", 0, 0, 2, 0);
	assert.deepEqual(tableSelection(), { reason: "words", keys: ["region"] });
	state.pageSegments = [{ page: { nextCursor: "more" } }];
	select("cells", 0, 1, 1, 2);
	assert.deepEqual(tableSelection(), { reason: "partial", keys: ["month", "sales"] });
	assert.equal(matrixOfCells(cells).notLoaded, true, "a chart made before says its rows are not all here");
	assert.match(chartBodyState(matrixOfCells(cells), { type: "bar", cells }).message, /needs all of its rows loaded/);
	select("rows", 1, 2, 1, 0);
	assert.equal(tableSelection(), null, "a whole row of a large table names no columns");
});
