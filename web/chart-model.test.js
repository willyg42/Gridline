const test = require("node:test");
const assert = require("node:assert/strict");
const { buildChartData, normalizeChartObject } = require("./chart-model.js");
const { aggregateKey, buildPivotMatrix } = require("./pivot-model.js");

function sampleMatrix() {
	const measures = [{ function: "sum", column: "sales", format: "currency", decimals: 0 }];
	const key = aggregateKey(measures[0]);
	return buildPivotMatrix({
		leaf: { rows: [
			{ region: "Central", status: "Open", [key]: 20 },
			{ region: "Central", status: "Closed", [key]: 8 },
			{ region: "West", status: "Open", [key]: 12 },
		] },
		rowTotals: { rows: [{ region: "Central", [key]: 28 }, { region: "West", [key]: 12 }] },
		columnTotals: { rows: [{ status: "Open", [key]: 32 }, { status: "Closed", [key]: 8 }] },
		grandTotal: { rows: [{ [key]: 40 }] },
	}, { rows: ["region"], columns: ["status"], measures });
}

test("builds bounded chart series from pivot cells and preserves drill paths", () => {
	const data = buildChartData(sampleMatrix(), { type: "line", measureIndex: 0 }, { maxCategories: 1, maxSeries: 1 });
	assert.equal(data.categories.length, 1);
	assert.equal(data.series.length, 1);
	assert.deepEqual(data.series[0].values, [20]);
	assert.deepEqual(data.categories[0].path, [{ dimension: "region", value: "Central" }]);
	assert.deepEqual(data.series[0].path, [{ dimension: "status", value: "Open" }]);
	assert.equal(data.total, 40);
	assert.equal(data.truncatedCategories, true);
	assert.equal(data.truncatedSeries, true);
});

test("keeps missing chart cells null instead of converting them to zero", () => {
	const data = buildChartData(sampleMatrix(), { measureIndex: 0 });
	assert.deepEqual(data.series[1].values, [8, null]);
});

test("normalizes durable chart layout while excluding runtime state", () => {
	const chart = normalizeChartObject({
		id: "chart-1", type: "chart", name: "Sales", title: "Sales by region",
		anchor: { x: -4, y: 70 }, size: { width: 200, height: 5000 },
		config: { type: "kpi", measureIndex: 2, showLegend: false, showLabels: true },
		runtime: { result: "must not persist" },
	});
	assert.deepEqual(chart.anchor, { x: 0, y: 70 });
	assert.deepEqual(chart.size, { width: 320, height: 1000 });
	assert.equal(chart.config.type, "kpi");
	assert.equal(chart.runtime, null);
});

test("charts work for a pivot with only rows or only columns", () => {
	const key = "__aggregate__count__rows";
	const measure = { function: "count", column: "" };
	const rowsOnly = buildPivotMatrix({
		leaf: { rows: [{ region: "East", [key]: 5 }, { region: "West", [key]: 7 }] },
		rowTotals: { rows: [{ region: "East", [key]: 5 }, { region: "West", [key]: 7 }] },
		columnTotals: { rows: [{ [key]: 12 }] }, grandTotal: { rows: [{ [key]: 12 }] },
	}, { rows: ["region"], columns: [], measures: [measure] });
	const bars = buildChartData(rowsOnly, {});
	assert.deepEqual(bars.categories.map((category) => category.label), ["East", "West"]);
	assert.equal(bars.series.length, 1);
	assert.deepEqual(bars.series[0].values, [5, 7]);
	const columnsOnly = buildPivotMatrix({
		leaf: { rows: [{ status: "Strong", [key]: 7 }, { status: "Watch", [key]: 3 }] },
		rowTotals: { rows: [{ [key]: 10 }] },
		columnTotals: { rows: [{ status: "Strong", [key]: 7 }, { status: "Watch", [key]: 3 }] }, grandTotal: { rows: [{ [key]: 10 }] },
	}, { rows: [], columns: ["status"], measures: [measure] });
	const stacked = buildChartData(columnsOnly, {});
	assert.deepEqual(stacked.categories.map((category) => category.label), ["Total"]);
	assert.deepEqual(stacked.series.map((series) => [series.label, series.values[0]]), [["Strong", 7], ["Watch", 3]]);
});
