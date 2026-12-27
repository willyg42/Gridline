import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [putting, { withoutPivotFields, takenOutText }, { exportValueColumns }, { exportChart }, { state }, { elements }, edits, steps, model, { registerActions }] = await loadBrowserModules(["./pivot-put-back.js", "./pivot-restricted.js", "./pivot-draft.js", "./export.js", "./state.js", "./elements.js", "./cell-edits.js", "./restriction-steps.js", "./globals.js", "./actions.js"]);

// The files share one state: each test leaves it as it was.
const initial = { ...state };

const sum = (column, more = {}) => ({ function: "sum", column, ...more });
const columns = [{ key: "region", label: "Region", type: "text" }, { key: "pay", label: "Pay", type: "currency" }, { key: "sales", label: "Sales", type: "currency" }];
const own = (...keys) => (from) => new Set(from ? [] : keys);
const bar = (config) => [{ id: "c1", type: "chart", title: "Pay by region", config: { type: "bar", measureIndex: 0, ...config } }];

function sheets() {
	const data = { id: "t0", type: "connectedTable", source: "S", columnLayout: { order: ["region", "pay", "sales"], hidden: [], pinned: [], widths: {} }, view: {} };
	const pivotTable = { id: "t1", type: "connectedTable", source: "S", columnLayout: { order: ["region", "pay", "sales"], hidden: [], pinned: [], widths: {} }, view: { pivot: { rows: ["region"], columns: [], measures: [sum("pay")], rowRule: { measureIndex: 0, direction: "desc", limit: 5 } } } };
	const other = { id: "t2", type: "connectedTable", source: "T", columnLayout: { order: [], hidden: [], pinned: [], widths: {} }, view: { pivot: { rows: ["region"], columns: [], measures: [sum("target"), sum("pay", { from: "S", name: "Pay" })] } } };
	return [{ id: "w0", name: "Data", objects: [data] }, { id: "w1", name: "By region", objects: [pivotTable, ...bar({ axisMax: 9 })] }, { id: "w2", name: "Targets", objects: [other] }];
}

function open(t) {
	t.after(() => Object.assign(state, initial));
	const calls = fakeActions();
	registerActions({ restoreRestriction: steps.restoreRestriction, loadPivot: () => {} });
	for (const box of [elements.columnSearch, elements.columnPanelSearch]) if (box) box.value = "";
	elements.columnList.children = [{}];
	elements.pivotPanel.hidden = true;
	elements.scheduledExportsButton.hidden = true;
	elements.restrictColumnDialog.open = false;
	const worksheets = sheets();
	Object.assign(state, {
		source: "S", worksheets, activeWorksheetId: "w0", activeConnectedTableId: "t0", availableColumns: columns, calculatedColumns: [], columnLayout: worksheets[0].objects[0].columnLayout,
		pivot: { rows: [], columns: [], measures: [] }, pivotResult: null, search: "", searchColumns: ["region"], filters: [], editUndo: [], editRedo: [], page: { rows: [], columns: [], rowIds: [] }, queryBaseline: null,
	});
	return { calls, worksheets };
}
const pivotOf = (worksheets, index) => worksheets[index].objects[0].view.pivot;

test("a pivot loses a restricted value and gets it back with its ranking and chart", () => {
	const pivot = { rows: ["region"], columns: [], measures: [sum("pay")], rowRule: { measureIndex: 0, direction: "desc", limit: 5 } };
	const table = {};
	const charts = bar({ axisMax: 9 });
	const next = putting.leaveOut(table, pivot, charts, own("pay"));
	assert.deepEqual([next.pivot.measures, next.pivot.rowRule], [[{ function: "count", column: "" }], null]);
	assert.deepEqual([next.charts[0].title, next.charts[0].config.axisMax], ["", undefined], "what was set for the value goes with it");
	table.pivotLeftOut = next.record;
	const back = putting.putBack(table, next.pivot, [{ ...charts[0], ...next.charts[0] }], own());
	assert.deepEqual([back.pivot, back.charts[0].title, back.charts[0].config.axisMax, back.record], [pivot, "Pay by region", 9, null]);
	assert.equal(putting.putBack(table, { ...next.pivot, columns: ["sales"] }, charts, own()), null, "one changed since stays as it is");
	const updated = { ...next.pivot, measures: next.pivot.measures.map((measure) => ({ ...measure, format: "automatic" })) };
	assert.ok(putting.putBack(table, updated, charts, own()), "Update alone is no change");
});

