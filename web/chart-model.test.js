const test = require("node:test");
const assert = require("node:assert/strict");
const { buildChartData, measureIdentity, measureKeysFor, normalizeChartObject, otherBeside, renamedColors, resolveMeasures } = require("./chart-model.js");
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

test("pie charts use each row's total, and scatter charts pair two values per cell", () => {
	const measures = [{ function: "sum", column: "sales" }, { function: "count", column: "" }];
	const [sales, count] = measures.map(aggregateKey);
	const matrix = buildPivotMatrix({
		leaf: { rows: [{ region: "Central", [sales]: 20, [count]: 4 }, { region: "West", [sales]: 12, [count]: null }] },
		rowTotals: { rows: [{ region: "Central", [sales]: 20, [count]: 4 }, { region: "West", [sales]: 12, [count]: null }] },
		columnTotals: { rows: [{ [sales]: 32, [count]: 4 }] },
		grandTotal: { rows: [{ [sales]: 32, [count]: 4 }] },
	}, { rows: ["region"], columns: [], measures });
	assert.deepEqual(buildChartData(matrix, { type: "pie", measureIndex: 0 }).totals, [20, 12]);
	const scatter = buildChartData(matrix, { type: "scatter", measureIndex: 0, yMeasureIndex: 1 });
	assert.deepEqual(scatter.points, [{ categoryIndex: 0, seriesIndex: 0, x: 20, y: 4 }], "a cell missing either value is left out");
	assert.equal(scatter.yMeasure.function, "count");
	assert.deepEqual(buildChartData(matrix, { type: "scatter", measureIndex: 0, yMeasureIndex: 0 }).points, [], "the same value twice is not a scatter");
	assert.deepEqual(buildChartData(matrix, { type: "bar", measureIndex: 0 }).points, [], "only scatter charts build points");
});

test("a bar or line chart keeps a target amount; other charts and non-numbers have none", () => {
	assert.equal(normalizeChartObject({ config: { type: "bar", target: 25000 } }).config.target, 25000);
	assert.equal(normalizeChartObject({ config: { type: "line", target: "0.3" } }).config.target, 0.3);
	assert.equal(normalizeChartObject({ config: { type: "stacked_bar", target: 0 } }).config.target, 0, "zero is a target");
	for (const target of [null, "", "lots", undefined]) assert.equal("target" in normalizeChartObject({ config: { type: "bar", target } }).config, false, String(target));
	assert.equal("target" in normalizeChartObject({ config: { type: "pie", target: 5 } }).config, false, "a pie has no value axis");
});

test("a chart finds its values again after the pivot's values are reordered, added to or removed", () => {
	const sales = { function: "sum", column: "net_sales", format: "currency" };
	const running = { function: "sum", column: "net_sales", showAs: "runningTotal" };
	const count = { function: "count", column: "" };
	assert.equal(measureIdentity({ ...sales, name: "Sales", format: "number", decimals: 0 }), measureIdentity(sales), "a name or format is not what a value is");
	assert.notEqual(measureIdentity(sales), measureIdentity(running), "the same sum shown as a running total is another value");
	const saved = { type: "bar", measureIndex: 1, yMeasureIndex: 0, alsoMeasures: [2], alsoAs: "line" };
	const keys = measureKeysFor(saved, [count, sales, running]);
	const config = normalizeChartObject({ config: { ...saved, measureKeys: keys } }).config;
	assert.deepEqual(config.measureKeys, keys, "the identities are kept with the chart");
	const moved = resolveMeasures(config, [running, count, sales]);
	assert.equal(moved.measureIndex, 2, "the value moved to the end");
	assert.deepEqual(moved.alsoMeasures, [0]);
	assert.equal(moved.alsoAs, "line");
	const gone = resolveMeasures(config, [sales, count]);
	assert.equal(gone.measureIndex, 0);
	assert.equal("alsoMeasures" in gone, false, "an extra value that went is dropped");
	const lost = resolveMeasures(config, [count]);
	assert.equal(lost.measureIndex, 0, "with its value gone the chart falls back to the first");
	assert.equal(resolveMeasures({ measureIndex: 1 }, [count, sales]).measureIndex, 1, "a chart saved without identities keeps its place");
	// The data follow too: a chart of Sum of Net sales still draws it after a Count is put first.
	const matrix = sampleMatrix();
	const sumKey = matrix.aggregateKey(matrix.measures[0]);
	const chart = { type: "bar", measureIndex: 0, measureKeys: measureKeysFor({ measureIndex: 0 }, matrix.measures) };
	const extra = { function: "count", column: "" };
	const reordered = { ...matrix, measures: [extra, ...matrix.measures] };
	assert.equal(buildChartData(reordered, chart).measure, matrix.measures[0], `the chart still draws ${sumKey}`);
});

