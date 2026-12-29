import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";

const [{ leftOutOfPivotText, restrictedNote, restrictedPivotText, sheetsShowing, takenOutText, withoutPivotFields, withoutRestrictedFields }, panel, { pivotPendingText }, { state }, { registerActions }, { elements }] = await loadBrowserModules(["./pivot-restricted.js", "./pivot-panel.js", "./pivot-grid.js", "./state.js", "./actions.js", "./elements.js"]);

const sum = (column, more = {}) => ({ function: "sum", column, ...more });
const restricted = (own, other = []) => (source) => new Set(source ? other : own);

// steward (round 31): restricting a column reached no pivot that used it.
test("a pivot loses its restricted fields and values, and keeps the rest", () => {
	const pivot = { rows: ["region", "pay"], columns: ["day@month"], measures: [sum("sales"), sum("pay"), { function: "ratio", column: "sales", denominator: "pay" }, sum("guests")], rowRule: { measureIndex: 3, direction: "desc", limit: 5 }, filters: [{ column: "pay", operator: "greater_than", value: "1" }] };
	const { pivot: next, left, stuck } = withoutRestrictedFields(pivot, restricted(["pay"]));
	assert.equal(stuck, false);
	assert.deepEqual(left, [{ key: "pay", from: "" }]);
	assert.deepEqual([next.rows, next.columns, next.measures], [["region"], ["day@month"], [sum("sales"), sum("guests")]]);
	assert.equal(next.rowRule.measureIndex, 1, "the ranking follows its value");
	assert.deepEqual(next.filters, pivot.filters, "a filter shows nothing of it, and stays");
	assert.equal(withoutRestrictedFields(pivot, restricted(["cost"])).pivot, pivot);
});

test("a pivot of only a restricted value counts instead, and one of only a restricted field is left for the person", () => {
	const only = withoutRestrictedFields({ rows: ["region"], columns: [], measures: [sum("pay")] }, restricted(["pay"]));
	assert.deepEqual(only.pivot.measures, [{ function: "count", column: "" }]);
	const field = { rows: ["pay"], columns: [], measures: [sum("sales")] };
	assert.deepEqual(withoutRestrictedFields(field, restricted(["pay"])), { pivot: field, left: [{ key: "pay", from: "" }], stuck: true });
	assert.equal(restrictedPivotText(["Pay"], true).action, "Choose fields");
	assert.equal(restrictedPivotText(["Pay"], false).text, "Pay is restricted since this pivot was built, so it is out of date. Choose Update (Alt+F5) to build it again without it.");
	assert.equal(leftOutOfPivotText(["Pay", "Bonus"]), "Left Pay and Bonus out of this pivot: they are restricted in this workbook");
	assert.equal(restrictedNote([]), "");
});

test("a compared table's restricted value goes, and what was compared with it", () => {
	const target = sum("pay", { from: "DB.T" });
	const pivot = { rows: ["region"], columns: [], measures: [sum("pay"), sum("pay", { showAs: "percentOfValue", compareTo: "__from____aggregate__sum__pay" }), target] };
	const { pivot: next, left } = withoutRestrictedFields(pivot, restricted([], ["pay"]));
	assert.deepEqual(left, [{ key: "pay", from: "DB.T" }]);
	assert.deepEqual(next.measures, [sum("pay")], "the same column of its own table is not restricted");
});

