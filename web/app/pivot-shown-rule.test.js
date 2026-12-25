import test from "node:test";
import assert from "node:assert/strict";
import { blendResults, narrowedOnlyHere, requestRowRule } from "./pivot-blend-model.js";
import { aggregateKey } from "./globals.js";
import { keepShownRows, rankedHere } from "./pivot-shown-rule.js";
import { rowRuleFromControls, thresholdText } from "./pivot-draft.js";

const sales = { function: "sum", column: "net_sales" };
const target = { function: "sum", column: "target_sales", from: "DEMO.PUBLIC.SALES_TARGETS" };
const varPct = { ...sales, showAs: "percentDiffFromValue", compareTo: aggregateKey(target) };
const key = aggregateKey(sales);
const theirs = "__aggregate__sum__target_sales";
const part = (rows, keys) => ({ columns: [{ key: "region" }, ...keys.map((name) => ({ key: name, type: "currency" }))], rows });
// Three regions' sales; targets for those and for one with no sales.
const own = { rows: ["region"], columns: [], leaf: part([{ region: "East", [key]: 96 }, { region: "West", [key]: 103 }, { region: "North", [key]: 99 }], [key]), rowTotals: part([{ region: "East", [key]: 96 }, { region: "West", [key]: 103 }, { region: "North", [key]: 99 }], [key]), columnTotals: part([], [key]), grandTotal: { columns: [{ key }], rows: [{ [key]: 298 }] } };
const other = { leaf: part([{ region: "East", [theirs]: 100 }, { region: "West", [theirs]: 100 }, { region: "North", [theirs]: 100 }, { region: "South", [theirs]: 100 }], [theirs]), rowTotals: part([{ region: "East", [theirs]: 100 }, { region: "West", [theirs]: 100 }, { region: "North", [theirs]: 100 }, { region: "South", [theirs]: 100 }], [theirs]), columnTotals: part([], [theirs]), grandTotal: { columns: [{ key: theirs }], rows: [{ [theirs]: 400 }] } };
const matches = [{ field: "region", other: "region" }];

test("a value filter on a % difference from the target keeps only the rows below it", () => {
	const pivot = { rows: ["region"], columns: [], measures: [sales, target, varPct], rowRule: { measureIndex: 2, direction: "asc", limit: 0, operator: "less_than", value: -0.02 } };
	const sent = requestRowRule(pivot, [sales], aggregateKey);
	assert.equal(sent, undefined, "Snowflake would rank the sales, not the % difference");
	assert.ok(rankedHere(pivot, sent));
	const kept = keepShownRows(blendResults(own, other, matches), pivot);
	assert.deepEqual(kept.leaf.rows.map((row) => row.region), ["East"], "East is 4% under; North 1% under; West over; South has no sales to compare");
	assert.deepEqual(kept.rowTotals.rows.map((row) => row.region), ["East"]);
	const bottom = keepShownRows(blendResults(own, other, matches), { ...pivot, rowRule: { measureIndex: 2, direction: "asc", limit: 2, operator: "" } });
	assert.deepEqual(bottom.leaf.rows.map((row) => row.region).sort(), ["East", "North"], "bottom 2 by the % difference");
});

test("a rule Snowflake ranks keeps the other table to the same rows", () => {
	const pivot = { rows: ["region"], columns: [], measures: [sales, target], rowRule: { measureIndex: 0, direction: "desc", limit: 0, operator: "greater_than", value: 98 } };
	const sent = requestRowRule(pivot, [sales], aggregateKey);
	assert.deepEqual(sent, pivot.rowRule);
	assert.equal(rankedHere(pivot, sent), false);
	assert.equal(narrowedOnlyHere({ rowRule: sent, filters: [] }, matches), true, "a target for a region the rule left out does not come back as a row of its own");
	assert.equal(narrowedOnlyHere({ rowRule: { measureIndex: 0, direction: "desc" }, filters: [] }, matches), false, "a sort keeps every row");
});

test("a percentage threshold is typed in percent", () => {
	const rule = rowRuleFromControls({ measure: "2", direction: "asc", limit: "0", operator: "less_than", value: "-2" }, 3, [sales, target, varPct]);
	assert.equal(rule.value, -0.02);
	assert.equal(thresholdText(rule, varPct), "-2");
	assert.equal(rowRuleFromControls({ measure: "0", operator: "greater_than", value: "500" }, 3, [sales, target, varPct]).value, 500);
});

test("a file keeps the rows of a value filter on a % difference from the target", async () => {
	const { exportOrder, exportValueColumns } = await import("./pivot-draft.js");
	const columns = [{ key: "region", label: "Region" }, { key: "net_sales", label: "Net sales" }, { key: "target_sales", label: "Target sales" }];
	const pivot = { rows: ["region"], columns: [], measures: [sales, target, varPct], rowRule: { measureIndex: 2, direction: "asc", limit: 0, operator: "less_than", value: -0.02 } };
	const written = exportValueColumns(pivot.measures, [sales], columns, [{ function: "sum", column: "target_sales" }]);
	assert.deepEqual(exportOrder(pivot, written.positions, written.values), { order: { value: 2, direction: "asc", operator: "less_than", threshold: -0.02, field: "region" } });
	const share = { ...pivot, measures: [sales, target, { ...sales, showAs: "percentOfGrandTotal" }] };
	const plain = exportValueColumns(share.measures, [sales], columns, [{ function: "sum", column: "target_sales" }]);
	assert.deepEqual(exportOrder(share, plain.positions, plain.values), { order: { value: 2, direction: "asc" } }, "a share written as values cannot keep the rows");
});