test("new chart types are kept, and the second value defaults to the next one", () => {
	for (const type of ["stacked_bar", "pie", "donut", "scatter"]) assert.equal(normalizeChartObject({ config: { type } }).config.type, type);
	assert.equal(normalizeChartObject({ config: { type: "radar" } }).config.type, "bar");
	assert.equal(normalizeChartObject({ config: { type: "scatter" } }).config.yMeasureIndex, 1);
	assert.equal(normalizeChartObject({ config: { type: "scatter", yMeasureIndex: 3 } }).config.yMeasureIndex, 3);
});
test("a value shown as a share or a change is drawn as the pivot shows it", () => {
	const shown = (showAs) => {
		const matrix = sampleMatrix();
		matrix.measures[0] = { ...matrix.measures[0], showAs };
		return buildChartData(matrix, { type: "bar", measureIndex: 0 });
	};
	const share = shown("percentOfGrand");
	assert.deepEqual(share.series.find((item) => item.label === "Open").values, [0.5, 0.3], "Central open 20 of 40, West open 12 of 40");
	assert.equal(share.measure.format, "percent", "and its labels read as percentages");
	const change = shown("percentDiffFromPreviousColumn");
	const second = change.series[1];
	assert.equal(second.values[0], (8 - 20) / 20, "Closed against Open for Central");
	assert.deepEqual(change.series[0].values, [null, null], "the first column has nothing before it");
	assert.equal(shown("normal").series[0].values[0], 20);
	assert.equal(shown("normal").measure.format, "currency");
});

test("chart categories read grouped dates as periods", () => {
	const measures = [{ function: "count", column: "" }];
	const key = aggregateKey(measures[0]);
	const matrix = buildPivotMatrix({ leaf: { rows: [{ "business_date@month": "2025-10-01", [key]: 3 }, { "business_date@month": "2025-11-01", [key]: 4 }] } }, { rows: ["business_date@month"], columns: [], measures });
	assert.deepEqual(buildChartData(matrix, { type: "line", measureIndex: 0 }).categories.map((category) => category.label), ["Oct 2025", "Nov 2025"]);
});

test("a value shown as the difference from the previous row compares each month with the one before it", () => {
	const measures = [{ function: "sum", column: "sales", showAs: "percentDiffFromPreviousRow" }];
	const key = aggregateKey(measures[0]);
	const months = [["2026-01-01", 100], ["2026-02-01", 110], ["2026-03-01", 99]];
	const matrix = buildPivotMatrix({
		leaf: { rows: months.map(([month, value]) => ({ month, [key]: value })) },
		rowTotals: { rows: months.map(([month, value]) => ({ month, [key]: value })) },
		columnTotals: { rows: [] },
		grandTotal: { rows: [{ [key]: 309 }] },
	}, { rows: ["month"], columns: [], measures });
	const data = buildChartData(matrix, { type: "line", measureIndex: 0 });
	const [first, second, third] = data.series[0].values;
	assert.equal(first, null, "the first month has nothing before it");
	assert.ok(Math.abs(second - 0.1) < 1e-9 && Math.abs(third + 0.1) < 1e-9, `${second}, ${third}`);
	assert.deepEqual(buildChartData(matrix, { type: "pie", measureIndex: 0 }).totals.map((value) => (value === null ? null : Math.round(value * 1000) / 1000)), [null, 0.1, -0.1], "a pie reads the row totals the same way");
});

test("a pie of values shown as a share draws each row's share, not its raw total", () => {
	const measures = [{ function: "sum", column: "sales", showAs: "percentOfGrand" }];
	const key = aggregateKey(measures[0]);
	const matrix = buildPivotMatrix({
		leaf: { rows: [{ region: "Central", [key]: 30 }, { region: "West", [key]: 10 }] },
		rowTotals: { rows: [{ region: "Central", [key]: 30 }, { region: "West", [key]: 10 }] },
		columnTotals: { rows: [] },
		grandTotal: { rows: [{ [key]: 40 }] },
	}, { rows: ["region"], columns: [], measures });
	const data = buildChartData(matrix, { type: "pie", measureIndex: 0 });
	assert.deepEqual(data.totals, [0.75, 0.25]);
	const [central, west] = data.categories.map((category) => category.key);
	assert.equal(matrix.shownRowTotal({ ...measures[0], showAs: "percentOfRow" }, central), 1, "a row is all of its own total");
	assert.equal(matrix.shownRowTotal({ ...measures[0], showAs: "diffFromPreviousColumn" }, central), null);
	assert.equal(matrix.shownRowTotal({ ...measures[0], showAs: "normal" }, west), 10);
});