test("an Update leaves out a column restricted since, asks for nothing else, and says so", async () => {
	const calls = fakeActions();
	registerActions({ setLoading() {} });
	elements.pivotPanel.hidden = true;
	const asked = [];
	globalThis.fetch = async (url, options = {}) => {
		if (options.body) asked.push(options.body);
		return { ok: true, status: 200, headers: new Map(), json: async () => ({ leaf: { rows: [], columns: [] } }) };
	};
	Object.assign(state, { source: "DB.S.PAY", page: { rows: [], columns: [] }, search: "", searchColumns: [], filters: [], calculatedColumns: [], worksheets: [], availableColumns: [{ key: "pay", label: "Pay", type: "number" }, { key: "sales", label: "Sales", type: "number" }], columnLayout: { order: [], hidden: ["pay"], pinned: [], widths: {}, restricted: ["pay"] }, pivot: { rows: ["region"], columns: [], measures: [sum("sales"), sum("pay")] }, pivotResult: { old: true }, pivotStale: true });
	await panel.loadPivot();
	assert.deepEqual(state.pivot.measures, [sum("sales")]);
	assert.ok(asked.length > 0, "the pivot is read");
	assert.ok(asked.every((body) => !body.includes('"pay"')), "without the column");
	assert.ok(calls.some(([name, text]) => name === "showToast" && text === "Left Pay out of this pivot: it is restricted in this workbook"));
});

test("a pivot waiting for Update says a restriction is why, and shows no old figures", async () => {
	fakeActions();
	globalThis.fetch = async () => { throw new Error("nothing is read"); };
	Object.assign(state, { pivot: { rows: ["pay"], columns: [], measures: [sum("sales")] }, pivotResult: { old: true } });
	await panel.loadPivot({ automatic: true });
	assert.equal(state.pivotResult, null);
	assert.match(pivotPendingText(state.pivotStatus).text, /^Pay is restricted, and this pivot has no other row or column field/);
	assert.deepEqual(state.pivot.rows, ["pay"], "the person's pivot is not thrown away");
});

const scheduled = {
	format: "xlsx",
	pivot: { source: "S", rows: ["region", "pay"], columns: [], measures: [sum("pay"), sum("sales")], rowRule: { measureIndex: 1, direction: "desc", limit: 3 } },
	measureNames: ["Pay", "Sales"],
	pivotOptions: {
		values: [{ measure: 0, name: "Pay" }, { measure: 1, name: "Sales" }, { measure: 1, name: "Attainment", kind: "percentOfValue", compareTo: 2 }],
		compare: { source: "T", rows: ["area", "wage"], columns: [], measures: [sum("target")] },
		layout: { order: { value: 1, direction: "desc" } }, chart: { type: "bar", value: 2, lines: [0, 1] },
	},
	conditionalFormats: [{ measure: 0, condition: "top" }, { measure: 2, condition: "top" }],
};

test("a scheduled pivot without a column keeps its other values, order, chart and rules", () => {
	const next = withoutPivotFields(scheduled, "S", ["pay"]);
	assert.deepEqual([next.pivot.rows, next.pivot.measures, next.pivot.rowRule.measureIndex, next.measureNames], [["region"], [sum("sales")], 0, ["Sales"]]);
	assert.deepEqual(next.pivotOptions.values, [{ measure: 0, name: "Sales" }, { measure: 0, name: "Attainment", kind: "percentOfValue", compareTo: 1 }]);
	assert.deepEqual(next.pivotOptions.compare.rows, ["area"], "matched by the fields that are left");
	assert.equal(next.pivotOptions.layout.order.value, 0);
	assert.deepEqual(next.pivotOptions.chart, { type: "bar", value: 1, lines: [0] });
	assert.deepEqual(next.conditionalFormats, [{ measure: 1, condition: "top" }]);
	const { takenOut, ...sent } = next;
	assert.ok(!JSON.stringify(sent).includes("pay"));
	assert.deepEqual(takenOut, { values: [{ name: "Pay", function: "sum", column: "pay" }], columns: [], order: "", instead: false });
	assert.equal(scheduled.pivot.rows.length, 2, "the schedule read is as it was");
});

