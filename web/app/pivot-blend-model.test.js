import test from "node:test";
import assert from "node:assert/strict";
import { blendResults, keepsSomeRows, matchField, matchFields, otherKey, otherRequest, requestRowRule, totalsRequest, wholeGroupsDepth, withWholeTotals } from "./pivot-blend-model.js";
import { buildPivotMatrix } from "./globals.js";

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
	assert.deepEqual(matchField("business_date@week", columns, targets), { field: "business_date@week", other: "month@month", spread: "week" }, "by week, the monthly table is read by month and spread");
	assert.deepEqual(matchField("business_date@day", columns, targets), { field: "business_date@day", other: "month@month", spread: "day" });
	assert.equal(matchField("status", columns, targets).problem, "has no Status field");
	assert.equal(matchField("business_date@month", columns, [{ key: "region", label: "Region", type: "text" }]).problem, "has no date to match Business date");
	const labelled = [{ key: "REGION_NAME", label: "region", type: "text" }];
	assert.equal(matchField("region", columns, labelled).other, "REGION_NAME", "a label that reads the same matches");
});

test("a pivot compares on the row fields that match first, and says which does not", () => {
	assert.equal(matchFields({ rows: ["region"], columns: ["business_date@month"] }, columns, targets, "Sales targets").problem, "");
	const deeper = matchFields({ rows: ["region", "status"], columns: [] }, columns, targets, "Sales targets");
	assert.deepEqual([deeper.problem, deeper.depth, deeper.missing, deeper.missingLabel], ["", 1, "has no Status field", "Status"], "Status below Region: the targets show on the Region subtotals");
	assert.deepEqual(deeper.matches.map((match) => match.field), ["region"]);
	assert.equal(matchFields({ rows: ["status", "region"], columns: [] }, columns, targets, "Sales targets").problem, "Sales targets has no Status field", "nothing to match on when the first row field has no match");
	assert.equal(matchFields({ rows: ["region"], columns: ["status"] }, columns, targets, "Sales targets").problem, "Sales targets has no Status field", "every column field must match");
	assert.equal(otherRequest({ rows: ["region", "status"], columns: [], filters: [] }, { source: "T", measures: [] }, deeper.matches).rows.join(), "region", "the other table is asked only for the fields it has");
});