test("a moving average or a change from last year is charted as the pivot shows it, not as the plain sum", () => {
	const plain = { function: "sum", column: "sales" };
	const key = aggregateKey(plain);
	const months = [["2025-01-01", 100], ["2025-02-01", 200], ["2025-03-01", 300], ["2026-01-01", 150]];
	const pivot = (measures) => buildPivotMatrix({
		leaf: { rows: months.map(([month, value]) => ({ "date@month": month, [key]: value })) },
		rowTotals: { rows: months.map(([month, value]) => ({ "date@month": month, [key]: value })) },
		columnTotals: { rows: [] },
		grandTotal: { rows: [{ [key]: 750 }] },
	}, { rows: ["date@month"], columns: [], measures });
	// The same field three times: as it is, as a three-month average, and against last year.
	const matrix = pivot([plain, { ...plain, showAs: "movingAverage3" }, { ...plain, showAs: "percentDiffFromPriorYear" }]);
	assert.deepEqual(buildChartData(matrix, { type: "line", measureIndex: 0 }).series[0].values, [100, 200, 300, 150]);
	assert.deepEqual(buildChartData(matrix, { type: "line", measureIndex: 1 }).series[0].values, [null, null, 200, 50], "Jan–Mar 2025 average 200; Nov and Dec 2025 had no rows, so they count as nothing in Jan 2026's three months");
	const yearOnYear = buildChartData(matrix, { type: "line", measureIndex: 2 }).series[0].values;
	assert.deepEqual(yearOnYear.slice(0, 3), [null, null, null], "2025 has no year before it in the pivot");
	assert.equal(yearOnYear[3], 0.5, "Jan 2026 is 50% above Jan 2025");
});

test("a value left on Automatic is charted in its column's currency", () => {
	const measure = { function: "sum", column: "net_sales" };
	const key = aggregateKey(measure);
	const matrix = buildPivotMatrix({
		leaf: { rows: [{ region: "East", [key]: 3.1e12 }], columns: [{ key: "region", type: "text" }, { key, type: "currency" }] },
		rowTotals: { rows: [{ region: "East", [key]: 3.1e12 }] }, columnTotals: { rows: [] }, grandTotal: { rows: [{ [key]: 3.1e12 }] },
	}, { rows: ["region"], columns: [], measures: [measure] });
	assert.equal(buildChartData(matrix, { type: "bar", measureIndex: 0 }).measure.format, "currency");
	const chosen = buildPivotMatrix({ leaf: { rows: [], columns: [{ key, type: "currency" }] } }, { rows: ["region"], columns: [], measures: [{ ...measure, format: "number" }] });
	assert.equal(chosen.valueType(key), "currency");
});

test("money shown in Millions is charted as money", () => {
	const measure = { function: "sum", column: "net_sales", format: "millions" };
	const key = aggregateKey(measure);
	const matrix = buildPivotMatrix({
		leaf: { rows: [{ region: "East", [key]: 3.1e12 }], columns: [{ key: "region", type: "text" }, { key, type: "currency" }] },
		rowTotals: { rows: [{ region: "East", [key]: 3.1e12 }] }, columnTotals: { rows: [] }, grandTotal: { rows: [{ [key]: 3.1e12 }] },
	}, { rows: ["region"], columns: [], measures: [measure] });
	const shown = buildChartData(matrix, { type: "line", measureIndex: 0 }).measure;
	assert.deepEqual({ format: shown.format, money: shown.money }, { format: "millions", money: true });
});

test("more values can be plotted beside the first, one series each, and on bars drawn as lines", () => {
	const measures = [{ function: "sum", column: "sales", label: "Sales" }, { function: "sum", column: "target", label: "Target" }, { function: "sum", column: "cost", label: "Cost" }];
	const [sales, target] = measures.map(aggregateKey);
	const matrix = buildPivotMatrix({
		leaf: { rows: [{ region: "East", [sales]: 5, [target]: 6 }, { region: "West", [sales]: 7, [target]: 4 }] },
		rowTotals: { rows: [{ region: "East", [sales]: 5, [target]: 6 }, { region: "West", [sales]: 7, [target]: 4 }] },
		columnTotals: { rows: [{ [sales]: 12, [target]: 10 }] }, grandTotal: { rows: [{ [sales]: 12, [target]: 10 }] },
	}, { rows: ["region"], columns: [], measures });
	const combo = buildChartData(matrix, { type: "bar", measureIndex: 0, alsoMeasures: [1, 0, 9], alsoAs: "line" });
	assert.deepEqual(combo.config.alsoMeasures, [1], "the first value and unknown ones are dropped");
	assert.deepEqual(combo.series.map((series) => [series.label, series.values, Boolean(series.line)]), [["Sales", [5, 7], false], ["Target", [6, 4], true]]);
	// On a secondary axis the extra values are marked to be measured at the right.
	const twoScales = buildChartData(matrix, { type: "bar", measureIndex: 0, alsoMeasures: [1], alsoAs: "line", secondaryAxis: true });
	assert.equal(twoScales.config.secondaryAxis, true);
	assert.deepEqual(twoScales.series.map((series) => Boolean(series.secondary)), [false, true]);
	assert.equal(buildChartData(matrix, { type: "bar", measureIndex: 0, secondaryAxis: true }).config.secondaryAxis, undefined, "nothing to put on it");
	assert.equal(buildChartData(matrix, { type: "stacked_bar", measureIndex: 0, alsoMeasures: [1], secondaryAxis: true }).config.secondaryAxis, undefined, "stacked bars add up on one scale");
	// A pie keeps to one value; a line draws every value as a line.
	assert.equal(buildChartData(matrix, { type: "pie", alsoMeasures: [1] }).series.length, 1);
	assert.ok(buildChartData(matrix, { type: "line", alsoMeasures: [1], alsoAs: "line" }).series.every((series) => !series.line));
	// With column fields each column carries each value, named by both.
	const byStatus = buildChartData(sampleMatrix(), { type: "bar", alsoMeasures: [] });
	assert.equal(byStatus.series[0].label, "Open");
});

