import test from "node:test";
import assert from "node:assert/strict";
import {
	axisTicks, barMarks, cartesianScale, categoryLabels, chartBodyState, chartDrillPath, chartPalette, chartTitleText, chartValueText, clampedMeasureIndex,
	defaultChartSize, dialogOptions, displaySize, legendVisible, linePoints, markTitle, movedAnchor, newChartAnchor, paletteColor, resizedSize, truncationText,
} from "./chart-view.js";

const data = (overrides = {}) => ({
	config: { type: "bar", showLegend: true, showLabels: false },
	measure: { format: "automatic", decimals: null },
	categories: [{ label: "Central", path: ["Central"] }, { label: "West", path: ["West"] }],
	series: [{ label: "On plan", path: ["On plan"], values: [10, null] }, { label: "Watch", path: ["Watch"], values: [20, 40] }],
	...overrides,
});
const size = { width: 640, height: 360 };

test("the palette repeats after twelve colours", () => {
	assert.equal(paletteColor(0), chartPalette[0]);
	assert.equal(paletteColor(12), chartPalette[0]);
	assert.equal(paletteColor(13), chartPalette[1]);
});

test("values are shown in full, or compactly for axis labels", () => {
	assert.equal(chartValueText(1234.5, {}), "1,234.50");
	assert.equal(chartValueText(1234.5, {}, true), "1.2K");
	assert.equal(chartValueText(1500000, {}, true), "1.5M");
});

test("values follow the pivot value's format and decimals", () => {
	assert.equal(chartValueText(1234.5, { format: "currency", decimals: 0 }), "$1,235");
	assert.equal(chartValueText(0.256, { format: "percent", decimals: 1 }), "25.6%");
	assert.equal(chartValueText(12.3456, { decimals: 3 }), "12.346");
});

test("automatic decimals (null) use the default precision, not zero", () => {
	assert.equal(chartValueText(12.3456, { decimals: null }), "12.35");
	assert.equal(chartValueText(12.3456, { decimals: "" }), "12.35");
	assert.equal(chartValueText(12.3456, {}), "12.35");
	assert.equal(chartValueText(1500, { decimals: null }, true), "1.5K");
	assert.equal(chartValueText(12.3456, { decimals: 0 }), "12", "an explicit zero is still zero");
	assert.equal(chartValueText(100000, { function: "count", decimals: null }), "100,000", "counts are whole numbers");
	assert.equal(chartValueText(100000, { function: "sum", decimals: null }), "100,000.00");
	assert.equal(chartValueText(7, { function: "count", decimals: 2 }), "7.00", "an explicit choice wins for counts too");
});

test("a missing or non-numeric value is a dash", () => {
	for (const value of [null, undefined, NaN, "abc", Infinity]) assert.equal(chartValueText(value, {}), "—", String(value));
	assert.equal(chartValueText(0, {}), "0.00");
});

test("a chart is titled by its own title, or by its value and rows", () => {
	assert.equal(chartTitleText({ title: "Sales" }, "Sum of Net sales", ["Region"]), "Sales");
	assert.equal(chartTitleText({ title: "" }, "Sum of Net sales", ["Region", "Status"]), "Sum of Net sales by Region and Status");
});

test("a mark drills into its row values then its column values", () => {
	assert.deepEqual(chartDrillPath(data(), 0, 1), ["Central", "Watch"]);
	assert.deepEqual(chartDrillPath(data(), 1, 0), ["West", "On plan"]);
	assert.deepEqual(chartDrillPath({ categories: [], series: [] }, 0, 0), []);
});

test("the legend shows only when asked for, for more than one series, and not on a tile", () => {
	assert.equal(legendVisible(data()), true);
	assert.equal(legendVisible(data({ config: { type: "bar", showLegend: false } })), false);
	assert.equal(legendVisible(data({ config: { type: "kpi", showLegend: true } })), false);
	assert.equal(legendVisible(data({ series: [data().series[0]] })), false);
});