test("values of a table that matches fewer row fields fill the subtotals of those fields", () => {
	const sum = "__aggregate__sum__net_sales";
	const target = "__aggregate__sum__target_sales";
	const part = (rows, key) => ({ columns: [{ key: "region" }, { key, type: "number" }], rows });
	const result = {
		rows: ["region", "business_date@month", "status"],
		columns: [],
		leaf: part([{ region: "West", "business_date@month": "2026-01-01", status: "Open", [sum]: 4 }, { region: "West", "business_date@month": "2026-01-01", status: "Watch", [sum]: 6 }], sum),
		rowTotals: part([{ region: "West", "business_date@month": "2026-01-01", status: "Open", [sum]: 4 }, { region: "West", "business_date@month": "2026-01-01", status: "Watch", [sum]: 6 }], sum),
		columnTotals: part([{ [sum]: 10 }], sum),
		grandTotal: part([{ [sum]: 10 }], sum),
		levelTotals: [{ depth: 1, rows: part([{ region: "West", [sum]: 10 }], sum), cells: part([{ region: "West", [sum]: 10 }], sum) }],
	};
	const other = {
		leaf: part([{ region: "West", "month@month": "2026-01-01", [target]: 12 }], target),
		rowTotals: part([{ region: "West", "month@month": "2026-01-01", [target]: 12 }], target),
		columnTotals: part([{ [target]: 12 }], target),
		grandTotal: part([{ [target]: 12 }], target),
		levelTotals: [{ depth: 1, rows: part([{ region: "West", [target]: 12 }], target), cells: part([{ region: "West", [target]: 12 }], target) }],
	};
	const { matches, depth } = matchFields(result, columns, targets, "T");
	assert.equal(depth, 2);
	const blended = blendResults(result, other, matches, depth);
	assert.equal(blended.leaf.rows.some((row) => otherKey(target) in row), false, "no target on a Status row");
	assert.ok(blended.leaf.columns.some((column) => column.key === otherKey(target)), "but the target is still named, for its heading");
	assert.deepEqual(blended.levelTotals.map((level) => [level.depth, level.rows.rows[0][sum], level.rows.rows[0][otherKey(target)]]), [[1, 10, 12], [2, undefined, 12]], "the region keeps its own subtotal; the month gets a level of its own with the target");
	assert.equal(blended.grandTotal.rows[0][otherKey(target)], 12);
	// Drawn as a pivot, the Region and Month rows show the target and the Status rows do not.
	const measures = [{ function: "sum", column: "net_sales" }, { function: "sum", column: "target_sales", from: "T" }];
	const matrix = buildPivotMatrix(blended, { rows: result.rows, columns: [], measures });
	const west = matrix.rows[0];
	const month = west.children[0];
	assert.deepEqual([matrix.parentTotals.get(west.key)[otherKey(target)], matrix.parentTotals.get(month.key)[otherKey(target)]], [12, 12], "Region and Month show the target");
	assert.equal(matrix.parentTotals.get(month.key)[sum], 10, "and their own sales, rolled up");
	assert.equal(month.children.some((status) => matrix.rowTotals.get(status.key)?.[otherKey(target)] !== undefined), false, "the Status rows have none");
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

test("a pivot filtered by a field the other table lacks keeps that table to its own rows", async () => {
	const { narrowedOnlyHere, keptToOwnRows } = await import("./pivot-blend-model.js");
	const matches = [{ field: "region", other: "region" }, { field: "business_date@month", other: "month@month" }];
	assert.equal(narrowedOnlyHere({ filters: [{ column: "region", operator: "equals", value: "West" }] }, matches), false, "a filter both tables have narrows both");
	assert.equal(narrowedOnlyHere({ filters: [{ column: "status", operator: "equals", value: "Watch" }] }, matches), true);
	assert.equal(narrowedOnlyHere({ filters: [], pivotFilters: [{ column: "status", operator: "in_list", values: ["Watch"] }] }, matches), true);
	assert.equal(narrowedOnlyHere({ filters: [], search: "pizza" }, matches), true);
	assert.equal(narrowedOnlyHere({ filters: [], search: " " }, matches), false);
	const own = { leaf: { rows: [{ region: "Midwest", "business_date@month": "2026-01-01" }, { region: "Southwest", "business_date@month": "2026-01-01" }, { region: "Midwest", "business_date@month": "2026-02-01" }, { region: null, "business_date@month": "2026-02-01" }] } };
	assert.deepEqual(keptToOwnRows(own, { rows: ["region"], columns: ["business_date@month"] }, matches), [{ column: "region", operator: "in_list", value: "", values: ["Midwest", "Southwest", ""], group: "own-rows:0", groupLogic: "and" }], "plain fields only; a blank row keeps the blank");
	const many = { leaf: { rows: Array.from({ length: 501 }, (_, index) => ({ region: `R${index}` })) } };
	assert.deepEqual(keptToOwnRows(many, { rows: ["region"], columns: [] }, matches), [], "too many values to list");
});

test("kept to the pivot's own rows, a target-only row is left out", () => {
	const result = { rows: ["region"], columns: [], leaf: { columns: [], rows: [{ region: "Midwest", __aggregate__a: 5 }] }, rowTotals: { columns: [], rows: [{ region: "Midwest", __aggregate__a: 5 }] }, grandTotal: { columns: [], rows: [{ __aggregate__a: 5 }] } };
	const other = { leaf: { columns: [{ key: "__aggregate__t" }], rows: [{ region: "Midwest", __aggregate__t: 6 }, { region: "West", __aggregate__t: 9 }] }, rowTotals: { columns: [{ key: "__aggregate__t" }], rows: [{ region: "Midwest", __aggregate__t: 6 }, { region: "West", __aggregate__t: 9 }] }, grandTotal: { columns: [{ key: "__aggregate__t" }], rows: [{ __aggregate__t: 6 }] } };
	const matches = [{ field: "region", other: "region" }];
	assert.deepEqual(blendResults(result, other, matches, 1, { ownRowsOnly: true }).rowTotals.rows.map((row) => row.region), ["Midwest"]);
	assert.deepEqual(blendResults(result, other, matches, 1).rowTotals.rows.map((row) => row.region), ["Midwest", "West"], "otherwise it is a row of its own");
});

test("a monthly table is shared out over weeks and days by the days of each month", () => {
	const matches = [{ field: "region", other: "region" }, { field: "business_date@week", other: "month@month", spread: "week" }];
	const sum = "__aggregate__sum__target_sales";
	const average = "__aggregate__avg__target_sales";
	const part = (rows) => ({ columns: [{ key: "region" }, { key: "business_date@week" }], rows });
	const theirs = (rows) => ({ columns: [{ key: "region" }, { key: "month@month" }, { key: sum, label: "Sum of Target sales", type: "currency" }, { key: average, label: "Average of Target sales", type: "currency" }], rows });
	const result = {
		rows: ["region", "business_date@week"],
		columns: [],
		leaf: part([
			{ region: "West", "business_date@week": "2026-09-28", net_sales: 10 },
			{ region: "West", "business_date@week": "2026-10-05", net_sales: 12 },
			{ region: "East", "business_date@week": "2026-10-05", net_sales: 9 },
		]),
		rowTotals: part([]),
		columnTotals: { columns: [], rows: [] },
		grandTotal: { columns: [], rows: [{}] },
	};
	const other = {
		leaf: theirs([
			{ region: "West", "month@month": "2026-09-01", [sum]: 300, [average]: 30 },
			{ region: "West", "month@month": "2026-10-01", [sum]: 310, [average]: 62 },
			{ region: "North", "month@month": "2026-10-01", [sum]: 999, [average]: 1 },
		]),
		rowTotals: theirs([]),
		columnTotals: { columns: [], rows: [] },
		grandTotal: { columns: [{ key: sum }], rows: [{ [sum]: 1609 }] },
	};
	const blended = blendResults(result, other, matches);
	const [across, october, east] = blended.leaf.rows;
	// Mon 28 Sep to Sun 4 Oct: 3 of September's 30 days and 4 of October's 31.
	assert.ok(Math.abs(across[otherKey(sum)] - (300 * 3 / 30 + 310 * 4 / 31)) < 1e-9);
	assert.ok(Math.abs(across[otherKey(average)] - (30 * 3 + 62 * 4) / 7) < 1e-9, "an average holds for each day");
	assert.ok(Math.abs(october[otherKey(sum)] - 310 * 7 / 31) < 1e-9);
	assert.equal(east[otherKey(sum)], undefined, "a region with no target has none");
	assert.equal(blended.leaf.rows.length, 3, "a month with no week shown is not added as a row");
	assert.ok(Math.abs(blended.grandTotal.rows[0][otherKey(sum)] - (300 * 3 / 30 + 310 * 4 / 31 + 310 * 7 / 31)) < 1e-9, "the grand total adds up what the weeks were given, so it covers the same days");
	assert.equal(blended.grandTotal.rows[0][otherKey(average)], undefined, "an average's total is left as it came");
	assert.ok(blended.leaf.columns.some((column) => column.key === otherKey(sum)));
});

test("weeks from a mid-month start still read the whole month they start in", () => {
	const matches = [{ field: "region", other: "region" }, { field: "business_date@week", other: "month@month", spread: "week" }];
	const request = { source: "S", rows: ["region", "business_date@week"], columns: [], filters: [], pivotFilters: [{ column: "business_date", operator: "between", value: "2025-11-03", valueTo: "2026-10-25", group: "whole-periods", groupLogic: "and" }], measures: [] };
	const asked = otherRequest(request, { source: "T", measures: [] }, matches);
	assert.deepEqual(asked.pivotFilters, [{ column: "month", operator: "between", value: "2025-11-01", valueTo: "2026-10-25", group: "whole-periods", groupLogic: "and" }], "November's row, dated Nov 1, is kept to be shared out");
	const plain = otherRequest(request, { source: "T", measures: [] }, [{ field: "region", other: "region" }, { field: "business_date@month", other: "month@month" }]);
	assert.equal(plain.pivotFilters[0].value, "2025-11-03", "a month matched to a month is carried as it is");
});

test("Other is asked for only inside a field, where each group has its own", () => {
	const keyOf = (measure) => `${measure.function}:${measure.column}`;
	const sales = { function: "sum", column: "net_sales" };
	const rule = { measureIndex: 0, direction: "desc", limit: 10, other: true, shownDirection: "asc" };
	const pivot = { rows: ["region", "restaurant"], measures: [sales] };
	const plain = { measureIndex: 0, direction: "desc", limit: 10 };
	assert.deepEqual(requestRowRule({ ...pivot, rowRule: { ...rule, field: "restaurant" } }, [sales], keyOf), { ...plain, field: "restaurant", other: true });
	assert.deepEqual(requestRowRule({ ...pivot, rowRule: { ...rule, field: "region" } }, [sales], keyOf), { ...plain, field: "region" });
	assert.deepEqual(requestRowRule({ ...pivot, rowRule: rule }, [sales], keyOf), plain);
});

test("under a Top N the other table's totals cover every row, and its cells the rows kept", () => {
	const value = (key, rows) => ({ columns: [{ key }], rows });
	const sum = "__aggregate__sum__net_sales";
	const target = "__aggregate__sum__target";
	const matches = [{ field: "region", other: "region" }, { field: "day@month", other: "month@month" }];
	const result = {
		rows: ["region"], columns: ["day@month"],
		leaf: value(sum, [{ region: "West", "day@month": "2026-09-01", [sum]: 10 }]),
		rowTotals: value(sum, [{ region: "West", [sum]: 10 }]),
		columnTotals: value(sum, [{ "day@month": "2026-09-01", [sum]: 17 }]),
		grandTotal: value(sum, [{ [sum]: 17 }]),
	};
	const kept = {
		leaf: value(target, [{ region: "West", "month@month": "2026-09-01", [target]: 12 }, { region: "West", "month@month": "2026-10-01", [target]: 4 }, { region: "East", "month@month": "2026-09-01", [target]: 9 }]),
		rowTotals: value(target, [{ region: "West", [target]: 16 }, { region: "East", [target]: 9 }]),
		columnTotals: value(target, [{ "month@month": "2026-09-01", [target]: 12 }]),
		grandTotal: value(target, [{ [target]: 16 }]),
	};
	const all = { leaf: value(target, []), rowTotals: value(target, []), columnTotals: value(target, [{ "month@month": "2026-09-01", [target]: 21 }, { "month@month": "2026-10-01", [target]: 4 }]), grandTotal: value(target, [{ [target]: 25 }]) };
	const blended = blendResults(result, withWholeTotals(kept, all), matches, 1, { keptRowsOnly: true });
	assert.equal(blended.grandTotal.rows[0][otherKey(target)], 25);
	assert.deepEqual(blended.columnTotals.rows.map((row) => row[otherKey(target)]), [21, 4]);
	assert.deepEqual(blended.rowTotals.rows.map((row) => row.region), ["West"], "a row the Top N left out does not come back");
	assert.deepEqual(blended.leaf.rows.map((row) => [row.region, row["day@month"], row[otherKey(target)]]), [["West", "2026-09-01", 12], ["West", "2026-10-01", 4]], "a kept row keeps its months that only have a target");
});

test("the read for totals leaves out the row fields, or keeps those of whole groups", () => {
	const asked = { source: "T", rows: ["region", "restaurant"], columns: ["month@month"], measures: [], limit: 500 };
	assert.deepEqual(totalsRequest(asked), { ...asked, rows: [] });
	assert.deepEqual(totalsRequest(asked, 1), { ...asked, rows: ["region"] });
	assert.deepEqual(totalsRequest({ ...asked, columns: [] }), { ...asked, columns: [], rows: ["region"], limit: 1 }, "a pivot needs a field");
	const rule = { limit: 3, field: "restaurant" };
	assert.equal(wholeGroupsDepth({ rows: asked.rows, rowRule: rule }), 0);
	assert.equal(wholeGroupsDepth({ rows: asked.rows, rowRule: { ...rule, other: true } }), 1, "an Other row in each region needs the region's own total");
	assert.equal(keepsSomeRows({ rowRule: { direction: "desc" } }), false, "a sort keeps every row");
	const all = { leaf: "cells by region", rowTotals: "regions", columnTotals: "months", grandTotal: "all", levelTotals: [] };
	const answer = withWholeTotals({ leaf: "kept", rowTotals: "kept rows", columnTotals: "x", grandTotal: "x", levelTotals: [{ depth: 1, rows: "x" }] }, all, 1);
	assert.deepEqual(answer, { leaf: "kept", rowTotals: "kept rows", columnTotals: "months", grandTotal: "all", levelTotals: [{ depth: 1, rows: "regions", cells: "cells by region" }] });
});