test("a line of two row fields draws a line per outer value across the inner one", () => {
	const measures = [{ function: "sum", column: "sales" }];
	const key = aggregateKey(measures[0]);
	const rows = [
		{ region: "East", week: "W1", [key]: 1 }, { region: "East", week: "W2", [key]: 2 },
		{ region: "West", week: "W1", [key]: 3 }, { region: "West", week: "W2", [key]: 4 },
	];
	const matrix = buildPivotMatrix({ leaf: { rows }, rowTotals: { rows }, columnTotals: { rows: [{ [key]: 10 }] }, grandTotal: { rows: [{ [key]: 10 }] } }, { rows: ["region", "week"], columns: [], measures });
	const line = buildChartData(matrix, { type: "line" });
	assert.deepEqual(line.categories.map((category) => category.label), ["W1", "W2"]);
	assert.deepEqual(line.series.map((series) => [series.label, series.values]), [["East", [1, 2]], ["West", [3, 4]]]);
	// A drill from a point goes to both its week and its region.
	assert.deepEqual([...line.categories[1].path, ...line.series[1].path].map((part) => part.value), ["W2", "West"]);
	// Bars keep a bar per row, labelled by both.
	assert.equal(buildChartData(matrix, { type: "bar" }).categories.length, 4);
});

test("a line of two row fields with several values draws each value for each outer value", () => {
	const measures = [{ function: "sum", column: "sales" }, { function: "sum", column: "last_year" }];
	const [sales, lastYear] = measures.map(aggregateKey);
	const rows = [
		{ region: "East", week: "W1", [sales]: 1, [lastYear]: 5 }, { region: "East", week: "W2", [sales]: 2, [lastYear]: 6 },
		{ region: "West", week: "W1", [sales]: 3, [lastYear]: 7 }, { region: "West", week: "W2", [sales]: 4, [lastYear]: 8 },
	];
	const matrix = buildPivotMatrix({ leaf: { rows }, rowTotals: { rows }, columnTotals: { rows: [{ [sales]: 10, [lastYear]: 26 }] }, grandTotal: { rows: [{ [sales]: 10, [lastYear]: 26 }] } }, { rows: ["region", "week"], columns: [], measures });
	const line = buildChartData(matrix, { type: "line", alsoMeasures: [1] }, { measureLabel: (item) => item.column });
	assert.deepEqual(line.categories.map((category) => category.label), ["W1", "W2"], "the weeks along the axis, not region and week run together");
	assert.deepEqual(line.series.map((series) => [series.label, series.values]), [["East · sales", [1, 2]], ["East · last_year", [5, 6]], ["West · sales", [3, 4]], ["West · last_year", [7, 8]]]);
	assert.equal(new Set(line.series.map((series) => series.key)).size, 4, "each line has its own key");
	const few = buildChartData(matrix, { type: "line", alsoMeasures: [1] }, { maxSeries: 3 });
	assert.equal(few.series.length, 3);
	assert.equal(few.truncatedSeries, true);
});

test("a bar or line chart keeps vertical axis bounds; a pair with no room between is dropped", () => {
	assert.deepEqual(pick(normalizeChartObject({ config: { type: "line", axisMin: "600", axisMax: 750 } }).config), { axisMin: 600, axisMax: 750 });
	assert.deepEqual(pick(normalizeChartObject({ config: { type: "bar", axisMin: 10, axisMax: null } }).config), { axisMin: 10 });
	assert.deepEqual(pick(normalizeChartObject({ config: { type: "line", axisMin: 5, axisMax: 5 } }).config), {});
	assert.deepEqual(pick(normalizeChartObject({ config: { type: "pie", axisMin: 5 } }).config), {}, "a pie has no vertical axis");
	assert.deepEqual(pick(normalizeChartObject({ config: { type: "bar", axisMin: "x", axisMax: "" } }).config), {});
	function pick(config) { return Object.fromEntries(Object.entries(config).filter(([key]) => key === "axisMin" || key === "axisMax")); }
});

