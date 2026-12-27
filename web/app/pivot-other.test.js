import test from "node:test";
import assert from "node:assert/strict";
import { addsUp, difference, otherProblem, otherShown, otherValues, otherLabel } from "./pivot-other.js";

test("Other is the total less the rows shown, to the cent", () => {
	assert.equal(difference("36800000000000.05", ["1000000000000.02", "2000000000000.01"]), 33800000000000.02);
	assert.equal(difference(100, [40, "25.5", null]), 34.5);
	assert.equal(difference(10, [12]), -2);
	assert.equal(difference(null, [1]), null, "no total, no Other");
});

test("only sums and counts are worked out", () => {
	assert.equal(addsUp({ function: "sum" }), true);
	assert.equal(addsUp({ function: "count" }), true);
	for (const kind of ["average", "distinct", "median", "min", "max", "ratio"]) assert.equal(addsUp({ function: kind }), false, kind);
	assert.equal(addsUp({ function: "sum", timeRule: "last" }), false, "a balance at a date");
	const sales = { function: "sum", column: "net_sales" };
	const average = { function: "average", column: "net_sales" };
	const keyOf = (measure) => `${measure.function}_${measure.column}`;
	const columns = [{ key: "east" }, { key: "west" }];
	const values = otherValues({
		measures: [sales, average], keyOf,
		grand: { sum_net_sales: 100, average_net_sales: 5 },
		columnTotals: new Map([["east", { sum_net_sales: 60 }], ["west", { sum_net_sales: 40 }]]),
		columns,
		shown: [{ sum_net_sales: 30 }, { sum_net_sales: 20 }],
		shownCells: (column) => (column.key === "east" ? [{ sum_net_sales: 25 }, { sum_net_sales: 5 }] : [{ sum_net_sales: 5 }, { sum_net_sales: 15 }]),
	});
	assert.deepEqual(values.total, { sum_net_sales: 50 });
	assert.deepEqual(values.byColumn.get("east"), { sum_net_sales: 30 });
	assert.deepEqual(values.byColumn.get("west"), { sum_net_sales: 20 });
});

