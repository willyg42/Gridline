import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";
const [{ state }, { blankSheetPage }, { reportDefinition, tablesHidingSmallGroups }, { reportRuleNotes }, { forgetDescribedColumns }, { rememberPivotData, forgetPivotValues }, { forgetSpills }, { forgetSheetTotals }] = await loadBrowserModules(["./state.js", "./blank-sheet-model.js", "./report-schedule.js", "./report-schedule-model.js", "./described-columns.js", "./pivot-values.js", "./list-spill.js", "./sheet-totals.js"]);

const table = (layout, view = {}) => ({ id: "Orders", name: "Orders", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "DB.S.ORDERS", columnLayout: layout, view, values: {}, formulas: {} }] });
const summary = { id: "Summary", name: "Summary", activeObjectId: "s", objects: [{ id: "s", type: "connectedTable", source: "gridline:sheet", values: {}, formulas: {} }] };

function setup(t, layout, formulas, view) {
	// The other tests share these.
	const before = { ...state };
	t.after(() => {
		forgetDescribedColumns();
		Object.assign(state, before);
	});
	fakeActions({ globalRowNumber: (row) => row + 1 });
	const page = blankSheetPage();
	Object.assign(state, { page, source: "gridline:sheet", worksheetName: "Summary", activeWorksheetId: "Summary", worksheets: [table(layout, view), summary], pivotResult: null, formulas, values: {}, formats: {}, pageRowNumbers: page.rows.map((_, index) => index + 1), formulaValueCache: new Map(), names: [] });
}

const typed = () => ({ "sheet:1\u001fA": { expression: "=SUM(Orders!B:B)", columns: {}, sheetColumns: { orders: { B: "salary" } } } });

test("a report is sent with the letters the screen reads", (t) => {
	setup(t, { order: ["region", "salary", "units"], hidden: ["region"] }, typed());
	const { report } = reportDefinition();
	assert.equal(report.cells[0].formula, "=SUM(Orders!A:A)");
	assert.deepEqual(report.tables[0].columns, ["salary", "units"]);
});

test("a formula over a column no longer shown is not sent", (t) => {
	setup(t, { order: ["region", "salary", "units"], hidden: ["salary"], restricted: ["salary"] }, typed());
	assert.throws(() => reportDefinition(), /Cell A1 points at a column that is not shown/);
});

test("small-group hiding and changed calculated columns are noted on a report's schedule", (t) => {
	setup(t, { order: ["region", "salary"] }, typed(), { pivot: { hideBelow: 5 } });
	assert.deepEqual(tablesHidingSmallGroups(), ["DB.S.ORDERS"]);
	const report = { tables: [{ sheet: "Orders", source: "DB.S.ORDERS", columns: ["c"], calculatedColumns: [{ key: "c", name: "Bonus", expression: "=1" }] }] };
	const notes = reportRuleNotes(report, () => ({ hidesSmallGroups: true, calculatedColumns: [{ key: "c", name: "Bonus", expression: "=2" }] }));
	assert.match(notes[0], /hides small groups/);
	assert.match(notes[1], /Bonus on Orders has changed/);
	assert.deepEqual(reportRuleNotes(report, () => ({ calculatedColumns: report.tables[0].calculatedColumns })), []);
});

test("a report names the pivot it reads and which items each cell held", (t) => {
	setup(t, { order: ["region", "salary"] }, { "sheet:1\u001fA": { expression: "=Pivot!B2", columns: {} } });
	const measures = [{ function: "sum", column: "salary", format: "automatic", showAs: "normal" }];
	const pivot = { id: "Pivot", name: "Pivot", activeObjectId: "p", objects: [{ id: "p", type: "connectedTable", source: "DB.S.ORDERS", columnLayout: { order: ["region", "salary"] }, pivotSheet: true, view: { pivot: { rows: ["region"], columns: [], measures } }, values: {}, formulas: {} }] };
	state.worksheets = [...state.worksheets, pivot];
	assert.throws(() => reportDefinition(), /has not been shown yet/);
	const path = [{ dimension: "region", value: "East" }];
	t.after(() => forgetPivotValues("Pivot"));
	rememberPivotData("Pivot", { report: { fields: [{ dimension: "region", names: ["region"] }], values: [{ measure: measures[0], names: ["Sum of salary"] }], places: [[], [null, { value: 0, path }]] } });
	const { report } = reportDefinition();
	assert.deepEqual(report.tables, []);
	assert.equal(report.pivots[0].spec.source, "DB.S.ORDERS");
	assert.deepEqual(report.pivots[0].cells, { B2: { value: 0, path } });
	state.formulas = { "sheet:1\u001fA": { expression: "=Pivot!A2", columns: {} } };
	assert.throws(() => reportDefinition(), /holds no value of that pivot/);
});

test("a report sends the custom sort orders of a table's columns, but none of a restricted one", (t) => {
	setup(t, { order: ["region", "salary", "units"], hidden: ["salary"], restricted: ["salary"], sortOrders: { region: ["West", "East"], units: [], salary: ["High"] } }, { "sheet:1\u001fA": { expression: "=SUM(Orders!A:A)", columns: {} } });
	assert.deepEqual(reportDefinition().report.tables[0].sortOrders, [{ column: "region", values: ["West", "East"] }]);
});

test("a report sends grouped summaries, spilled totals and the columns sorted as usual", async (t) => {
	const fetched = globalThis.fetch;
	globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ columns: [] }) });
	// What was asked of the table is answered before the next test.
	t.after(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
		forgetDescribedColumns();
		forgetSpills();
		forgetSheetTotals();
		globalThis.fetch = fetched;
	});
	setup(t, { order: ["region", "salary", "units"], sortOrders: { region: [] } }, {
		"sheet:1\u001fA": { expression: "=GROUPBY(Orders!A:A,Orders!B:B,SUM)", columns: {} },
		"sheet:1\u001fE": { expression: "=SUMIFS(Orders!B:B,Orders!A:A,A1:A3)", columns: {} },
	});
	const { report } = reportDefinition();
	assert.deepEqual(report.cells.map(({ formula }) => formula), ["=GROUPBY(Orders!A:A,Orders!B:B,SUM)", "=SUMIFS(Orders!B:B,Orders!A:A,A1:A3)"]);
	assert.deepEqual(report.tables[0].plainOrders, ["region"]);
});