test("a compared table's column is taken out of a scheduled pivot, and a pivot of nothing else is not", () => {
	const next = withoutPivotFields(scheduled, "T", ["target"]);
	assert.equal(next.pivotOptions.compare, undefined);
	assert.deepEqual(next.pivotOptions.values.map((value) => value.name), ["Pay", "Sales"]);
	assert.deepEqual([next.pivotOptions.chart.value, next.pivotOptions.chart.lines], [1, [0]], "the chart plots what stands at its place, as on screen");
	assert.deepEqual(next.takenOut.values.map((value) => value.name), ["Attainment"]);
	assert.equal(withoutPivotFields({ pivot: { source: "S", rows: ["pay"], columns: [], measures: [sum("sales")] } }, "S", ["pay"]), null);
	assert.deepEqual(withoutPivotFields({ pivot: { source: "S", rows: ["region"], columns: [], measures: [sum("pay")] } }, "S", ["pay"]).pivot.measures, [{ function: "count", column: "" }]);
});

// steward (round 32, B22): restricting the month of the targets table dropped
// Sum of Target sales from the next file, and nothing said so.
test("a column that only matches a compared table stays, and takes no figure with it", () => {
	const month = { pivot: { source: "S", rows: ["region", "day@month"], columns: [], measures: [sum("sales")] }, pivotOptions: { values: [{ measure: 0, name: "Sales" }, { measure: 1, name: "Sum of Target sales" }], compare: { source: "T", rows: ["region", "month"], columns: [], measures: [sum("target_sales")] } } };
	const next = withoutPivotFields(month, "T", ["month"]);
	assert.deepEqual(next, month);
	assert.deepEqual(withoutPivotFields(month, "S", ["day"]).pivotOptions.compare.rows, ["region"], "the pivot's own field goes on both sides");
});

test("a count that stands in is written as the pivot on screen writes it", () => {
	const only = { format: "xlsx", pivot: { source: "S", rows: ["region"], columns: [], measures: [sum("pay")], rowRule: { measureIndex: 0, direction: "desc", limit: 5 } }, pivotOptions: { values: [{ measure: 0, name: "Sum of Pay" }], chart: { type: "bar", value: 0, title: "Pay by region", yTitle: "Dollars", axisMax: 9 } } };
	const next = withoutPivotFields(only, "S", ["pay"], () => "Region");
	assert.deepEqual(next.pivotOptions.values, [{ measure: 0, name: "Count of Rows" }]);
	assert.deepEqual(next.pivotOptions.chart, { type: "bar", value: 0, title: "Count of Rows by Region", titlePeriods: true });
	assert.equal(takenOutText(next.takenOut), "shows Count of Rows instead of Sum of Pay, and has every row, as its Top N or value filter used a restricted column");
});

test("the pivots that show a column are found on every sheet, a compared table's too", () => {
	const sheet = (id, source, pivot) => ({ id, objects: [{ type: "connectedTable", source, view: { pivot } }] });
	const worksheets = [
		sheet("own", "S", { rows: ["region"], columns: [], measures: [sum("pay")] }),
		sheet("grouped", "S", { rows: ["pay@bin"], columns: [], measures: [] }),
		sheet("without", "S", { rows: ["region"], columns: [], measures: [sum("sales")] }),
		sheet("elsewhere", "T", { rows: ["region"], columns: [], measures: [sum("pay")] }),
		sheet("compared", "T", { rows: ["region"], columns: [], measures: [sum("pay", { from: "S" })] }),
		{ id: "blank", objects: [] },
	];
	assert.deepEqual(sheetsShowing(worksheets, "S", "pay").filter((id) => id !== "grouped"), ["own", "compared"]);
});

test("the bar itself says in a few words that a restriction changed the pivot", async () => {
	const { restrictedBrief } = await import("./pivot-restricted.js");
	assert.equal(restrictedBrief(["Pay band"]), " · Without Pay band (restricted)");
	assert.equal(restrictedBrief(["A", "B", "C"]), " · Without 3 restricted fields");
	assert.equal(restrictedBrief([], "counts rows instead"), " · Changed by a restriction");
	assert.equal(restrictedBrief([]), "");
});
