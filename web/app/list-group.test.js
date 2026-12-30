import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [, { listPlan, isListFormula, isSummaryFormula }, { summaryAnswer, summaryRequest, SummaryRefusal }] = await loadBrowserModules(["./cell-values.js", "./list-formula.js", "./list-group.js"]);
void fakeActions;

const keys = { C: "region", D: "restaurant", E: "net", F: "orders", H: "status" };
const plan = (text) => listPlan(text, { scalar: (value) => (value.startsWith("\"") ? value.slice(1, -1) : Number(value)), keyOf: (_, letters) => keys[letters] || letters });
const part = (columns, rows, more = {}) => ({ columns: columns.map(([key, type]) => ({ key, type })), rows, ...more });
const sum = "__aggregate__sum__net";
const options = { labelOf: (key) => key.toUpperCase() };

const grouped = (names, figures, more = {}) => ({
	leaf: part([["region", "text"], [sum, "currency"]], names.map((region, at) => ({ region, [sum]: figures[at] })), more),
	rowTotals: part([], []), columnTotals: part([], []),
	grandTotal: part([[sum, "currency"]], [{ [sum]: figures.reduce((total, value) => total + value, 0) }]),
});

test("GROUPBY and PIVOTBY are read, over filters and with their options", () => {
	const read = plan("=GROUPBY('Orders'!C:C, 'Orders'!E:E, SUM, 3, -1, -2, 'Orders'!H:H=\"Open\")");
	assert.equal(read.sheet, "Orders");
	assert.deepEqual(read.group, { rows: ["region"], columns: [], values: ["net"], function: "sum", counted: "SUM", headers: true, rowTotals: -1, rowSort: -2, columnTotals: 0, columnSort: 1 });
	assert.deepEqual(read.groups, [[{ column: "status", operator: "equals", value: "Open" }]]);
	assert.deepEqual(plan("=GROUPBY(HSTACK('Orders'!C:C,'Orders'!H:H), 'Orders'!E:F, average)").group.values, ["net", "orders"]);
	assert.equal(plan("=TAKE(GROUPBY('Orders'!D:D, 'Orders'!E:E, SUM,,,-2), 10)").take, 10);
	assert.deepEqual(plan("=PIVOTBY('Orders'!C:C, 'Orders'!H:H, 'Orders'!E:E, COUNTA)").group.columns, ["status"]);
	assert.ok(isListFormula("=GROUPBY(a,b,SUM)") && isSummaryFormula("= take(PIVOTBY(a,b,c,SUM),2)") && !isSummaryFormula("=UNIQUE(a)"));
	for (const [text, why] of [
		["=GROUPBY('Orders'!C:C, 'Orders'!E:E, LAMBDA)", /function/],
		["=GROUPBY('Orders'!C:C, 'Orders'!E:E, SUM, 0, 2)", /subtotals/],
		["=GROUPBY('Orders'!C:C, 'Orders'!E:E, SUM, 0, 1, 7)", /sorts GROUPBY/],
		["=SORT(GROUPBY('Orders'!C:C, 'Orders'!E:E, SUM))", /by itself/],
		["=PIVOTBY('Orders'!C:C, 'Orders'!H:H, 'Orders'!E:F, SUM)", /one column of values/],
		["=GROUPBY('Orders'!C2:C9, 'Orders'!E:E, SUM)", /whole columns/],
	]) assert.throws(() => plan(text), (error) => why.test(error.reason?.summary || error.message), text);
});

test("a summary asks a bounded pivot, never SQL", () => {
	const request = summaryRequest({ source: "DB.S.T", filters: [], calculatedColumns: [] }, plan("=GROUPBY('Orders'!C:C, 'Orders'!E:E, SUM)"));
	assert.deepEqual(request, { source: "DB.S.T", search: "", filters: [], calculatedColumns: [], rows: ["region"], columns: [], measures: [{ column: "net", function: "sum" }], limit: 25_000 });
});

test("a summary lists its groups with the warehouse's total, in the order asked", () => {
	const result = grouped(["East", "North", "West"], [2, 3, 1]);
	const read = (text, extra) => summaryAnswer(plan(text), result, { ...options, ...extra }).rows;
	assert.deepEqual(read("=GROUPBY(O!C:C, O!E:E, SUM)"), [["East", 2], ["North", 3], ["West", 1], ["Total", 6]]);
	assert.deepEqual(read("=GROUPBY(O!C:C, O!E:E, SUM, 3, -1, -2)"), [["REGION", "NET"], ["Total", 6], ["North", 3], ["East", 2], ["West", 1]]);
	assert.deepEqual(read("=GROUPBY(O!C:C, O!E:E, SUM, 0, 0, -1)"), [["West", 1], ["North", 3], ["East", 2]]);
	assert.deepEqual(read("=GROUPBY(O!C:C, O!E:E, SUM, 0, 0)", { orderOf: () => ["West", "East"] }), [["West", 1], ["East", 2], ["North", 3]]);
	assert.deepEqual(read("=TAKE(GROUPBY(O!C:C, O!E:E, SUM, 0, 1, -2), 1)"), [["North", 3]]);
});

test("a cut summary has no total, and is refused where it cannot be ordered", () => {
	const names = Array.from({ length: 1500 }, (_, at) => `R${String(at).padStart(4, "0")}`);
	const all = grouped(names, names.map(() => 1));
	const answer = summaryAnswer(plan("=GROUPBY(O!C:C, O!E:E, SUM)"), all, options);
	assert.equal(answer.more, true);
	assert.equal(answer.total, 1500);
	assert.equal(answer.rows.length, 1000);
	assert.notEqual(answer.rows.at(-1)[0], "Total");
	const cut = grouped(["A", "B"], [1, 2], { truncated: true, groups: 40_000 });
	assert.equal(summaryAnswer(plan("=GROUPBY(O!C:C, O!E:E, SUM)"), cut, options).total, 40_000);
	assert.throws(() => summaryAnswer(plan("=GROUPBY(O!C:C, O!E:E, SUM,,, -2)"), cut, options), SummaryRefusal);
});

test("PIVOTBY lays the values out across, with the warehouse's totals, and refuses more columns than fit", () => {
	const pivot = (states, more = {}) => ({
		leaf: part([["region", "text"], ["status", "text"], [sum, "currency"]], [{ region: "East", status: states[0], [sum]: 1 }, { region: "West", status: states[1], [sum]: 4 }], more),
		rowTotals: part([["region", "text"], [sum, "currency"]], [{ region: "East", [sum]: 1 }, { region: "West", [sum]: 4 }]),
		columnTotals: part([["status", "text"], [sum, "currency"]], states.map((status, at) => ({ status, [sum]: [1, 4][at] || 0 }))),
		grandTotal: part([[sum, "currency"]], [{ [sum]: 5 }]),
	});
	const read = (text) => summaryAnswer(plan(text), pivot(["Open", "Shut"]), options).rows;
	assert.deepEqual(read("=PIVOTBY(O!C:C, O!H:H, O!E:E, SUM)"), [["", "Open", "Shut", "Total"], ["East", 1, "", 1], ["West", "", 4, 4], ["Total", 1, 4, 5]]);
	assert.deepEqual(read("=PIVOTBY(O!C:C, O!H:H, O!E:E, SUM, 3, 0, -2, 0, -1)"), [["REGION", "Shut", "Open"], ["West", 4, ""], ["East", "", 1]]);
	assert.throws(() => summaryAnswer(plan("=PIVOTBY(O!C:C, O!H:H, O!E:E, SUM)"), pivot(Array.from({ length: 30 }, (_, at) => `S${at}`)), options), /30 columns/);
});
