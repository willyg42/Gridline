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
	assert.equal(otherProblem({ rows: ["r"], rowRule: null }), "Choose a value to rank by first");
	assert.equal(otherProblem({ rows: ["r"], rowRule: { measureIndex: 0 } }), "Choose Top/Bottom rows or a value filter first");
	assert.equal(otherProblem({ rows: ["region", "restaurant"], rowRule: { ...top, field: "restaurant" } }), "Other adds up whole rows or the first row field's items");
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