test("a notice appears only when the pivot was cut down", () => {
	assert.equal(truncationText(data()), "");
	assert.equal(truncationText(data({ truncatedCategories: true })), "Showing first 2 categories");
	assert.equal(truncationText(data({ truncatedCategories: true, truncatedSeries: true })), "Showing first 2 categories and 2 series");
});

test("a card says why when there is nothing to draw", () => {
	assert.match(chartBodyState(null, null).message, /linked pivot is not available/);
	assert.match(chartBodyState({}, null).message, /measure is no longer available/);
	assert.deepEqual(chartBodyState({}, data({ config: { type: "kpi" } })), { kind: "kpi" });
	assert.match(chartBodyState({}, data({ categories: [] })).message, /No pivot values match/);
	assert.match(chartBodyState({}, data({ series: [] })).message, /No pivot values match/);
	assert.deepEqual(chartBodyState({}, data()), { kind: "plot" });
});

test("the plot is the card less its padding, with room for the legend", () => {
	const scale = cartesianScale(size, data());
	assert.equal(scale.width, 616);
	assert.equal(scale.height, 298);
	assert.equal(scale.plot.top, 32);
	assert.equal(cartesianScale(size, data({ config: { type: "bar", showLegend: false } })).plot.top, 14);
	assert.equal(scale.plotWidth, 616 - 48 - 12);
	assert.equal(scale.plotHeight, 298 - 32 - 42);
});

test("a small card still gets a usable plot", () => {
	const scale = cartesianScale({ width: 100, height: 100 }, data());
	assert.equal(scale.width, 280);
	assert.equal(scale.height, 155);
});

test("the scale always includes zero, and maps the largest value to the top", () => {
	const scale = cartesianScale(size, data());
	assert.equal(scale.minimum, 0);
	assert.equal(scale.maximum, 40);
	assert.equal(scale.yFor(40), scale.plot.top);
	assert.equal(scale.yFor(0), scale.plot.top + scale.plotHeight);
	assert.equal(scale.baseline, scale.yFor(0));
});

test("negative values extend the scale downwards", () => {
	const negative = data({ series: [{ label: "x", path: [], values: [-10, 30] }] });
	const scale = cartesianScale(size, negative);
	assert.equal(scale.minimum, -10);
	assert.equal(scale.maximum, 30);
	assert.ok(scale.baseline > scale.plot.top && scale.baseline < scale.plot.top + scale.plotHeight);
});

test("an all-empty chart does not divide by zero", () => {
	const scale = cartesianScale(size, data({ series: [{ label: "x", path: [], values: [null, null] }] }));
	assert.equal(scale.span, 1);
	assert.ok(Number.isFinite(scale.yFor(0)));
});

test("the axis has five grid lines from the maximum down to the minimum", () => {
	const scale = cartesianScale(size, data());
	const ticks = axisTicks(scale);
	assert.equal(ticks.length, 5);
	assert.deepEqual(ticks.map((tick) => tick.value), [40, 30, 20, 10, 0]);
	assert.equal(ticks[0].y, scale.plot.top);
	assert.equal(ticks[4].y, scale.plot.top + scale.plotHeight);
});

test("bars are grouped by category with one per series, skipping missing values", () => {
	const scale = cartesianScale(size, data());
	const bars = barMarks(data(), scale);
	assert.deepEqual(bars.map((bar) => [bar.categoryIndex, bar.seriesIndex]), [[0, 0], [0, 1], [1, 1]]);
	assert.ok(bars[1].x > bars[0].x, "the second series sits beside the first");
	assert.ok(bars[2].x > bars[1].x + scale.categoryWidth / 2, "the next category starts further right");
});

test("a taller value gives a taller bar, standing on the baseline", () => {
	const scale = cartesianScale(size, data());
	const [short, tall] = barMarks(data(), scale);
	assert.ok(tall.height > short.height);
	assert.ok(Math.abs(short.y + short.height - scale.baseline) < 1e-9);
});