test("with two columns restricted, lifting one brings back only its own", () => {
	const pivot = { rows: ["region"], columns: [], measures: [sum("pay"), sum("sales"), { function: "count", column: "" }] };
	const table = {};
	const first = putting.leaveOut(table, pivot, [], own("pay"));
	table.pivotLeftOut = first.record;
	const second = putting.leaveOut(table, first.pivot, [], own("pay", "sales"));
	table.pivotLeftOut = second.record;
	const back = putting.putBack(table, second.pivot, [], own("sales"));
	assert.deepEqual(back.pivot.measures, [sum("pay"), { function: "count", column: "" }]);
	table.pivotLeftOut = back.record;
	assert.deepEqual(putting.putBack(table, back.pivot, [], own()).pivot, pivot);
});

test("a sort by one restricted field's value is not remembered: it holds that value", () => {
	const pivot = { rows: ["region"], columns: ["pay"], measures: [sum("sales")], rowRule: { measureIndex: 0, direction: "desc" }, columnSort: { key: "[123456]", label: "123456", measureIndex: 0, direction: "desc" } };
	const next = putting.leaveOut({}, pivot, [], own("pay"));
	assert.doesNotMatch(JSON.stringify(next.record), /123456/);
});

test("a chart's remembered colours keep no value of a restricted field, and its settings still come back", () => {
	const pivot = { rows: ["region"], columns: ["status"], measures: [sum("sales", { name: "Sales" })] };
	const table = {};
	const charts = bar({ axisMax: 9, seriesColors: [{ name: "West", place: 0 }, { name: "Central", place: 1, color: "#123456" }, { name: "Sales", place: 2 }] });
	const saved = JSON.stringify(charts);
	const next = putting.leaveOut(table, pivot, charts, own("region"));
	assert.doesNotMatch(JSON.stringify([next.record, next.charts]), /West|Central/);
	assert.deepEqual(next.charts[0].config.seriesColors, [{ name: "Sales", place: 2 }]);
	assert.equal(JSON.stringify(charts), saved, "asking what would happen changes nothing");
	table.pivotLeftOut = next.record;
	// Drawn since, the chart remembers what it shows now: that is no change by hand.
	const drawn = [{ ...charts[0], ...structuredClone(next.charts[0]) }];
	drawn[0].config.seriesColors = [{ name: "Open", place: 0 }];
	const back = putting.putBack(table, next.pivot, drawn, own());
	assert.deepEqual([back.pivot, back.charts[0].title, back.charts[0].config.axisMax], [pivot, "Pay by region", 9]);
	const unchanged = putting.leaveOut({}, { ...pivot, measures: [sum("sales"), sum("pay")] }, charts, own("pay"));
	assert.match(JSON.stringify(unchanged.charts), /West/, "colours of a field that stays are kept");
});

// The schedule's request without a column is what the changed pivot exports:
// otherwise its card says the pivot changed, though only the restriction did.
test("taking a column out of a schedule gives what the pivot on screen exports", () => {
	const shapes = [
		[[sum("pay")], 0], [[sum("pay"), sum("sales")], 0], [[sum("sales"), sum("pay")], 1], [[sum("sales"), sum("pay"), { function: "count", column: "" }], 1],
		[[sum("pay"), { function: "ratio", column: "sales", denominator: "pay" }], 1], [[sum("sales"), sum("sales", { showAs: "percentGrand" }), sum("pay")], 2], [[sum("pay", { name: "Cost" }), sum("sales", { name: "Net" })], 1],
	];
	const exported = (pivot, chart) => {
		const measures = pivot.measures.filter((measure, index, all) => all.findIndex((each) => each.function === measure.function && each.column === measure.column && each.denominator === measure.denominator) === index).map(({ function: summary, column, denominator }) => ({ function: summary, column, ...(denominator ? { denominator } : {}) }));
		const written = exportValueColumns(pivot.measures, measures, columns);
		return { format: "xlsx", pivot: { source: "S", rows: pivot.rows, columns: pivot.columns, measures }, pivotOptions: { values: written.values, chart: exportChart({ ...chart, title: chart.title, titlePeriods: false }, written.positions) } };
	};
	for (const [measures, measureIndex] of shapes) {
		const pivot = { rows: ["region"], columns: [], measures };
		const charts = bar({ measureIndex });
		const next = putting.leaveOut({}, pivot, charts, own("pay"));
		if (!next) continue;
		const { takenOut, ...scheduled } = withoutPivotFields(exported(pivot, { ...charts[0].config, title: "T" }), "S", ["pay"]);
		const screen = exported(next.pivot, { ...next.charts[0].config, title: "T" });
		assert.ok(takenOut.values.length);
		assert.deepEqual([scheduled.pivot, scheduled.pivotOptions.values, scheduled.pivotOptions.chart.value], [screen.pivot, screen.pivotOptions.values, screen.pivotOptions.chart.value], JSON.stringify(measures));
	}
});

