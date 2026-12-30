import test from "node:test";
import assert from "node:assert/strict";
import { formatStatisticValue, statisticsBars, statisticsColumn, statisticsDefinition, statisticsSummary, statisticsTotals } from "./column-stats-model.js";

const page = { columns: [{ key: "region", label: "Region", type: "text" }, { key: "net_sales", label: "Net sales", type: "currency" }], rows: [{}] };

test("statistics are offered for exactly one whole column on a plain data view", () => {
	const one = { mode: "columns", anchorColumn: 1, focusColumn: 1 };
	assert.equal(statisticsColumn(one, page, null).key, "net_sales");
	assert.equal(statisticsColumn({ ...one, anchorColumn: 0 }, page, null), null, "two columns");
	assert.equal(statisticsColumn({ ...one, others: [{ from: 1, to: null, first: "region", last: "region" }] }, page, null), null, "another area beside it");
	assert.equal(statisticsColumn({ ...one, mode: "cells" }, page, null), null, "a cell range");
	assert.equal(statisticsColumn(one, page, {}), null, "a pivot");
	assert.equal(statisticsColumn(one, null, null), null, "nothing loaded");
});

test("the request carries the worksheet's search, filters and calculated columns", () => {
	const definition = statisticsDefinition({
		source: "DB.S.T", search: "west", filters: [{ column: "region", operator: "equals", value: "West" }],
		calculatedColumns: [{ id: "c1", key: "__calculated__x", name: "X", expression: "=1", type: "number", width: 90 }],
	}, page.columns[0]);
	assert.deepEqual(definition, {
		source: "DB.S.T", column: "region", search: "west", filters: [{ column: "region", operator: "equals", value: "West" }],
		calculatedColumns: [{ key: "__calculated__x", name: "X", expression: "=1", type: "number" }],
	});
});

test("the summary shows counts, the blank share and an approximate distinct count", () => {
	const summary = statisticsSummary({ kind: "number", rows: 2000, blank: 1, distinct: 1500, distinctApproximate: true, minimum: 10.5, maximum: "2500" }, page.columns[1]);
	const values = Object.fromEntries(summary.map(({ label, value }) => [label, value]));
	assert.equal(values.Rows, "2,000");
	assert.equal(values.Blank, "1 (<0.1%)");
	assert.equal(values["Distinct values"], "≈ 1,500");
	assert.match(summary[2].title, /Estimated/);
	assert.equal(values.Minimum, "$10.50");
	assert.equal(values.Maximum, "$2,500.00");
});

test("values are formatted by kind, and a missing value is a dash", () => {
	assert.equal(formatStatisticValue(null, "number", page.columns[1]), "—");
	assert.equal(formatStatisticValue("2026-10-27T00:00:00Z", "date", { type: "date" }), "10/27/2026");
	assert.equal(formatStatisticValue("West", "text", page.columns[0]), "West");
});

test("numbers and dates get a histogram; text gets its most common values", () => {
	const histogram = statisticsBars({ kind: "number", histogram: [{ low: 0, high: 10, count: 5 }, { low: 10, high: 20, count: 10 }] }, { type: "number" });
	assert.equal(histogram.title, "Distribution");
	assert.deepEqual(histogram.bars.map((bar) => [bar.label, bar.width]), [["0 – 10", 0.5], ["10 – 20", 1]]);
	const day = Date.UTC(2026, 0, 1) / 1000;
	const dates = statisticsBars({ kind: "date", histogram: [{ low: day, high: day, count: 3 }] }, { type: "date" });
	assert.equal(dates.bars[0].label, "01/01/2026", "a single value is one labelled bar");
	const text = statisticsBars({ kind: "text", topValues: [{ value: "West", count: 20 }, { value: "East", count: 5 }] }, page.columns[0]);
	assert.equal(text.title, "Most common values");
	assert.deepEqual(text.bars.map((bar) => [bar.label, bar.count, bar.width]), [["West", 20, 1], ["East", 5, 0.25]]);
	assert.deepEqual(statisticsBars({ kind: "text" }, page.columns[0]).bars, []);
});

test("the request names the search columns only when some are chosen", () => {
	const base = { source: "DB.S.T", search: "west", filters: [], calculatedColumns: [] };
	assert.equal("searchColumns" in statisticsDefinition(base, page.columns[0]), false);
	assert.deepEqual(statisticsDefinition({ ...base, searchColumns: ["region"] }, page.columns[0]).searchColumns, ["region"]);
});

test("a column profile stands for the selection summary's whole-column total", () => {
	assert.deepEqual(statisticsTotals({ kind: "number", rows: 10, blank: 2, sum: "36827864511351.41", average: 29500.17, minimum: "18500", maximum: 40499.9 }),
		{ rows: 10, count: 8, numbers: 8, sum: 36827864511351.41, average: 29500.17, minimum: 18500, maximum: 40499.9 });
	assert.deepEqual(statisticsTotals({ kind: "text", rows: 10, blank: 1, minimum: "Central", maximum: "West" }),
		{ rows: 10, count: 9, numbers: 0, sum: null, average: null, minimum: null, maximum: null }, "text has a count only");
	assert.equal(statisticsTotals({ kind: "number" }), null);
});

test("the median says when it is an estimate, and is left out when there is none", () => {
	const of = (result) => statisticsSummary({ kind: "number", rows: 4, blank: 0, distinct: 4, sum: 10, average: 2.5, minimum: 1, maximum: 4, ...result }, page.columns[1]).find(({ label }) => label === "Median");
	assert.equal(of({ median: 2.5 }).value, "$2.50");
	assert.equal(of({ median: 2.5, medianApproximate: true }).value, "≈ $2.50");
	assert.match(of({ median: 2.5, medianApproximate: true }).title, /Estimated/);
	assert.equal(of({}), undefined);
});

// hr (round 32): a pay review reads the quartiles beside the median.
test("the 25th and 75th percentiles stand either side of the median, estimates marked", () => {
	const of = (result) => statisticsSummary({ kind: "number", rows: 4, blank: 0, distinct: 4, sum: 10, average: 2.5, minimum: 1, maximum: 4, median: 2.5, lowerQuartile: 1.75, upperQuartile: 3.25, ...result }, page.columns[1]);
	const labels = of({}).map(({ label }) => label);
	assert.deepEqual(labels.slice(labels.indexOf("Median") - 1, labels.indexOf("Median") + 2), ["25th percentile", "Median", "75th percentile"]);
	const upper = of({ medianApproximate: true }).find(({ label }) => label === "75th percentile");
	assert.equal(upper.value, "≈ $3.25");
	assert.match(upper.title, /Estimated by Snowflake: close to the value three quarters/);
});