test("negative bars hang below the baseline", () => {
	const negative = data({ series: [{ label: "x", path: [], values: [-10, 10] }] });
	const scale = cartesianScale(size, negative);
	const [down, up] = barMarks(negative, scale);
	assert.equal(down.y, scale.baseline);
	assert.ok(up.y < scale.baseline);
});

test("a zero value is still a visible sliver", () => {
	const flat = data({ series: [{ label: "x", path: [], values: [0, 5] }] });
	assert.equal(barMarks(flat, cartesianScale(size, flat))[0].height, 1);
});

test("data labels appear only when asked for and there is room", () => {
	const labelled = data({ config: { type: "bar", showLegend: true, showLabels: true } });
	assert.ok(barMarks(labelled, cartesianScale(size, labelled)).every((bar) => bar.label));
	assert.ok(barMarks(data(), cartesianScale(size, data())).every((bar) => bar.label === null));
	const crowded = data({ config: { type: "bar", showLegend: true, showLabels: true }, categories: Array.from({ length: 30 }, (_, i) => ({ label: `c${i}`, path: [] })), series: [{ label: "x", path: [], values: Array.from({ length: 30 }, () => 1) }] });
	assert.ok(barMarks(crowded, cartesianScale(size, crowded)).every((bar) => bar.label === null), "no labels once categories are too narrow");
});

test("a negative bar's label goes under it, a positive one's above", () => {
	const mixed = data({ config: { type: "bar", showLabels: true }, series: [{ label: "x", path: [], values: [-10, 10] }] });
	const scale = cartesianScale(size, mixed);
	const [down, up] = barMarks(mixed, scale);
	assert.ok(down.label.y > down.y + down.height);
	assert.ok(up.label.y < up.y);
});