test("axis titles are kept, trimmed, on charts with axes", () => {
	const { normalizeChartConfig } = require("./chart-model.js");
	const config = normalizeChartConfig({ type: "bar", xTitle: "  Month\n", yTitle: "x".repeat(80) });
	assert.equal(config.xTitle, "Month");
	assert.equal(config.yTitle.length, 60);
	assert.equal(normalizeChartConfig({ type: "waterfall", yTitle: "Change" }).yTitle, "Change");
	assert.equal(normalizeChartConfig({ type: "pie", xTitle: "Region" }).xTitle, undefined, "a pie has no axes");
	assert.equal(normalizeChartConfig({ type: "line", xTitle: "   " }).xTitle, undefined);
});

test("only a line chart can be filled as an area", () => {
	const { normalizeChartConfig } = require("./chart-model.js");
	assert.equal(normalizeChartConfig({ type: "line", area: true }).area, true);
	assert.equal(normalizeChartConfig({ type: "bar", area: true }).area, undefined);
	assert.equal(normalizeChartConfig({ type: "line" }).area, undefined);
});

test("a waterfall keeps the pivot's order and may start from a balance", () => {
	const { normalizeChartConfig } = require("./chart-model.js");
	assert.equal(normalizeChartConfig({ type: "waterfall" }).type, "waterfall");
	assert.equal(normalizeChartConfig({ type: "waterfall", waterfallStart: true }).waterfallStart, true);
	assert.equal(normalizeChartConfig({ type: "bar", waterfallStart: true }).waterfallStart, undefined, "only a waterfall has a starting balance");
	const data = buildChartData(sampleMatrix(), { type: "waterfall", sort: "value" });
	assert.equal(data.config.type, "waterfall");
	assert.equal(data.totals.length, data.categories.length, "each row's total is a step");
	const chart = normalizeChartObject({ type: "chart", config: { type: "waterfall", waterfallStart: true } });
	assert.equal(chart.config.type, "waterfall");
});

test("bars can be coloured by their target, only with a target and only for bars", () => {
	assert.equal(normalizeChartObject({ config: { type: "bar", target: 30, targetColors: true } }).config.targetColors, true);
	assert.equal(normalizeChartObject({ config: { type: "horizontal_bar", target: 30, targetColors: true } }).config.targetColors, true);
	assert.equal("targetColors" in normalizeChartObject({ config: { type: "bar", targetColors: true } }).config, false, "no target, nothing to colour by");
	assert.equal("targetColors" in normalizeChartObject({ config: { type: "line", target: 30, targetColors: true } }).config, false, "a line has no bars");
	assert.equal("targetColors" in normalizeChartObject({ config: { type: "bar", target: 30, targetColors: "yes" } }).config, false);
});

test("months past the limit keep the latest, the ones a report discusses", () => {
	const measures = [{ function: "sum", column: "sales" }];
	const key = aggregateKey(measures[0]);
	const months = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"];
	const matrix = buildPivotMatrix({
		leaf: { rows: months.flatMap((month, index) => [{ region: "West", "business_date@month": month, [key]: index + 1 }, { region: "East", "business_date@month": month, [key]: index + 10 }]) },
		rowTotals: { rows: [{ region: "West", [key]: 10 }, { region: "East", [key]: 46 }] },
		columnTotals: { rows: months.map((month, index) => ({ "business_date@month": month, [key]: 2 * index + 11 })) },
		grandTotal: { rows: [{ [key]: 56 }] },
	}, { rows: ["region"], columns: ["business_date@month"], measures });
	const data = buildChartData(matrix, { type: "bar", measureIndex: 0 }, { maxSeries: 2 });
	assert.deepEqual(data.series.map((series) => series.path[0].value), ["2026-03-01", "2026-04-01"], "the last two months");
	assert.equal(data.latestSeries, true);
	assert.deepEqual(data.series[1].values, [4, 13], "with their own values");
	// Months as rows keep the latest too, unless the chart sorts by value.
	const byMonth = buildPivotMatrix({
		leaf: { rows: months.map((month, index) => ({ "business_date@month": month, [key]: index + 1 })) },
		rowTotals: { rows: months.map((month, index) => ({ "business_date@month": month, [key]: index + 1 })) },
		columnTotals: { rows: [{ [key]: 10 }] },
		grandTotal: { rows: [{ [key]: 10 }] },
	}, { rows: ["business_date@month"], columns: [], measures });
	const rows = buildChartData(byMonth, { type: "line", measureIndex: 0 }, { maxCategories: 3 });
	assert.deepEqual(rows.categories.map((category) => category.path[0].value), ["2026-02-01", "2026-03-01", "2026-04-01"]);
	assert.equal(rows.latestCategories, true);
	// Months a pivot sorts by value are not in date order: the first are kept.
	const sortedMonths = { ...byMonth, rows: [...byMonth.rows].reverse() };
	const unordered = buildChartData(sortedMonths, { type: "line", measureIndex: 0 }, { maxCategories: 3 });
	assert.deepEqual(unordered.categories.map((category) => category.path[0].value), ["2026-04-01", "2026-03-01", "2026-02-01"], "the pivot's first three");
	assert.equal(unordered.latestCategories, undefined, "no latest end to keep");
	// Regions past the limit keep the first, as before.
	const regions = buildChartData(sampleMatrix(), { type: "bar", measureIndex: 0 }, { maxCategories: 1 });
	assert.equal(regions.categories[0].label, "Central");
	assert.equal(regions.latestCategories, undefined);
});