// hr (round 32): restricting turned a value into Count of Rows on another
// sheet, Ctrl+Z said "Nothing to undo", and lifting did not bring it back.
test("a restriction is one undo step that puts every pivot back", (t) => {
	const { worksheets } = open(t);
	const before = structuredClone([pivotOf(worksheets, 1), pivotOf(worksheets, 2)]);
	assert.deepEqual(putting.pivotPlans("pay"), [
		"The pivot on By region will show Count of Rows instead of Sum of Pay, and will have every row, as its Top N or value filter used a restricted column.",
		"The pivot on Targets will no longer have Pay.",
	]);
	const { pivots } = steps.restrictStep("pay", "Pay");
	assert.deepEqual(pivots.map((each) => each.sheet.name), ["By region", "Targets"]);
	assert.deepEqual(pivotOf(worksheets, 1).measures, [{ function: "count", column: "" }]);
	assert.deepEqual(state.columnLayout.hidden, ["pay"]);
	assert.equal(state.editUndo.length, 1);
	edits.undoEdit();
	assert.deepEqual([pivotOf(worksheets, 1), pivotOf(worksheets, 2)], before);
	assert.deepEqual([state.columnLayout.hidden, state.columnLayout.restricted, worksheets[1].objects[0].columnLayout.hidden], [[], undefined, []], "shown again where it was");
	assert.equal(worksheets[1].objects[1].title, "Pay by region");
	edits.redoEdit();
	assert.deepEqual(state.columnLayout.restricted, ["pay"]);
	steps.liftStep("pay", "Pay");
	assert.deepEqual(pivotOf(worksheets, 1), before[0], "lifting puts it back too");
	assert.deepEqual(state.columnLayout.hidden, ["pay"], "though the column stays hidden");
});

// steward (round 32, B24): Ctrl+Z after restricting took back an earlier edit.
test("the restriction is undone before an earlier cell edit, and from any sheet it changed", (t) => {
	const { worksheets } = open(t);
	const edit = { label: "Cell edit", domain: "rules", previous: [], next: [] };
	state.editUndo = [edit];
	steps.restrictStep("pay", "Pay");
	assert.deepEqual(state.editUndo.map((action) => action.label), ["Cell edit", "Restricting Pay"]);
	const [held] = steps.takeHeldSteps(worksheets[1].objects[0]);
	assert.equal(held, state.editUndo.at(-1));
	edits.undoEdit();
	assert.deepEqual(state.editUndo, [edit]);
	assert.deepEqual(steps.takeHeldSteps(worksheets[2].objects[0]), [], "not undone twice");
});

test("what a restriction took out is kept with the workbook, and checked as it is read", (t) => {
	const { worksheets } = open(t);
	steps.restrictStep("pay", "Pay");
	const again = model.normalizeWorkbook(JSON.parse(JSON.stringify(model.serializeWorkbook ? model.serializeWorkbook({ version: 1, activeWorksheetId: "w0", worksheets }) : { version: 1, worksheets })));
	const table = again.worksheets[1].objects[0];
	assert.deepEqual(table.pivotLeftOut.before.pivot.measures.map((measure) => measure.column), ["pay"]);
	assert.deepEqual(table.pivotWaits, { lifted: false, columns: ["Pay"] });
	assert.equal(takenOutText(putting.leftOutNow(table, table.view.pivot, own("pay")).taken).startsWith("shows Count of Rows instead of Sum of Pay"), true);
});
