import test from "node:test";
import assert from "node:assert/strict";
import { blendResults, matchField, matchFields, otherKey, otherRequest, requestRowRule } from "./pivot-blend-model.js";

const columns = [
	{ key: "region", label: "Region", type: "text" },
	{ key: "business_date", label: "Business date", type: "date" },
	{ key: "status", label: "Status", type: "status" },
	{ key: "net_sales", label: "Net sales", type: "currency" },
];
const targets = [
	{ key: "region", label: "Region", type: "text" },
	{ key: "month", label: "Month", type: "date" },
	{ key: "target_sales", label: "Target sales", type: "currency" },
];

test("fields match by name, and a date by month, quarter or year matches the other table's date", () => {
	assert.deepEqual(matchField("region", columns, targets), { field: "region", other: "region" });
	assert.deepEqual(matchField("business_date@month", columns, targets), { field: "business_date@month", other: "month@month" });
	assert.deepEqual(matchField("business_date@quarter", columns, targets), { field: "business_date@quarter", other: "month@quarter" });
	assert.match(matchField("business_date@week", columns, targets).problem, /by month; group Business date by month, quarter or year/);
	assert.equal(matchField("status", columns, targets).problem, "has no Status field");
	assert.equal(matchField("business_date@month", columns, [{ key: "region", label: "Region", type: "text" }]).problem, "has no date to match Business date");
	const labelled = [{ key: "REGION_NAME", label: "region", type: "text" }];
	assert.equal(matchField("region", columns, labelled).other, "REGION_NAME", "a label that reads the same matches");
});

test("a pivot compares only when every field matches, and says which does not", () => {
	assert.equal(matchFields({ rows: ["region"], columns: ["business_date@month"] }, columns, targets, "Sales targets").problem, "");
	assert.equal(matchFields({ rows: ["region", "status"], columns: [] }, columns, targets, "Sales targets").problem, "Sales targets has no Status field");
});

test("the other table's request uses its own fields, values and the filters it can apply", () => {
	const request = { source: "S", search: "west", filters: [{ column: "region", operator: "equals", value: "West" }, { column: "status", operator: "equals", value: "Watch" }], pivotFilters: [{ column: "business_date", operator: "after", value: "2026-01-01" }], rows: ["region"], columns: ["business_date@month"], measures: [], limit: 500 };
	const { matches } = matchFields(request, columns, targets, "T");
	const other = otherRequest(request, { source: "T", measures: [{ function: "sum", column: "target_sales", label: "Target" }] }, [...matches, { field: "business_date", other: "month" }]);
	assert.deepEqual(other, {
		source: "T",
		filters: [{ column: "region", operator: "equals", value: "West" }],
		pivotFilters: [{ column: "month", operator: "after", value: "2026-01-01" }],
		rows: ["region"], columns: ["month@month"],
		measures: [{ function: "sum", column: "target_sales" }],
		limit: 500,
	}, "a Status filter cannot apply and the search is left out");
});

test("the other table's values join the pivot's cells and totals by field values", () => {
	const sum = "__aggregate__sum__net_sales";
	const target = "__aggregate__sum__target_sales";
	const part = (rows, key, extra = []) => ({ rows, columns: [...extra, { key, type: "currency" }] });
	const result = {
		rows: ["region"], columns: ["business_date@month"],
		leaf: part([{ region: "West", "business_date@month": "2026-01-01", [sum]: 10 }, { region: "East", "business_date@month": "2026-01-01", [sum]: 7 }], sum),
		rowTotals: part([{ region: "West", [sum]: 10 }, { region: "East", [sum]: 7 }], sum),
		columnTotals: part([{ "business_date@month": "2026-01-01", [sum]: 17 }], sum),
		grandTotal: part([{ [sum]: 17 }], sum, [{ key: "spans" }]),
	};
	const other = {
		leaf: part([{ region: "West", "month@month": "2026-01-01", [target]: 12 }, { region: "North", "month@month": "2026-01-01", [target]: 3 }], target),
		rowTotals: part([{ region: "West", [target]: 12 }, { region: "North", [target]: 3 }], target),
		columnTotals: part([{ "month@month": "2026-01-01", [target]: 15 }], target),
		grandTotal: part([{ [target]: 15 }], target),
	};
	const { matches } = matchFields(result, columns, targets, "T");
	const blended = blendResults(result, other, matches);
	assert.deepEqual(blended.leaf.rows, [
		{ region: "West", "business_date@month": "2026-01-01", [sum]: 10, [otherKey(target)]: 12 },
		{ region: "East", "business_date@month": "2026-01-01", [sum]: 7 },
		{ region: "North", "business_date@month": "2026-01-01", [otherKey(target)]: 3 },
	], "matched by region and month; a target with no sales is a row of its own");
	assert.deepEqual(blended.rowTotals.rows.map((row) => row[otherKey(target)]), [12, undefined, 3]);
	assert.equal(blended.columnTotals.rows[0][otherKey(target)], 15);
	assert.equal(blended.grandTotal.rows[0][otherKey(target)], 15);
	assert.deepEqual(blended.leaf.columns.map((column) => column.key), [sum, otherKey(target)], "the new value is typed as the other table types it");
	assert.equal(result.leaf.rows[0][otherKey(target)], undefined, "the pivot's own result is not changed");
});

test("a ranking follows its value into the request, and one by another table's value is not sent", () => {
	const keyOf = (measure) => `${measure.from || ""}:${measure.function}:${measure.column}`;
	const sales = { function: "sum", column: "net_sales" };
	const target = { function: "sum", column: "target_sales", from: "T" };
	const pivot = { measures: [target, sales], rowRule: { field: "region", measureIndex: 1, count: 3 } };
	assert.deepEqual(requestRowRule(pivot, [sales], keyOf), { field: "region", measureIndex: 0, count: 3 });
	assert.equal(requestRowRule({ ...pivot, rowRule: { ...pivot.rowRule, measureIndex: 0 } }, [sales], keyOf), undefined);
	assert.equal(requestRowRule({ measures: [sales] }, [sales], keyOf), undefined);
});