test("a chart sorted largest first ranks rows by the charted value as shown", () => {
	const matrix = sampleMatrix();
	const plain = buildChartData(matrix, { type: "bar", sort: "value" }).categories.map((category) => category.label);
	// Shown as a share, the order of the totals is the other way about.
	const shown = new Map(plain.map((label, index) => [label, index]));
	const reranked = { ...matrix, shownRowTotal: (_, key) => shown.get(matrix.rows.find((node) => node.key === key)?.label) };
	const labels = buildChartData(reranked, { type: "bar", sort: "value" }).categories.map((category) => category.label);
	assert.deepEqual(labels, [...plain].reverse());
});

test("a partial period's category or series is starred and carries its note", () => {
	const partialOf = (path) => (path.some((step) => step.value === "Open") ? "Open is a partial month" : "");
	const data = buildChartData(sampleMatrix(), { type: "bar", measureIndex: 0 }, { partialOf });
	const open = data.series.find((item) => item.path[0].value === "Open");
	assert.equal(open.label.endsWith("*"), true);
	assert.equal(open.partial, "Open is a partial month");
	assert.equal(data.categories.some((item) => item.partial), false, "regions are not periods");
	assert.equal(buildChartData(sampleMatrix(), { type: "bar", measureIndex: 0 }).series.some((item) => item.partial), false, "nothing is marked without the hook");
});

test("Switch rows/columns puts the pivot's columns along the axis and its rows as the series", () => {
	const plain = buildChartData(sampleMatrix(), { type: "bar", measureIndex: 0 });
	assert.deepEqual(plain.categories.map((item) => item.label), ["Central", "West"]);
	const data = buildChartData(sampleMatrix(), { type: "bar", measureIndex: 0, switched: true });
	assert.equal(data.config.switched, true);
	assert.deepEqual(data.categories.map((item) => item.label), plain.series.map((item) => item.label), "the statuses along the axis");
	assert.deepEqual(data.series.map((item) => item.label), ["Central", "West"], "a series per region");
	const open = data.categories.findIndex((item) => item.label === "Open");
	assert.equal(data.series[0].values[open], 20);
	assert.equal(data.series[1].values[open], 12);
	assert.deepEqual(data.categories[open].path, [{ dimension: "status", value: "Open" }], "clicking a bar still drills to its cell");
	assert.deepEqual(data.series[0].path, [{ dimension: "region", value: "Central" }]);
	assert.deepEqual(data.totals[open], 32, "each category's total is its column's");
	const sorted = buildChartData(sampleMatrix(), { type: "bar", measureIndex: 0, switched: true, sort: "value" });
	assert.deepEqual(sorted.categories.map((item) => item.label), ["Open", "Closed"], "largest first, by the column totals");
	const { normalizeChartConfig } = require("./chart-model.js");
	assert.equal(normalizeChartConfig({ type: "pie", switched: true }).switched, undefined, "a pie has no series to swap");
});

// marketing (round 24): a Top N chart could not leave out Other.
test("a chart can leave out the pivot's Other row", () => {
	const matrix = sampleMatrix();
	const other = { key: "__other__", level: 0, label: "Other (3 items)", path: [], children: [], leaf: true, other: true };
	const withOther = { ...matrix, rows: [...matrix.rows, other] };
	const labels = (config) => buildChartData(withOther, { type: "bar", measureIndex: 0, ...config }).categories.map((category) => category.label);
	assert.deepEqual(labels({}), ["Central", "West", "Other (3 items)"], "Other is charted by default");
	assert.deepEqual(labels({ leaveOutOther: true }), ["Central", "West"]);
	assert.equal(normalizeChartObject({ config: { leaveOutOther: true } }).config.leaveOutOther, true, "kept with the chart");
	assert.equal("leaveOutOther" in normalizeChartObject({ config: {} }).config, false);
});

