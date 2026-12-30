import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chartTable, suggestedChart } from "./chart-table.js";

const require = createRequire(import.meta.url);
const { buildChartData } = require("../chart-model.js");

const measures = [{ function: "sum", column: "sales" }, { function: "sum", column: "orders" }];
const aggregateKey = (measure) => `${measure.function}_${measure.column}`;
const row = (sales, orders) => ({ sum_sales: sales, sum_orders: orders });
const matrix = {
	aggregateKey,
	measures,
	rows: ["Small", "Big", "None"].map((label) => ({ key: label, label, path: [{ column: "region", value: label }], children: [] })),
	columns: [{ key: "Open", label: "Open", path: [] }, { key: "Shut", label: "Shut", path: [] }],
	cells: new Map([["Small\u001fOpen", row(10, 1)], ["Big\u001fOpen", row(60, 2)], ["Big\u001fShut", row(30, 3)]]),
	rowTotals: new Map([["Small", row(10, 1)], ["Big", row(90, 5)]]),
	grandTotal: row(100, 6),
};
const table = (config, labels = { rowLabel: "Region", valueLabel: "Sales", yLabel: "Orders" }) => chartTable(buildChartData(matrix, config), labels);

test("bars and lines read as a row per category and a column per series", () => {
	assert.deepEqual(table({ type: "bar" }), { headings: ["Region", "Open", "Shut"], rows: [["Small", "10.00", "—"], ["Big", "60.00", "30.00"], ["None", "—", "—"]] });
});

test("the other kinds of chart have tables too", () => {
	assert.deepEqual(table({ type: "pie" }).rows, [["Small", "10.00", "10.0%"], ["Big", "90.00", "90.0%"], ["None", "—", "—"]]);
	assert.deepEqual(table({ type: "scatter" }), { headings: ["Region", "Series", "Sales", "Orders"], rows: [["Small", "Open", "10.00", "1.00"], ["Big", "Open", "60.00", "2.00"], ["Big", "Shut", "30.00", "3.00"]] });
	assert.deepEqual(table({ type: "kpi" }).rows, [["Total", "100.00"]]);
});

test("largest first orders the categories by their totals before the limit cuts them", () => {
	const names = (config, limits) => buildChartData(matrix, config, limits).categories.map((category) => category.label);
	assert.deepEqual(names({ type: "bar", sort: "value" }), ["Big", "Small", "None"]);
	assert.deepEqual(names({ type: "bar", sort: "value" }, { maxCategories: 1 }), ["Big"]);
	assert.deepEqual(names({ type: "bar" }), ["Small", "Big", "None"]);
	assert.deepEqual(names({ type: "line", sort: "value" }), ["Small", "Big", "None"], "a line keeps the pivot's order");
});

test("a new chart starts as the kind its pivot suggests", () => {
	const columns = [{ key: "day", type: "date" }, { key: "region", type: "text" }];
	const pivot = (rows, extra = {}) => ({ rows, columns: [], measures: measures.slice(0, 1), ...extra });
	assert.deepEqual(suggestedChart(pivot(["day@month"]), columns), { type: "line", sort: "pivot" });
	assert.equal(suggestedChart(pivot(["day"]), columns).type, "line");
	assert.deepEqual(suggestedChart(pivot(["region"]), columns), { type: "bar", sort: "pivot" }, "as the pivot lists them (firstrun, round 36)");
	assert.deepEqual(suggestedChart(pivot(["day@weekday"]), columns), { type: "bar", sort: "pivot" }, "Monday to Sunday, not largest first");
	assert.deepEqual(suggestedChart(pivot(["day@monthofyear"]), columns), { type: "line", sort: "pivot" });
	assert.deepEqual(suggestedChart(pivot(["region"], { labelSort: "asc" }), columns), { type: "bar", sort: "pivot" }, "an order chosen in the pivot is kept");
	assert.equal(suggestedChart(pivot(["region"], { measures }), columns).type, "bar", "two values start as bars, not a scatter");
	// marketing (round 26): dates along the axis with several series are lines, not 66 grouped bars.
	assert.deepEqual(suggestedChart(pivot(["region"], { measures, columns: ["day"] }), columns), { type: "line", sort: "pivot", switched: true }, "a line per region and value over the days");
	assert.deepEqual(suggestedChart(pivot(["region", "day@month"]), columns), { type: "line", sort: "pivot" }, "Region then Month: a line per region");
	assert.equal(suggestedChart(pivot(["day@month", "region"]), columns).type, "bar", "Month then Region has no time axis of its own");
	assert.equal(suggestedChart(pivot(["region", "day@month"], { columns: ["region"] }), columns).type, "bar", "with columns across, not a line per group");
	assert.equal(suggestedChart(pivot([]), columns).type, "bar");
	// Months across the columns go along the axis: a line per region over every month.
	assert.deepEqual(suggestedChart(pivot(["region"], { columns: ["day@month"] }), columns), { type: "line", sort: "pivot", switched: true });
	assert.equal(suggestedChart(pivot(["region"], { columns: ["region"] }), columns).switched, undefined, "not for other columns");
	// firstrun (round 29): two months of six regions were six lines of two points.
	const months = pivot(["region"], { columns: ["day@month"] });
	assert.deepEqual(suggestedChart(months, columns, { rows: 6, columns: 2 }), { type: "bar", sort: "pivot" }, "a cluster of months for each region");
	assert.deepEqual(suggestedChart(months, columns, { rows: 6, columns: 3 }), { type: "bar", sort: "pivot" });
	assert.equal(suggestedChart(months, columns, { rows: 6, columns: 4 }).type, "line");
	assert.equal(suggestedChart(months, columns, { rows: 1, columns: 2 }).type, "line", "one series");
	assert.deepEqual(suggestedChart(pivot(["day@month"], { columns: ["region"] }), columns, { rows: 2, columns: 6 }), { type: "bar", sort: "pivot" });
	assert.equal(suggestedChart(pivot(["day@month"]), columns, { rows: 2, columns: 1 }).type, "line");
});