test("Other is offered for a Top N or value filter of whole rows or the first field", () => {
	const top = { measureIndex: 0, limit: 10, other: true };
	assert.equal(otherShown({ rows: ["restaurant"], rowRule: top }), true);
	assert.equal(otherShown({ rows: ["restaurant"], rowRule: { ...top, other: false } }), false);
	assert.equal(otherShown({ rows: ["restaurant"], rowRule: { measureIndex: 0, other: true } }), false, "a sort hides nothing");
	assert.equal(otherShown({ rows: ["region", "restaurant"], rowRule: { ...top, field: "restaurant" } }), false, "within each region");
	assert.equal(otherShown({ rows: ["region", "restaurant"], rowRule: { ...top, field: "region" } }), true);
	assert.equal(otherShown({ rows: ["region", "restaurant"], rowRule: top }), true, "whole rows");
	assert.equal(otherProblem({ rows: ["r"], rowRule: null }), "Choose a value to sort by first");
	assert.equal(otherProblem({ rows: ["r"], rowRule: { measureIndex: 0 } }), "Choose Top/Bottom rows or a value filter first");
	const inside = { rows: ["region", "restaurant"], measures: [{ function: "sum", column: "net_sales" }], rowRule: { ...top, field: "restaurant" } };
	assert.equal(otherProblem(inside), "", "a Top N inside each region has an Other in each");
	assert.equal(otherProblem({ ...inside, rowRule: { ...inside.rowRule, other: undefined } }), "", "whether or not it is ticked yet");
	assert.match(otherProblem({ ...inside, rowRule: { ...inside.rowRule, operator: "greater_than" } }), /value filter can leave out whole groups/);
	assert.match(otherProblem({ ...inside, measures: [...inside.measures, { function: "sum", column: "target", from: "T" }] }), /another table's values/);
	assert.match(otherProblem({ ...inside, measures: [{ ...inside.measures[0], showAs: "percentOfRow" }] }), /a value shown as it is/);
	assert.equal(otherProblem({ rows: ["r"], rowRule: top }), "");
});

test("a chart gets Other as its last category", async () => {
	const { withOther, otherKey } = await import("./pivot-other.js");
	const sales = { function: "sum", column: "net_sales" };
	const key = "sum_net_sales";
	const matrix = {
		rowFields: ["restaurant"], measures: [sales], aggregateKey: () => key,
		rows: [{ key: "a", leaf: true, children: [] }, { key: "b", leaf: true, children: [] }],
		rowTotals: new Map([["a", { [key]: 30 }], ["b", { [key]: 20 }]]),
		parentTotals: new Map(), parentCells: new Map(),
		columns: [{ key: "" }], cells: new Map([["a\u001f", { [key]: 30 }], ["b\u001f", { [key]: 20 }]]),
		columnTotals: new Map([["", { [key]: 100 }]]), grandTotal: { [key]: 100 },
	};
	const pivot = { rows: ["restaurant"], rowRule: { measureIndex: 0, limit: 2, other: true } };
	const charted = withOther(matrix, pivot, false);
	assert.equal(charted.rows.at(-1).label, "Other");
	assert.equal(charted.rowTotals.get(otherKey)[key], 50);
	assert.equal(charted.cells.get(`${otherKey}\u001f`)[key], 50);
	assert.equal(charted.shownValue(sales, otherKey, ""), 50, "the chart reads Other's value");
	assert.equal(charted.shownRowTotal({ ...sales, showAs: "percentOfGrand" }, otherKey), 0.5, "or its share");
	assert.equal(withOther(matrix, pivot, true), matrix, "not when the pivot was cut short");
	assert.equal(withOther(matrix, pivot, false, 0), matrix, "not when the rule left nothing out");
	assert.equal(withOther(matrix, { ...pivot, rowRule: { ...pivot.rowRule, other: false } }, false), matrix);
});

test("Other says how many items it holds when the warehouse counted them", () => {
	assert.equal(otherLabel(8412), "Other (8,412 items)");
	assert.equal(otherLabel(1), "Other (1 item)");
	assert.equal(otherLabel(null), "Other");
	assert.equal(otherLabel(undefined), "Other");
});

// Two regions of a Top 1 restaurant in each: West has two more, East none.
const inGroups = () => {
	const sales = { function: "sum", column: "net_sales" };
	const average = { function: "average", column: "net_sales" };
	const [sum, mean] = ["__aggregate__sum__net_sales", "__aggregate__average__net_sales"];
	const row = (region, restaurant, month, value) => ({ ...(region ? { region } : {}), ...(restaurant ? { restaurant } : {}), ...(month ? { "business_date@month": month } : {}), [sum]: value, [mean]: value / 10 });
	const [jan, feb] = ["2026-01-01", "2026-02-01"];
	const result = {
		leaf: { rows: [row("West", "w1", jan, "50.10"), row("West", "w1", feb, 20), row("East", "e1", feb, 40)] },
		rowTotals: { rows: [row("West", "w1", "", "70.10"), row("East", "e1", "", 40)] },
		columnTotals: { rows: [row("", "", jan, "80.30"), row("", "", feb, 65)] },
		grandTotal: { rows: [row("", "", "", "145.30")] },
		levelTotals: [{ depth: 1, rows: { rows: [row("West", "", "", "105.30"), row("East", "", "", 40)] }, cells: { rows: [row("West", "", jan, "80.30"), row("West", "", feb, 25), row("East", "", feb, 40)] } }],
		groupOthers: [{ group: ["West"], count: 2 }, { group: ["East"], count: 0 }],
	};
	const pivot = { rows: ["region", "restaurant"], columns: ["business_date@month"], measures: [sales, average], rowRule: { measureIndex: 0, direction: "desc", limit: 1, field: "restaurant", other: true } };
	return { result, pivot, sales, average, sum, mean, jan: JSON.stringify([jan]), feb: JSON.stringify([feb]) };
};

test("each group's Other holds the rest of the group, whose subtotal is its whole total", async () => {
	const { groupOthers, withGroupOthers, flatGroupOthers } = await import("./pivot-other.js");
	const { buildPivotMatrix } = await import("./globals.js");
	const { pivotRowPlan } = await import("./pivot-rows.js");
	const { result, pivot, sum, mean, jan, feb } = inGroups();
	const matrix = buildPivotMatrix(result, pivot);
	assert.equal(matrix.parentTotals.get('["West"]')[sum], "105.30", "the region's own total, not the rows shown");
	assert.equal(matrix.parentTotals.get('["West"]')[mean], 10.53, "with its average");
	assert.equal(matrix.subtotalCovers(0), "", "so it needs no note");
	const others = groupOthers(matrix, pivot, result);
	assert.deepEqual([...others.keys()], ['["West"]'], "none for a region the rule left nothing out of");
	const other = others.get('["West"]');
	assert.equal(other.label, "Other (2 items)");
	assert.deepEqual(other.total, { [sum]: 35.2 }, "to the cent, and no average");
	assert.deepEqual([other.cells.get(jan)[sum], other.cells.get(feb)[sum]], [30.2, 5]);
	const rows = withGroupOthers(matrix.rows, others);
	const plan = pivotRowPlan(rows, { tabular: true, atBottom: true, depth: 2 });
	assert.deepEqual(plan.map((entry) => entry.labels.map((label) => label.text).join("|")), ["West|w1", "West|Other (2 items)", "West total|", "East|e1", "East total|"]);
	assert.equal(plan[1].labels[1].drill, false, "no one item to open the rows of");
	assert.deepEqual(pivotRowPlan(rows, { collapsed: new Set(['["West"]']) }).map((entry) => entry.node.label), ["West", "East", "e1"], "closed with its group");
	assert.deepEqual(pivotRowPlan(flatGroupOthers(matrix.rows, others), { tabular: true, subtotals: false, depth: 2 }).map((entry) => entry.labels.map((label) => label.text).join("|")), ["West|Other (2 items)"], "under its region's name in one list");
});

test("a pivot cut short draws no Other and says its subtotals cover every row", async () => {
	const { groupOthers } = await import("./pivot-other.js");
	const { buildPivotMatrix } = await import("./globals.js");
	const { result, pivot, sum } = inGroups();
	const cut = { ...result, leaf: { ...result.leaf, truncated: true } };
	const matrix = buildPivotMatrix(cut, pivot);
	assert.equal(groupOthers(matrix, pivot, cut), null);
	assert.equal(matrix.subtotalCovers(0), "all");
	assert.equal(matrix.parentTotals.get('["West"]')[sum], "105.30");
});

test("without the group's counts the subtotals stay those of the rows shown", async () => {
	const { groupOthers } = await import("./pivot-other.js");
	const { buildPivotMatrix } = await import("./globals.js");
	const { result: { groupOthers: _, ...result }, pivot, sum } = inGroups();
	const matrix = buildPivotMatrix(result, pivot);
	assert.equal(groupOthers(matrix, pivot, result), null);
	assert.equal(matrix.subtotalCovers(0), "shown");
	assert.equal(matrix.parentTotals.get('["West"]')[sum], 70.1);
});

test("charts draw each group's Other, as it is shown, or leave it out", async () => {
	const { withGroupOthersCharted } = await import("./pivot-other.js");
	const { buildPivotMatrix, buildChartData } = await import("./globals.js");
	const { result, pivot, sales, average, jan, feb } = inGroups();
	const charted = withGroupOthersCharted(buildPivotMatrix(result, pivot), pivot, result);
	const key = charted.rows[0].children.at(-1).key;
	assert.equal(charted.shownValue(sales, key, feb), 5);
	assert.equal(charted.shownRowTotal({ ...sales, showAs: "percentOfGrand" }, key), 35.2 / 145.3);
	assert.equal(charted.shownValue({ ...sales, showAs: "percentOfRow" }, key, jan), 30.2 / 35.2);
	assert.equal(charted.shownValue({ ...sales, showAs: "percentOfColumn" }, key, jan), 30.2 / 80.3);
	assert.equal(charted.shownValue({ ...sales, showAs: "diffFromPreviousColumn" }, key, feb), -25.2);
	assert.equal(charted.shownValue({ ...sales, showAs: "diffFromPreviousColumn" }, key, jan), null);
	assert.equal(charted.shownValue({ ...sales, showAs: "rankLargest" }, key, jan), null, "it has no rank");
	assert.equal(charted.shownValue(average, key, jan), null);
	const labels = (config) => buildChartData(charted, { type: "bar", measureIndex: 0, ...config }).categories.map((category) => category.label);
	assert.deepEqual(labels({}), ["West · w1", "West · Other (2 items)", "East · e1"]);
	assert.deepEqual(labels({ sort: "value" }), ["West · w1", "East · e1", "West · Other (2 items)"], "last when sorted");
	assert.deepEqual(labels({ leaveOutOther: true }), ["West · w1", "East · e1"]);
	const rowsOnly = { ...pivot, columns: [] };
	const totals = { ...result, leaf: result.rowTotals, columnTotals: { rows: result.grandTotal.rows }, levelTotals: [{ ...result.levelTotals[0], cells: result.levelTotals[0].rows }] };
	const lines = buildChartData(withGroupOthersCharted(buildPivotMatrix(totals, rowsOnly), rowsOnly, totals), { type: "line", measureIndex: 0 });
	assert.deepEqual(lines.categories.map((category) => category.label), ["w1", "e1"], "a line for each region has no Other along its axis");
});