test("a chart keeps its colours, right axis and trendline, and only what it can use", () => {
	const kept = (config) => normalizeChartObject({ config: { type: "line", ...config } }).config;
	const right = { alsoMeasures: [1], secondaryAxis: true, rightTitle: " Average  check ", rightMin: "10", rightMax: 20 };
	const { rightTitle, rightMin, rightMax, palette, seriesColors, trendline } = kept({ ...right, palette: "cool", seriesColors: ["", "red", "", "nope"], trendline: true });
	assert.deepEqual({ rightTitle, rightMin, rightMax, palette, seriesColors, trendline }, { rightTitle: "Average check", rightMin: 10, rightMax: 20, palette: "cool", seriesColors: ["", "red"], trendline: true });
	const plain = kept({ ...right, secondaryAxis: false, palette: "standard", seriesColors: ["", "x"], trendline: "yes" });
	for (const key of ["rightTitle", "rightMin", "rightMax", "palette", "seriesColors", "trendline"]) assert.equal(key in plain, false, key);
	assert.equal("trendline" in kept({ type: "pie", trendline: true }), false);
	assert.equal("rightMin" in kept({ ...right, rightMin: 30 }), false, "a minimum above the maximum is dropped");
});

test("the browser names the palettes and colours the chart model keeps", async () => {
	const { chartPaletteNames, chartSeriesColors } = require("./chart-model.js");
	const { paletteLabels, seriesColorLabels } = await import("./app/chart-palettes.js");
	assert.deepEqual(Object.keys(paletteLabels), ["standard", ...chartPaletteNames]);
	assert.deepEqual(Object.keys(seriesColorLabels), chartSeriesColors);
});

test("a chart's colours go with its series' names, not their places", () => {
	const { rememberColors } = require("./chart-model.js");
	const measures = [{ function: "sum", column: "sales" }];
	const key = aggregateKey(measures[0]);
	const draw = (statuses, seriesColors) => buildChartData(buildPivotMatrix({
		leaf: { rows: statuses.map((status) => ({ region: "West", status, [key]: 1 })) },
		rowTotals: { rows: [{ region: "West", [key]: 1 }] }, columnTotals: { rows: statuses.map((status) => ({ status, [key]: 1 })) }, grandTotal: { rows: [{ [key]: 1 }] },
	}, { rows: ["region"], columns: ["status"], measures }), { type: "bar", measureIndex: 0, seriesColors });
	const first = draw(["Closed", "Held", "Open"], ["", "", "red"]);
	assert.deepEqual(first.colors, [{ name: "Closed", place: 0 }, { name: "Held", place: 1 }, { name: "Open", place: 2, color: "red" }], "colours saved by place are taken over by name");
	const saved = rememberColors(["", "", "red"], first.colors);
	const kept = normalizeChartObject({ config: { type: "bar", measureIndex: 0, seriesColors: saved } }).config.seriesColors;
	assert.deepEqual(kept, [{ name: "Closed", place: 0 }, { name: "Held", place: 1 }, { name: "Open", color: "red", place: 2 }]);
	const filtered = draw(["Held", "Open"], kept);
	assert.deepEqual(filtered.colors, [{ name: "Held", place: 1 }, { name: "Open", place: 2, color: "red" }], "leaving one out does not recolour the others");
	assert.equal(rememberColors(kept, filtered.colors), kept, "nothing new, nothing to save");
	assert.deepEqual(draw(["Held", "New"], kept).colors.map((item) => item.place), [1, 0], "a new one takes the first place free");
});

test("a series' own colour is a hex value, written one way", () => {
	const colorsOf = (seriesColors) => normalizeChartObject({ config: { type: "bar", measureIndex: 0, seriesColors } }).config.seriesColors;
	assert.deepEqual(colorsOf([{ name: "A", color: "#1A73E8" }, { name: "B", color: "abc" }, { name: "C", color: "url(x)" }, { name: "", color: "red" }, { name: "A", color: "red" }, { name: "D", place: 9 }]), [{ name: "A", color: "#1a73e8" }, { name: "B", color: "#aabbcc" }]);
});

test("a renamed value keeps its colour, also after a column's name", () => {
	const saved = [{ name: "Revenue", color: "#7b2d8e", place: 0 }, { name: "West · Revenue", color: "#112233", place: 1 }, { name: "Cost", place: 2 }];
	const renames = new Map([["Revenue", "Sales"]]);
	assert.deepEqual(renamedColors(saved, renames), [{ name: "Sales", color: "#7b2d8e", place: 0 }, { name: "West · Sales", color: "#112233", place: 1 }, { name: "Cost", place: 2 }]);
	assert.equal(renamedColors(saved, new Map([["Other", "X"]])), saved, "nothing to change");
	assert.deepEqual(renamedColors([{ name: "Sales", place: 1 }, saved[0]], renames), [{ name: "Sales", color: "#7b2d8e", place: 0 }]);
});