test("a line joins the present values and breaks nothing for a gap", () => {
	const scale = cartesianScale(size, data());
	const [first, second] = linePoints(data(), scale);
	assert.equal(first.points.length, 1);
	assert.match(first.path, /^M /);
	assert.equal(second.points.length, 2);
	assert.match(second.path, /^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
});

test("line points sit in the middle of their category", () => {
	const scale = cartesianScale(size, data());
	const [, second] = linePoints(data(), scale);
	assert.equal(second.points[0].x, scale.plot.left + scale.categoryWidth * .5);
	assert.equal(second.points[1].x, scale.plot.left + scale.categoryWidth * 1.5);
});

test("a series with no values has no path", () => {
	const empty = data({ series: [{ label: "x", path: [], values: [null, null] }] });
	assert.equal(linePoints(empty, cartesianScale(size, empty))[0].path, "");
});

test("line labels sit above their points", () => {
	const labelled = data({ config: { type: "line", showLabels: true } });
	const [, second] = linePoints(labelled, cartesianScale(size, labelled));
	assert.equal(second.points[0].label.y, second.points[0].y - 7);
});

test("every category is labelled when there is room", () => {
	const scale = cartesianScale(size, data());
	assert.deepEqual(categoryLabels(data(), scale).map((label) => label.text), ["Central", "West"]);
});

test("crowded axes label every nth category, and long labels are shortened", () => {
	const many = data({ categories: Array.from({ length: 30 }, (_, i) => ({ label: i === 0 ? "A very long category name" : `c${i}`, path: [] })) });
	const scale = cartesianScale(size, many);
	const labels = categoryLabels(many, scale);
	assert.ok(labels.length < 30 && labels.length > 3);
	assert.equal(labels[0].text, "A very long cat…");
	assert.equal(labels[0].y, scale.height - 19);
});

test("hover text names the category, series and value", () => {
	// Known quirk, kept as it was: a measure saved with decimals null is formatted with no decimals (Number(null) is 0).
	assert.equal(markTitle(data(), 0, 1, 20), "Central · Watch: 20.00", "automatic decimals (null) use the default precision");
	assert.equal(markTitle(data({ measure: { decimals: 0 } }), 0, 1, 20), "Central · Watch: 20");
	assert.equal(markTitle(data({ measure: {} }), 0, 1, 20), "Central · Watch: 20.00");
});

test("a card is drawn at its saved size when it fits", () => {
	assert.deepEqual(displaySize({ size: { width: 500, height: 300 }, anchor: { x: 0, y: 0 } }, { width: 1200, height: 800 }), { width: 500, height: 300 });
});

test("a card is drawn smaller when the layer is short or it sits far right, but never below the minimum", () => {
	assert.deepEqual(displaySize({ size: { width: 640, height: 360 }, anchor: { x: 100, y: 50 } }, { width: 600, height: 320 }), { width: 500, height: 270 });
	assert.deepEqual(displaySize({ size: { width: 640, height: 360 }, anchor: { x: 590, y: 300 } }, { width: 600, height: 320 }), { width: 320, height: 220 });
});

test("an unmeasured layer leaves the saved size alone", () => {
	assert.deepEqual(displaySize({ size: { width: 640, height: 360 }, anchor: { x: 24, y: 24 } }, { width: 0, height: 0 }), { width: 616, height: 336 });
});

test("dragging moves a card, and keeps it inside the layer", () => {
	const layer = { width: 1000, height: 600 };
	const card = { width: 400, height: 300 };
	assert.deepEqual(movedAnchor({ x: 100, y: 100 }, { x: 40, y: -20 }, layer, card), { x: 140, y: 80 });
	assert.deepEqual(movedAnchor({ x: 100, y: 100 }, { x: -500, y: -500 }, layer, card), { x: 0, y: 0 });
	assert.deepEqual(movedAnchor({ x: 100, y: 100 }, { x: 5000, y: 5000 }, layer, card), { x: 600, y: 300 });
	assert.deepEqual(movedAnchor({ x: 0, y: 0 }, { x: 10.4, y: 10.6 }, layer, card), { x: 10, y: 11 });
});

test("a card larger than its layer sits at the corner", () => {
	assert.deepEqual(movedAnchor({ x: 5, y: 5 }, { x: 50, y: 50 }, { width: 300, height: 200 }, { width: 400, height: 300 }), { x: 0, y: 0 });
});

test("resizing follows the pointer within the minimum and maximum", () => {
	assert.deepEqual(resizedSize({ width: 640, height: 360 }, { x: 40, y: 20 }), { width: 680, height: 380 });
	assert.deepEqual(resizedSize({ width: 640, height: 360 }, { x: -9000, y: -9000 }), { width: 320, height: 220 });
	assert.deepEqual(resizedSize({ width: 640, height: 360 }, { x: 9000, y: 9000 }), { width: 1600, height: 1000 });
});

test("new charts are staggered", () => {
	assert.deepEqual(newChartAnchor(0, { width: 1000, height: 600 }, { width: 400, height: 300 }), { x: 576, y: 276 }, "bottom-right of the layer");
	assert.deepEqual(newChartAnchor(2, { width: 1000, height: 600 }, { width: 400, height: 300 }), { x: 524, y: 232 }, "each further chart steps up and left");
	assert.deepEqual(newChartAnchor(0, { width: 200, height: 100 }, { width: 400, height: 300 }), { x: 0, y: 0 }, "never off the layer");
	assert.deepEqual(newChartAnchor(0), { x: 24, y: 24 });
	assert.deepEqual(newChartAnchor(2), { x: 76, y: 68 });
	assert.deepEqual(defaultChartSize, { width: 640, height: 360 });
});

test("a number tile turns off the legend and labels options", () => {
	assert.deepEqual(dialogOptions("kpi"), { legendDisabled: true, labelsDisabled: true });
	assert.deepEqual(dialogOptions("bar"), { legendDisabled: false, labelsDisabled: false });
});

test("a saved value choice is kept inside the pivot's current values", () => {
	assert.equal(clampedMeasureIndex(1, 3), 1);
	assert.equal(clampedMeasureIndex(5, 3), 2);
	assert.equal(clampedMeasureIndex(undefined, 3), 0);
	assert.equal(clampedMeasureIndex(2, 0), 0);
});