// firstrun (round 31): the first month's change and the total's were columns of dashes.
test("a change from the previous column is left out where there is no column before it", () => {
	const sales = { function: "sum", column: "sales" };
	const change = { ...sales, showAs: "percentDiffFromPreviousColumn" };
	const key = aggregateKey(sales);
	const months = ["2026-08-01", "2026-09-01"];
	const pivot = (measures, kept = months) => buildPivotMatrix({
		leaf: { rows: kept.flatMap((month, at) => [{ region: "East", "date@month": month, [key]: 100 + (at * 10) }, { region: "West", "date@month": month, [key]: 200 - (at * 20) }]) },
		rowTotals: { rows: [{ region: "East", [key]: 210 }, { region: "West", [key]: 380 }] },
		columnTotals: { rows: kept.map((month) => ({ "date@month": month, [key]: 300 })) },
		grandTotal: { rows: [{ [key]: 590 }] },
	}, { rows: ["region"], columns: ["date@month"], measures });
	const both = pivot([sales, change]);
	assert.deepEqual([both.measuresAt(0), both.measuresAt(1), both.measuresAt(-1)], [[sales], [sales, change], [sales]]);
	const alone = pivot([change]);
	assert.deepEqual([alone.measuresAt(0), alone.measuresAt(-1)], [[change], [change]], "it stays where it is all there is");
	assert.deepEqual(pivot([sales, change], months.slice(1)).measuresAt(0), [sales, change], "and in the only column, or it would be nowhere");

	const labels = (config) => buildChartData(both, { type: "bar", measureIndex: 0, ...config }).series.map((item) => item.label);
	assert.deepEqual(labels({ measureIndex: 1 }), ["Sep 2026"], "a chart of the change has no blank first month");
	assert.deepEqual(labels({ alsoMeasures: [1] }), ["Aug 2026 · sales", "Sep 2026 · sales", "Sep 2026 · sales"]);
	assert.deepEqual(buildChartData(both, { type: "line", measureIndex: 1, switched: true }).categories.map((item) => item.label), ["Sep 2026"], "nor along its axis");
	assert.deepEqual(buildChartData(both, { type: "line", measureIndex: 0, switched: true }).categories.map((item) => item.label), ["Aug 2026", "Sep 2026"]);
	const rowsOnly = buildPivotMatrix({ leaf: { rows: [{ region: "East", [key]: 1 }] } }, { rows: ["region"], columns: [], measures: [sales, change] });
	assert.deepEqual(rowsOnly.measuresAt(-1), [sales, change], "a pivot without columns says why instead");
});

// scale (round 33): Other was 300 times the ten rows shown, which drew as flat lines.
test("Other is said to dwarf the rows kept, and a chart without it says so", () => {
	const matrix = sampleMatrix();
	const [first] = matrix.measures;
	const key = matrix.aggregateKey(first);
	const kept = matrix.rows.reduce((sum, node) => sum + Number(matrix.rowTotals.get(node.key)[key]), 0);
	const other = { key: "__other__", level: 0, label: "Other (3 items)", path: [], children: [], leaf: true, other: true };
	const beside = (value) => ({ ...matrix, rows: [...matrix.rows, other], rowTotals: new Map([...matrix.rowTotals, ["__other__", { [key]: value }]]) });
	assert.equal(otherBeside(matrix), null, "no Other");
	assert.equal(otherBeside(beside(kept)).dwarfs, false);
	const large = otherBeside(beside(kept * 99));
	assert.deepEqual([large.dwarfs, large.label, Math.round(large.share * 100)], [true, "Other (3 items)", 99]);
	const chart = (config) => buildChartData(beside(kept * 99), { type: "bar", measureIndex: 0, ...config }).otherLeftOut;
	assert.equal(chart({ leaveOutOther: true, otherNoted: true }).label, "Other (3 items)");
	assert.equal(chart({ leaveOutOther: true }), undefined, "a chart set before is as it was");
	assert.equal(chart({ otherNoted: true }), undefined, "nor one that shows it");
});

test("a hidden figure is not drawn as zero: its category and the table say it is hidden", async () => {
	const measures = [{ function: "sum", column: "sales" }];
	const key = aggregateKey(measures[0]);
	const matrix = buildPivotMatrix({
		leaf: { rows: [{ region: "Central", [key]: "hidden" }, { region: "West", [key]: 12 }] },
		rowTotals: { rows: [{ region: "Central", [key]: "hidden" }, { region: "West", [key]: 12 }] },
		columnTotals: { rows: [] },
		grandTotal: { rows: [{ [key]: "hidden" }] },
	}, { rows: ["region"], columns: [], measures });
	const data = buildChartData(matrix, {});
	assert.deepEqual([data.series[0].values, data.series[0].hidden, data.hasHidden], [[null, 12], ["hidden", ""], true]);
	assert.deepEqual(data.categories.map((category) => category.label), ["Central (hidden)", "West"]);
	const { chartTable } = await import("./app/chart-table.js");
	assert.deepEqual(chartTable(data).rows.map((row) => row[1]), ["hidden", "12.00"]);
});
