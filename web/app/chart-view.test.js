import test from "node:test";
import { contrastHint, contrastOf, seriesColor } from "./chart-palettes.js";
import assert from "node:assert/strict";
import { axisFields, builtPivotOf, filteredPeriods, isPivotOf,
	chartSummary,
	axisTickTexts, axisTicks, denseMarkers, barMarks, boundedAxis, cartesianScale, chartLabelText, categoryLabels, sharedLeadingWords, chartBodyState, chartDrillPath, chartPeriods, chartTitleText, closeBarsNote, chartValueText, donutCentreTitle, clampedMeasureIndex, categoryLimitFor, maximumChartCategories,
	defaultChartSize, dialogOptions, waterfallCategoryLabels, waterfallData, waterfallLabelText, waterfallMarks, waterfallTitle, dockCardSize, dockToggleLabel, legendItems, legendLayout, legendVisible, linePoints, markTitle, niceAxis, pieSlices, pointTitle, resizedDockHeight, keyedDockHeight, dockHeightBounds, resizedWidth,
	dataLabelsDrawn, dataLabelsNote, dataLabelWidth, legendLabelWidth, labelsSuggested, secondaryAxisSuits, wrappedLabel, scatterLayout, secondaryTicks, seriesScale, sliceTitle, stackedBarMarks, targetLine, targetOutside, beyondBounds, truncationText, horizontalBarLayout, horizontalBarsHeight, grownDockHeight, barColor, targetColoured,
	noteLines, trendLines, trendOf, trendsDrawn,
} from "./chart-view.js";

const data = (overrides = {}) => ({
	config: { type: "bar", showLegend: true, showLabels: false },
	measure: { format: "automatic", decimals: null },
	categories: [{ label: "Central", path: ["Central"] }, { label: "West", path: ["West"] }],
	series: [{ label: "On plan", path: ["On plan"], values: [10, null] }, { label: "Watch", path: ["Watch"], values: [20, 40] }],
	...overrides,
});
const size = { width: 640, height: 360 };

test("a series takes its own colour, else its palette's by place", () => {
	const cool = { palette: "cool" };
	const own = (...colors) => ({ config: cool, colors });
	assert.equal(seriesColor({ config: {} }, 0), "var(--series-1)");
	assert.equal(seriesColor({ config: {} }, 8), "var(--series-other)", "a ninth colour is never a repeat");
	assert.equal(seriesColor({ config: cool }, 2), "var(--cool-3)");
	assert.equal(seriesColor(own({ place: 4 }), 0), "var(--cool-5)", "the place that goes with its name");
	assert.equal(seriesColor(own({ place: 0, color: "red" }), 0), "var(--series-8)");
	assert.equal(seriesColor(own({ place: 0, color: "grey" }), 0), "var(--series-other)");
	assert.equal(seriesColor(own({ place: 0, color: "#1a73e8" }), 0), "#1a73e8", "a colour of its own");
	assert.equal(seriesColor({ config: { palette: "toString" }, colors: [{ place: 0, color: "url(x)" }] }, 0), "var(--series-1)", "only colours it knows");
	const items = legendItems(data({ config: { type: "bar", showLegend: true, palette: "warm" }, colors: [{ place: 0, color: "teal" }, { place: 1 }] }));
	assert.deepEqual(items.map((item) => item.color), ["var(--series-3)", "var(--warm-2)"], "the legend follows");
});

test("a second axis has its own title and bounds", () => {
	const config = { type: "line", showLegend: false, secondaryAxis: true, rightTitle: "Average check", rightMin: 10, rightMax: 20 };
	const both = data({ config, series: [{ label: "Sales", path: [], values: [100, 400] }, { label: "Check", path: [], secondary: true, values: [14, 25] }] });
	const scale = cartesianScale(size, both);
	assert.deepEqual([scale.secondary.minimum, scale.secondary.maximum], [10, 20]);
	assert.equal(scale.secondary.yFor(25), scale.plot.top, "a value past the bound stops at the edge");
	assert.equal(beyondBounds(both), 1);
	const title = scale.axisTitles.find((place) => place.text === "Average check");
	assert.ok(title.rotate === 90 && title.x > scale.width - scale.plot.right + 40, "beside the right axis's labels");
	assert.equal(beyondBounds(data({ config: { type: "line" } })), 0);
});

test("a trendline is the least-squares line through a series' values, gaps left out", () => {
	assert.deepEqual(trendOf({ values: [1, 3, null, 7] }), { first: 0, last: 3, from: 1, to: 7, slope: 2 });
	assert.equal(trendOf({ values: [null, 3] }), null);
	const drawn = data({ config: { type: "line", trendline: true }, series: [{ label: "Sales", path: [], values: [10, 30] }] });
	const scale = cartesianScale(size, drawn);
	const [line] = trendLines(drawn, scale);
	assert.ok(Math.abs(line.y1 - scale.yFor(10)) < 1e-9 && Math.abs(line.y2 - scale.yFor(30)) < 1e-9);
	assert.match(line.title, /^Sales: linear trend from 10 to 30\.$/);
	const cut = { ...drawn, config: { ...drawn.config, axisMin: 20 } };
	const [short] = trendLines(cut, cartesianScale(size, cut));
	assert.ok(Math.abs(short.x1 - (line.x1 + line.x2) / 2) < 1e-6, "it starts where it enters the axis");
	assert.deepEqual(trendLines(data(), cartesianScale(size, data())), []);
});

test("a trendline leaves partial periods out, says so, and has a legend entry", () => {
	const drawn = data({ config: { type: "line", trendline: true, showLegend: true }, categories: ["Aug", "Sep", "Oct*"].map((label, index) => ({ label, path: [label], ...(index === 2 ? { partial: "Oct is partial" } : {}) })), series: [{ label: "Sales", path: [], values: [10, 20, 1] }] });
	const [line] = trendLines(drawn, cartesianScale(size, drawn));
	assert.equal(line.title, "Sales: linear trend from 10 to 20. Partial periods are left out.");
	assert.match(truncationText(drawn), /The trendline leaves partial periods out/);
	assert.ok(trendsDrawn(drawn) && legendVisible(drawn));
	assert.deepEqual(legendItems(drawn).map((item) => [item.label, Boolean(item.trend)]), [["Sales", false], ["Linear trend", true]]);
	const one = { ...drawn, series: [{ label: "Sales", path: [], values: [null, 20, 1] }] };
	assert.equal(trendsDrawn(one), false);
	assert.match(truncationText(one), /No trendline: it needs two whole periods/);
});

test("shares that add up to a hair over 100% end the axis at 100%", () => {
	assert.equal(niceAxis([0, 1.0000000000000002]).ticks.at(-1), 1);
	assert.equal(niceAxis([0, 1.1]).ticks.at(-1) > 1, true);
});

test("a short card gives its note fewer lines, to leave the plot room", () => {
	const noted = data({ config: { type: "line", trendline: true }, truncatedCategories: true, truncatedSeries: true, totalCategories: 900, totalSeries: 90 });
	assert.ok(noteLines(noted, 60, 200) <= 2 && noteLines(noted, 60, 250) <= 2 && noteLines(noted, 60, 400) <= 3);
});

test("a colour of one's own that is weak against a background says where", () => {
	assert.ok(Math.abs(contrastOf("#000000", "#ffffff") - 21) < 1e-9);
	assert.match(contrastHint("#ffff00"), /on white, as in emails and files/);
	assert.match(contrastHint("#101010"), /in the dark theme/);
	assert.equal(contrastHint("#1a73e8"), "");
	assert.equal(contrastHint("red"), "");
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
	assert.equal(chartTitleText({}, ["Sum of Net sales", "Count of Rows"], ["Business date (day)"]), "Sum of Net sales and Count of Rows by Business date (day)", "a value it also plots is named");
	assert.equal(chartTitleText({}, ["A", "B", "C"], ["Region"]), "A, B and C by Region");
	assert.equal(chartTitleText({}, ["A", "A"], ["Region"]), "A by Region", "a label named twice once");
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
	assert.equal(truncationText(data({ truncatedCategories: true })), "Showing first 2 categories · narrow the pivot to chart the rest");
	assert.equal(truncationText(data({ truncatedCategories: true, truncatedSeries: true })), "Showing first 2 categories and 2 series · narrow the pivot to chart the rest");
	assert.equal(truncationText(data({ truncatedSeries: true, latestSeries: true })), "Showing the latest 2 periods · Switch rows/columns to draw them all along the axis", "months as series keep the latest, and say how to see every one");
	assert.equal(truncationText(data({ truncatedCategories: true, latestCategories: true })), "Showing latest 2 periods · narrow the pivot to chart the rest");
	assert.equal(truncationText(data({ truncatedCategories: true, truncatedSeries: true, latestSeries: true })), "Showing first 2 categories and the latest 2 periods as series · narrow the pivot to chart the rest");
});

test("the notice explains the asterisk on a partial period, once per period", () => {
	const base = data();
	const note = "Oct 2026 is a partial month: the data covers Oct 1 – Oct 27, 2026 only";
	const series = base.series.map((item, index) => (index === 0 ? { ...item, partial: note } : item));
	const categories = base.categories.map((item) => ({ ...item, partial: note }));
	assert.equal(truncationText(data({ series, categories })), `* ${note}`);
	assert.equal(truncationText(data({ series, truncatedCategories: true })), `* ${note} · Showing first 2 categories · narrow the pivot to chart the rest`);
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

test("a target line runs across the plot at its amount, and the axis stretches to show it", () => {
	assert.equal(targetLine(data(), cartesianScale(size, data())), null, "no target, no line");
	const withTarget = data({ config: { type: "bar", showLegend: true, showLabels: false, target: 100 } });
	const scale = cartesianScale(size, withTarget);
	assert.ok(scale.maximum >= 100, `the axis reaches the target above every bar: ${scale.maximum}`);
	const line = targetLine(withTarget, scale);
	assert.equal(line.y, scale.yFor(100));
	assert.equal(line.x1, scale.plot.left);
	assert.equal(line.x2, scale.width - scale.plot.right);
	assert.equal(line.label.text, "Target 100");
	const money = data({ config: { type: "line", showLegend: false, target: 25000 }, measure: { format: "currency", decimals: null }, series: [{ label: "Sales", path: [], values: [18000, 21000] }] });
	assert.equal(targetLine(money, cartesianScale(size, money)).label.text, "Target $25K");
});

test("horizontal bars run from zero along the bottom axis, categories top to bottom", () => {
	const layout = horizontalBarLayout(size, data({ config: { type: "horizontal_bar", showLegend: false, showLabels: true } }));
	assert.equal(layout.bars.length, 3, "a missing value has no bar");
	const [centralPlan, centralWatch, westWatch] = layout.bars;
	assert.equal(centralPlan.x, layout.zero, "a bar starts at zero");
	assert.ok(centralWatch.width > centralPlan.width && westWatch.width > centralWatch.width, "longer for larger values");
	assert.ok(westWatch.y > centralWatch.y, "the second category is below the first");
	assert.ok(centralWatch.y > centralPlan.y, "series sit one under another within a category");
	assert.deepEqual(layout.categoryLabels.map((label) => label.text), ["Central", "West"]);
	assert.ok(layout.categoryLabels.every((label) => label.x < layout.plot.left), "names are left of the plot");
	assert.equal(centralPlan.label.anchor, "start");
	assert.ok(centralPlan.label.x > centralPlan.x + centralPlan.width, "a data label sits past the end of its bar");
	assert.equal(layout.ticks[0].value, 0);
	assert.equal(layout.target, null);
	const negative = horizontalBarLayout(size, data({ config: { type: "horizontal_bar", showLegend: false, showLabels: true }, series: [{ label: "Change", path: [], values: [-20, 10] }] }));
	assert.ok(negative.bars[0].x < negative.zero && negative.bars[0].x + negative.bars[0].width === negative.zero, "a negative bar grows left from zero");
	assert.equal(negative.bars[0].label.anchor, "end");
	const targeted = horizontalBarLayout(size, data({ config: { type: "horizontal_bar", showLegend: false, target: 100 } }));
	assert.ok(targeted.target.x <= targeted.width - targeted.plot.right && targeted.target.x > Math.max(...targeted.bars.map((bar) => bar.x + bar.width)), "the target is in view, past every bar");
	assert.equal(targeted.target.label.text, "Target 100");
	const long = horizontalBarLayout(size, data({ categories: [{ label: "A restaurant with a very long name indeed", path: [] }, { label: "West", path: [] }] }));
	assert.ok(long.categoryLabels[0].text.endsWith("…") && long.plot.left <= Math.round(616 * .32), "a long name is cut and its room is capped");
});

test("a small card still gets a usable plot", () => {
	const scale = cartesianScale({ width: 100, height: 100 }, data());
	assert.equal(scale.width, 280);
	assert.equal(scale.height, 155);
});

// first-time (round 25): a short card shrank its chart to fit under a legend
// drawn at full size, so the plot ran up under the legend and labels ran
// together. The legend's room is kept at the size it is drawn.
test("a short card keeps room for its legend at the size the legend is drawn", () => {
	const short = { width: 640, height: 190 };
	const shrunk = cartesianScale(short, data());
	assert.equal(shrunk.height, 155);
	assert.ok(Math.abs(shrunk.plot.top * (128 / 155) - 32) < .01, `the legend's 32px are kept at the size it is drawn: ${shrunk.plot.top}`);
	assert.equal(cartesianScale({ width: 640, height: 360 }, data()).plot.top, 32, "a card tall enough is not shrunk");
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

test("the axis has round grid lines from the maximum down to the minimum", () => {
	const scale = cartesianScale(size, data());
	const ticks = axisTicks(scale);
	assert.equal(ticks.length, 5);
	assert.deepEqual(ticks.map((tick) => tick.value), [40, 30, 20, 10, 0]);
	assert.equal(ticks[0].y, scale.plot.top);
	assert.equal(ticks[4].y, scale.plot.top + scale.plotHeight);
	// Odd totals still get round ticks: 0, 200, 400, 600 rather than quarters of 522.4.
	const odd = cartesianScale(size, data({ series: [{ label: "x", path: [], values: [522.4, 130.6] }] }));
	assert.deepEqual(axisTicks(odd).map((tick) => tick.value), [600, 400, 200, 0]);
});

test("a line whose values sit far from zero is not pinned at zero; bars are", () => {
	const weekly = { label: "x", path: [], values: [910, 935, 960] };
	const line = cartesianScale(size, data({ config: { type: "line", showLegend: false }, series: [weekly] }));
	assert.ok(line.minimum >= 900 && line.maximum <= 1000, `${line.minimum}..${line.maximum}`);
	assert.equal(cartesianScale(size, data({ series: [weekly] })).minimum, 0);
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
	const crowded = data({ config: { type: "bar", showLegend: true, showLabels: true }, categories: Array.from({ length: 90 }, (_, i) => ({ label: `c${i}`, path: [] })), series: [{ label: "x", path: [], values: Array.from({ length: 90 }, () => 1e12) }] });
	assert.ok(barMarks(crowded, cartesianScale(size, crowded)).every((bar) => bar.label === null), "no labels once categories are too narrow");
});

test("a negative bar's label goes under it, a positive one's above", () => {
	const mixed = data({ config: { type: "bar", showLabels: true }, series: [{ label: "x", path: [], values: [-10, 10] }] });
	const scale = cartesianScale(size, mixed);
	const [down, up] = barMarks(mixed, scale);
	assert.ok(down.label.y > down.y + down.height);
	assert.ok(up.label.y < up.y);
});

const lineData = (overrides = {}) => data({ config: { type: "line", showLegend: true, showLabels: false }, ...overrides });

test("a line joins the present values and breaks nothing for a gap", () => {
	const scale = cartesianScale(size, lineData());
	const [first, second] = linePoints(lineData(), scale);
	assert.equal(first.points.length, 1);
	assert.match(first.path, /^M /);
	assert.equal(second.points.length, 2);
	assert.match(second.path, /^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
});

test("line points sit in the middle of their category", () => {
	const scale = cartesianScale(size, lineData());
	const [, second] = linePoints(lineData(), scale);
	assert.equal(second.points[0].x, scale.plot.left + scale.categoryWidth * .5);
	assert.equal(second.points[1].x, scale.plot.left + scale.categoryWidth * 1.5);
});

test("an area fills each line down to the zero line, and its axis starts at zero", () => {
	const area = lineData({ config: { type: "line", area: true, showLegend: true, showLabels: false } });
	const scale = cartesianScale(size, area);
	const [first, second] = linePoints(area, scale);
	assert.equal(first.area, undefined, "one point has nothing to fill");
	const [a, b] = second.points;
	assert.equal(second.area, `M ${a.x} ${scale.baseline} L ${a.x} ${a.y} L ${b.x} ${b.y} L ${b.x} ${scale.baseline} Z`);
	assert.equal(scale.minimum, 0, "the axis reaches zero");
	assert.equal(linePoints(lineData(), cartesianScale(size, lineData()))[1].area, undefined, "a plain line has no fill");
});

test("axis titles take room beside their axes and sit centred on them", () => {
	const plain = lineData();
	const titled = lineData({ config: { type: "line", showLegend: true, showLabels: false, xTitle: "Month", yTitle: "Sales" } });
	const [before, after] = [cartesianScale(size, plain), cartesianScale(size, titled)];
	assert.deepEqual(before.axisTitles, []);
	assert.equal(after.plot.left, before.plot.left + 16);
	assert.equal(after.plot.bottom, before.plot.bottom + 16);
	const [x, y] = after.axisTitles;
	assert.deepEqual({ text: x.text, rotate: x.rotate, y: x.y }, { text: "Month", rotate: 0, y: after.height - 6 });
	assert.equal(x.x, after.plot.left + after.plotWidth / 2);
	assert.deepEqual({ text: y.text, rotate: y.rotate, y: y.y }, { text: "Sales", rotate: -90, y: after.plot.top + after.plotHeight / 2 });
});

test("a series with no values has no path", () => {
	const empty = lineData({ series: [{ label: "x", path: [], values: [null, null] }] });
	assert.equal(linePoints(empty, cartesianScale(size, empty))[0].path, "");
});

test("a combo chart draws its line series over the bars, which close up to make room", () => {
	const combo = data({ series: [{ label: "Sales", path: [], values: [10, 20] }, { label: "Average", path: [], values: [12, 18], line: true }] });
	const scale = cartesianScale(size, combo);
	const bars = barMarks(combo, scale);
	assert.deepEqual(bars.map((bar) => bar.seriesIndex), [0, 0], "only the bar series has bars");
	assert.equal(bars[0].width, Math.min(scale.categoryWidth * .76, 60) - 1, "one bar fills the group");
	const lines = linePoints(combo, scale);
	assert.deepEqual(lines.map((line) => line.seriesIndex), [1], "the line keeps its own colour");
	assert.equal(lines[0].points.length, 2);
	assert.equal(legendItems(combo)[1].line, true, "the legend marks it as a line");
});

test("a value on the secondary axis is measured on its own scale at the right", () => {
	const twoScales = data({
		series: [{ label: "Net sales", path: [], values: [1000000, 2000000] }, { label: "Attainment", path: [], values: [1.18, 1.34], line: true, secondary: true, measure: { format: "percent", decimals: 0 } }],
	});
	const scale = cartesianScale(size, twoScales);
	assert.ok(scale.secondary, "a second scale");
	assert.equal(scale.plot.right, 52, "room for its labels");
	assert.ok(scale.maximum >= 2000000 && scale.maximum < 3000000, "the left axis fits the dollars only");
	assert.ok(scale.secondary.minimum > 0 && scale.secondary.maximum <= 1.5, `the right axis fits the percentages: ${scale.secondary.minimum}–${scale.secondary.maximum}`);
	const [line] = linePoints(twoScales, scale);
	assert.ok(line.points.every((point) => point.y > scale.plot.top && point.y < scale.plot.top + scale.plotHeight), "the line uses the plot's height");
	assert.ok(Math.abs(line.points[0].y - line.points[1].y) > scale.plotHeight / 3, "the change in attainment is visible");
	const ticks = secondaryTicks(scale);
	assert.ok(ticks.length >= 3 && ticks.every((tick) => tick.x === scale.width - scale.plot.right + 6));
	assert.equal(seriesScale(scale, twoScales.series[0]), scale);
	assert.equal(legendItems(twoScales)[1].label, "Attainment (right axis)");
	assert.equal(cartesianScale(size, data()).secondary, null, "one scale otherwise");
	assert.deepEqual(secondaryTicks(cartesianScale(size, data())), []);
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

test("words every category starts with are left off the axis, so the dates show", () => {
	const weeks = data({ categories: ["Week of Oct 19, 2026", "Week of Oct 26, 2026"].map((label) => ({ label, path: [] })) });
	assert.deepEqual(categoryLabels(weeks, cartesianScale(size, weeks)).map((label) => label.text), ["Oct 19, 2026", "Oct 26, 2026"]);
	assert.equal(sharedLeadingWords(["Week of Oct 19", "Week of Nov 2"]), "Week of ");
	assert.equal(sharedLeadingWords(["North East", "North West"]), "", "a shared word that is part of the name stays");
	assert.equal(sharedLeadingWords(["Central", "Coastal"]), "", "a shared letter is not a word");
	assert.equal(sharedLeadingWords(["Week of", "Week of Oct 2"]), "", "nothing would be left of one label");
	assert.equal(sharedLeadingWords(["Only one"]), "");
});

test("hover text names the category, series and value", () => {
	// Known quirk, kept as it was: a measure saved with decimals null is formatted with no decimals (Number(null) is 0).
	assert.equal(markTitle(data(), 0, 1, 20), "Central · Watch: 20.00", "automatic decimals (null) use the default precision");
	assert.equal(markTitle(data({ measure: { decimals: 0 } }), 0, 1, 20), "Central · Watch: 20");
	assert.equal(markTitle(data({ measure: {} }), 0, 1, 20), "Central · Watch: 20.00");
});

test("a card is drawn at its saved width, as tall as the dock allows", () => {
	assert.deepEqual(dockCardSize({ size: { width: 500, height: 300 } }, { width: 1200, height: 300 }), { width: 500, height: 290 });
});

test("a chart alone in the dock that was never sized takes its width", () => {
	const area = { width: 1340, height: 300, alone: true };
	assert.equal(dockCardSize({ size: { ...defaultChartSize } }, area).width, 1320);
	assert.equal(dockCardSize({ size: { width: 500, height: 300 } }, area).width, 500, "a width set by hand is kept");
	assert.equal(dockCardSize({ size: { ...defaultChartSize } }, { ...area, alone: false }).width, defaultChartSize.width);
});

test("a card is never wider than the dock or narrower than the minimum", () => {
	assert.deepEqual(dockCardSize({ size: { width: 900, height: 300 } }, { width: 600, height: 300 }), { width: 580, height: 290 });
	assert.deepEqual(dockCardSize({ size: { width: 400, height: 300 } }, { width: 200, height: 300 }), { width: 320, height: 290 }, "the minimum wins in a very narrow dock");
});

test("a short dock still gives a usable card, and an unmeasured dock leaves the saved width alone", () => {
	assert.deepEqual(dockCardSize({ size: { width: 480, height: 300 } }, { width: 1000, height: 120 }), { width: 480, height: 160 });
	assert.deepEqual(dockCardSize({ size: { width: 480, height: 300 } }, { width: 0, height: 0 }), { width: 480, height: 210 });
});

test("resizing the width follows the pointer within the minimum and maximum", () => {
	assert.equal(resizedWidth(480, 40), 520);
	assert.equal(resizedWidth(480, -9000), 320);
	assert.equal(resizedWidth(480, 9000), 1600);
	assert.equal(resizedWidth(480, 10.6), 491);
});

test("new charts start at a width that fits several in a row", () => {
	assert.deepEqual(defaultChartSize, { width: 560, height: 300 });
});

test("a number tile turns off the legend and labels options", () => {
	assert.deepEqual(dialogOptions("kpi"), { legendDisabled: true, labelsDisabled: true, secondValue: false, sortDisabled: true });
	assert.deepEqual(dialogOptions("bar"), { legendDisabled: false, labelsDisabled: false, secondValue: false, sortDisabled: false });
	assert.deepEqual(dialogOptions("scatter"), { legendDisabled: false, labelsDisabled: true, secondValue: true, sortDisabled: true }, "a scatter chart asks for a second value");
});

test("a saved value choice is kept inside the pivot's current values", () => {
	assert.equal(clampedMeasureIndex(1, 3), 1);
	assert.equal(clampedMeasureIndex(5, 3), 2);
	assert.equal(clampedMeasureIndex(undefined, 3), 0);
	assert.equal(clampedMeasureIndex(2, 0), 0);
});

test("the dock's button names the charts and which way it will go", () => {
	assert.equal(dockToggleLabel(2, false), "▾ Charts (2)");
	assert.equal(dockToggleLabel(1, true), "▸ Charts (1)");
});

test("stacked bars stack positives up and negatives down, and the scale fits the stacks", () => {
	const stacked = data({ config: { type: "stacked_bar", showLegend: false, showLabels: true }, series: [{ label: "A", values: [10, -5] }, { label: "B", values: [20, 15] }] });
	const scale = cartesianScale(size, stacked);
	assert.equal(scale.maximum, 30, "the tallest stack is 10 + 20");
	assert.equal(scale.minimum, -10, "the lowest stack, -5, rounded out to the next tick");
	const marks = stackedBarMarks(stacked, scale);
	assert.equal(marks.length, 4);
	const [first, second] = marks.filter((mark) => mark.categoryIndex === 0);
	assert.equal(first.x, second.x, "segments of one category share a bar");
	assert.ok(Math.abs(first.y - (second.y + second.height)) < 1e-9, "the second segment sits on the first");
	const negative = marks.find((mark) => mark.value === -5);
	assert.ok(Math.abs(negative.y - scale.baseline) < 1e-9, "a negative segment hangs from zero");
	assert.ok(first.label, "tall segments are labelled");
});

test("pie and donut slices split the circle by each category's total", () => {
	const pie = data({ config: { type: "pie", showLegend: true, showLabels: true }, totals: [30, 10, null, -4] , categories: [{ label: "Central" }, { label: "West" }, { label: "East" }, { label: "South" }] });
	const layout = pieSlices(pie, size);
	assert.equal(layout.slices.length, 2);
	assert.equal(layout.skipped, 2, "missing and negative totals cannot be slices");
	assert.deepEqual(layout.slices.map((slice) => slice.share), [0.75, 0.25]);
	assert.equal(layout.inner, 0);
	assert.equal(layout.slices[0].label.text, "75%");
	assert.match(sliceTitle(pie, layout.slices[1]), /^West: 10\.00 \(25%\)$/);
	const whole = pieSlices({ ...pie, totals: [5] }, size);
	assert.equal((whole.slices[0].path.match(/A /g) || []).length, 2, "a single slice is drawn as a full circle");
	const donut = pieSlices({ ...pie, config: { ...pie.config, type: "donut" } }, size);
	assert.ok(donut.inner > 0 && donut.inner < donut.radius, "a donut has a hole");
	assert.equal(truncationText(pie), "2 categories without a positive value left out");
	assert.deepEqual(legendItems(pie).map((item) => item.label), ["Central", "West", "East", "South"], "the legend names the slices");
	assert.equal(legendVisible({ ...pie, series: [{ values: [] }] }), true, "a pie shows its legend even with one series");
});

test("pies and scatters explain when there is nothing to draw", () => {
	const matrix = {};
	assert.equal(chartBodyState(matrix, data({ config: { type: "pie" }, totals: [0, -1] })).message, "A pie chart needs positive values to show.");
	assert.equal(chartBodyState(matrix, data({ config: { type: "donut" }, totals: [3] })).kind, "pie");
	const scatter = (overrides) => data({ config: { type: "scatter", measureIndex: 0, yMeasureIndex: 1 }, yMeasure: { format: "automatic" }, points: [{ categoryIndex: 0, seriesIndex: 0, x: 1, y: 2 }], ...overrides });
	assert.equal(chartBodyState(matrix, scatter()).kind, "scatter");
	assert.match(chartBodyState(matrix, scatter({ yMeasure: null })).message, /needs two different values/);
	assert.match(chartBodyState(matrix, scatter({ config: { type: "scatter", measureIndex: 0, yMeasureIndex: 0 } })).message, /needs two different values/);
	assert.equal(chartBodyState(matrix, scatter({ points: [] })).message, "No pivot cells have both values.");
});

test("scatter points are placed by both values, with ticks on both axes", () => {
	const scatter = data({
		config: { type: "scatter", showLegend: false }, yMeasure: { format: "automatic" },
		points: [{ categoryIndex: 0, seriesIndex: 0, x: 10, y: 100 }, { categoryIndex: 1, seriesIndex: 1, x: 20, y: 300 }],
	});
	const layout = scatterLayout(scatter, size);
	const [low, high] = layout.points;
	assert.equal(low.cx, layout.plot.left + layout.plotWidth / 2, "x runs from zero, so 10 of 20 is in the middle");
	assert.equal(high.cx, layout.plot.left + layout.plotWidth, "the largest x is at the right edge");
	assert.ok(low.cy > high.cy, "a larger y is higher up");
	assert.deepEqual(layout.xTicks.map((tick) => tick.value), [0, 5, 10, 15, 20]);
	assert.deepEqual(layout.yTicks.map((tick) => tick.text), ["0", "100", "200", "300"]);
	assert.equal(layout.yTicks[0].y, layout.plot.top + layout.plotHeight, "zero is at the bottom");
	const single = scatterLayout({ ...scatter, points: [{ categoryIndex: 0, seriesIndex: 0, x: 5, y: 5 }] }, size);
	assert.ok(Number.isFinite(single.points[0].cx) && Number.isFinite(single.points[0].cy), "one point still has a range");
	assert.equal(pointTitle(scatter, scatter.points[1], "Sales", "Orders"), "West · Watch: Sales 20.00, Orders 300.00");
});

test("axes skip zero for clustered values and keep tick labels distinct", () => {
	const clustered = niceAxis([16666, 16667]);
	assert.ok(clustered.low > 16000 && clustered.high >= 16667, `clustered values get a tight axis: ${JSON.stringify(clustered)}`);
	assert.ok(clustered.ticks.length >= 3 && clustered.ticks.length <= 7);
	const texts = axisTickTexts(clustered.ticks, { function: "count" });
	assert.equal(new Set(texts).size, texts.length, `labels differ: ${texts}`);
	assert.deepEqual(axisTickTexts([0, 5000, 10000], { function: "count" }), ["0", "5K", "10K"], "compact labels when they already differ");
	assert.deepEqual(axisTickTexts([491600000, 491650000, 491700000], { function: "sum" }), ["491.60M", "491.65M", "491.70M"], "compact labels gain decimals before going long, the same on each");
	assert.deepEqual(axisTickTexts([0, 14.58, 14.6, 14.62], { format: "currency" }), ["$0", "$14.58", "$14.60", "$14.62"]);
	assert.deepEqual(axisTickTexts([500000, 1000000, 1500000], { format: "currency" }), ["$500K", "$1.0M", "$1.5M"]);
	assert.deepEqual(niceAxis([-30, -10]).ticks.at(-1), 0, "negative values run up to zero");
	assert.deepEqual(niceAxis([5, 5]).ticks.length > 1, true, "a single value still has an axis");
});

test("dragging the dock's top edge up grows it, within a minimum and most of the window", () => {
	assert.equal(resizedDockHeight(300, 50, 1000), 350);
	assert.equal(resizedDockHeight(300, -400, 1000), 200, "never smaller than a card at its smallest");
	assert.equal(resizedDockHeight(300, 900, 1000), 700, "never more than 70% of the space");
	assert.equal(resizedDockHeight(300, 900, 100), 200, "a tiny window still gets the minimum");
	// The handle is a window splitter from the keyboard too.
	assert.equal(keyedDockHeight("ArrowUp", 300, 1000), 324);
	assert.equal(keyedDockHeight("ArrowDown", 300, 1000), 276);
	assert.equal(keyedDockHeight("Home", 300, 1000), 200, "Home: its smallest");
	assert.equal(keyedDockHeight("End", 300, 1000), 700, "End: its largest");
	assert.deepEqual(dockHeightBounds(1000), { min: 200, max: 700 });
});

test("a named number format shows in chart values, without the alignment padding", () => {
	assert.equal(chartValueText(-1234567, { format: "accounting" }), "(1,234,567)");
	assert.equal(chartValueText(1234567, { format: "thousands" }), "1,235K");
	assert.equal(chartValueText(1234567, { format: "millions", decimals: 2 }), "1.23M");
	assert.equal(chartValueText(1234567, { format: "millions" }, true), "1.2M");
});

test("a line, area or column chart shows a year of weeks; rows and slices stay readable at thirty", () => {
	for (const type of ["line", "area", "bar", "stacked_bar"]) assert.ok(categoryLimitFor(type) >= 53, type);
	for (const type of ["horizontal_bar", "pie", "donut", undefined]) assert.equal(categoryLimitFor(type), maximumChartCategories, String(type));
	for (const type of ["line", "area"]) assert.ok(categoryLimitFor(type) >= 366, `${type} draws a year of days`);
	assert.equal(categoryLimitFor("bar"), 100, "bars stop at 100");
	const weeks = data({ categories: Array.from({ length: 53 }, (_, index) => ({ label: `Week ${index + 1}`, path: [] })), series: [{ label: "Net sales", path: [], values: Array.from({ length: 53 }, (_, index) => 700 + index) }] });
	const scale = cartesianScale(size, weeks);
	const marks = barMarks(weeks, scale);
	assert.equal(marks.length, 53, "every week has a bar");
	assert.ok(marks.every((mark) => mark.width >= 1 && mark.x + mark.width <= scale.plot.left + scale.plotWidth + 1), "inside the plot");
	assert.ok(categoryLabels(weeks, scale).length < 53, "labels thin out so they do not overlap");
});

test("a legend that wraps pushes the plot down a line per row", () => {
	const many = data({ series: Array.from({ length: 8 }, (_, index) => ({ label: `Oct 2025 · Sum of Transactions ${index}`, path: [], values: [1, 2] })) });
	const scale = cartesianScale(size, many);
	assert.equal(scale.plot.top, 14 + 18 * 2, "eight long names take two rows at most, however many there are");
	assert.equal(cartesianScale(size, data()).plot.top, 32, "one row as before");
});

test("a legend that does not fit in two lines counts the rest in a last entry", () => {
	const many = data({ series: Array.from({ length: 8 }, (_, index) => ({ label: `Oct 2025 · Sum of Transactions ${index}`, path: [], values: [1, 2] })) });
	const { shown, hidden, rows } = legendLayout(many, 480);
	assert.equal(rows, 2);
	// 11px labels this long fit one to a line on a 480px card.
	assert.ok(shown.length >= 2 && hidden.length >= 1 && shown.length + hidden.length === 8, `${shown.length} shown, ${hidden.length} counted`);
	assert.deepEqual(hidden.map((item) => item.label), many.series.slice(shown.length).map((item) => item.label), "the rest in order");
	const few = legendLayout(data(), 480);
	assert.equal(few.hidden.length, 0, "a short legend shows every entry");
	assert.equal(legendLayout(many, 2400).hidden.length, 0, "a wide card has room for all of them");
});

test("a pie sits below its legend", () => {
	const pie = data({ config: { type: "pie", showLegend: true }, categories: Array.from({ length: 12 }, (_, index) => ({ label: `Restaurant number ${index}`, path: [] })), totals: Array.from({ length: 12 }, () => 5), series: [{ label: "Sum", path: [], values: Array.from({ length: 12 }, () => 5) }] });
	const layout = pieSlices(pie, size);
	assert.ok(layout.cy - layout.radius >= 6 + 18 * 2 - 1, `the pie's top (${layout.cy - layout.radius}) is below two legend rows`);
});

test("data labels read as the pivot's cells do, with the same decimals across a series", () => {
	const percent = { format: "percent", decimals: null, function: "sum" };
	assert.deepEqual([1.18, 1.341].map((value) => chartLabelText(value, percent, [1.18, 1.341])), ["118.0%", "134.1%"], "not 118% beside 134.1%");
	assert.equal(chartLabelText(1.18, { ...percent, decimals: 0 }, [1.18]), "118%", "a value's own decimals win");
	const money = { format: "currency", decimals: null, function: "sum" };
	assert.deepEqual([1_234_567, 950_000].map((value) => chartLabelText(value, money, [1_234_567, 950_000])), ["$1.2M", "$950.0K"], "large values stay compact, all with one decimal");
	assert.deepEqual([9850.5, 120].map((value) => chartLabelText(value, money, [9850.5, 120])), ["$9,850.50", "$120.00"], "short values in full, as cells");
	assert.deepEqual([1234, 98].map((value) => chartLabelText(value, { format: "automatic", function: "count" }, [1234, 98])), ["1,234", "98"]);
	assert.equal(chartLabelText(null, money, [1]), "—");
});

test("a vertical axis set by hand starts and ends where it is told, with round steps", () => {
	const line = (config) => cartesianScale(size, data({ config: { type: "line", showLegend: false, ...config }, series: [{ label: "TY", path: [], values: [690, 712] }, { label: "LY", path: [], values: [520, 705] }] }));
	assert.equal(line({}).minimum, 0, "a low line value pulls an automatic axis down to zero");
	const set = line({ axisMin: 600, axisMax: 750 });
	assert.deepEqual([set.minimum, set.maximum], [600, 750]);
	assert.deepEqual(set.ticks, [600, 650, 700, 750]);
	assert.equal(set.yFor(520), set.yFor(600), "a value below the minimum stops at the bottom of the plot");
	assert.equal(set.yFor(900), set.plot.top, "and one above the maximum at the top");
	assert.equal(line({ axisMin: 500 }).maximum, line({}).maximum, "one bound set, the other stays automatic");
	assert.deepEqual(boundedAxis({ low: 0, high: 800, ticks: [0, 200, 400, 600, 800] }, undefined, undefined).ticks, [0, 200, 400, 600, 800]);
	assert.deepEqual(boundedAxis({ low: 0, high: 800, ticks: [] }, 900, undefined).low < boundedAxis({ low: 0, high: 800, ticks: [] }, 900, undefined).high, true, "a minimum above the automatic maximum still leaves room");
	const bars = cartesianScale(size, data({ config: { type: "bar", showLegend: false, axisMin: 15 } }));
	const marks = barMarks(data({ config: { type: "bar", showLegend: false, axisMin: 15 } }), bars);
	assert.ok(marks.every((mark) => mark.y + mark.height <= bars.plot.top + bars.plotHeight + 1), "bars stand on the minimum, inside the plot");
});


test("a waterfall steps from each row's total to the next and ends on a Total bar", () => {
	const currency = { format: "currency", decimals: null };
	const bridge = data({ config: { type: "waterfall", showLegend: true, showLabels: true }, measure: currency, categories: [{ label: "Price", path: [{ dimension: "driver", value: "Price" }] }, { label: "Volume", path: [] }, { label: "Mix", path: [] }, { label: "Blank", path: [] }], totals: [500, -200, 100, null] });
	const waterfall = waterfallData(bridge);
	assert.deepEqual(waterfall.steps.map((step) => [step.kind, step.from, step.to]), [["increase", 0, 500], ["decrease", 500, 300], ["increase", 300, 400], ["total", 0, 400]], "a row with no value is skipped");
	assert.equal(waterfall.categories.at(-1).label, "Total");
	assert.deepEqual(waterfall.series[0].values, [500, -200, 100, null, 400]);
	const scale = cartesianScale(size, waterfall);
	assert.equal(scale.minimum, 0);
	assert.ok(scale.maximum >= 500, "the axis reaches the highest running total");
	const { marks, connectors } = waterfallMarks(waterfall, scale);
	assert.equal(marks.length, 4);
	const [up, down] = marks;
	assert.equal(Math.round(up.y + up.height), Math.round(scale.baseline), "the first rise stands on zero");
	assert.equal(Math.round(down.y), Math.round(scale.yFor(500)), "a fall hangs from where the last bar ended");
	assert.equal(Math.round(down.y + down.height), Math.round(scale.yFor(300)));
	assert.ok(down.label.y > down.y + down.height, "a fall's label sits below it");
	assert.ok(up.label.y < up.y, "a rise's label sits above it");
	assert.equal(connectors.length, 3, "a connector between each pair of bars");
	assert.equal(Math.round(connectors[0].y), Math.round(scale.yFor(500)));
	assert.equal(marks.at(-1).color, "var(--series-1)");
	assert.equal(up.color, "var(--positive)");
	assert.equal(down.color, "var(--negative)");
	assert.equal(waterfallLabelText(down, currency), "\u2212$200");
	assert.equal(waterfallLabelText(up, currency), "+$500");
	assert.equal(waterfallLabelText(marks.at(-1), currency), "$400");
	assert.equal(waterfallTitle(waterfall, down), "Volume · Decrease: \u2212$200.00 (running total $300.00)");
	assert.equal(waterfallTitle(waterfall, marks.at(-1)), "Total: $400.00");
	assert.deepEqual(legendItems(waterfall).map((item) => item.label), ["Increase", "Decrease", "Total"], "the legend says what the colours mean");
	assert.equal(legendVisible(waterfall), true, "even with one series");
});

test("a waterfall may start from a balance, as a bridge from budget to actual", () => {
	const bridge = data({ config: { type: "waterfall", showLegend: true, waterfallStart: true }, categories: [{ label: "Budget", path: [] }, { label: "Price", path: [] }, { label: "Volume", path: [] }], totals: [1000, 150, -400] });
	const waterfall = waterfallData(bridge);
	assert.deepEqual(waterfall.steps.map((step) => [step.kind, step.from, step.to]), [["start", 0, 1000], ["increase", 1000, 1150], ["decrease", 1150, 750], ["total", 0, 750]]);
	assert.equal(waterfallTitle(waterfall, waterfall.steps[0]), "Budget · Start: 1,000.00");
	assert.deepEqual(legendItems(waterfall).map((item) => item.label), ["Increase", "Decrease", "Total"], "the start shares the Total colour");
	const falling = waterfallData(data({ config: { type: "waterfall", showLabels: true }, categories: [{ label: "A", path: [] }], totals: [-50] }));
	const marks = waterfallMarks(falling, cartesianScale(size, falling)).marks;
	assert.ok(marks[1].label.y > marks[1].y + marks[1].height, "a negative total's label sits below it");
});

test("a waterfall always names its Total, even when other names give way for room", () => {
	const categories = Array.from({ length: 13 }, (_, index) => ({ label: `Store ${index + 1}`, path: [] }));
	const waterfall = waterfallData(data({ config: { type: "waterfall" }, categories, totals: categories.map(() => 10) }));
	const scale = cartesianScale({ width: 400, height: 300 }, waterfall);
	const labels = waterfallCategoryLabels(waterfall, scale);
	assert.equal(labels.at(-1).text, "Total");
	assert.ok(labels.length < waterfall.categories.length, "some names give way");
	assert.ok(labels.slice(0, -1).every((label) => labels.at(-1).x - label.x >= 60), "none crowds the Total");
});

test("bars coloured by the target say which side of it they are on", () => {
	const one = data({ config: { type: "bar", showLegend: true, target: 30, targetColors: true }, series: [{ label: "Sales", path: [], values: [20, 40] }] });
	assert.equal(targetColoured(one), true);
	assert.equal(legendVisible(one), true, "one series, but the colours need naming");
	assert.deepEqual([0, 1].map((categoryIndex) => barColor(one, { seriesIndex: 0, value: one.series[0].values[categoryIndex] })), ["var(--negative)", "var(--positive)"]);
	assert.equal(barColor(one, { seriesIndex: 0, value: 30 }), "var(--positive)", "meeting the target counts");
	assert.deepEqual(legendItems(one).map((item) => item.label), ["At or above target", "Below target"], "the legend names the colours");
	assert.equal(markTitle(one, 0, 0, 20), "Central · Sales: 20.00 · 10.00 below target");
	assert.equal(markTitle(one, 1, 0, 40), "West · Sales: 40.00 · 10.00 above target");
	assert.equal(markTitle(one, 1, 0, 30), "West · Sales: 30.00 · on target");
	const above = data({ config: { type: "bar", target: 5, targetColors: true }, series: [{ label: "Sales", path: [], values: [20, 40] }] });
	assert.deepEqual(legendItems(above).map((item) => item.label), ["At or above target"], "only the colours drawn");
	const two = data({ config: { type: "bar", target: 30, targetColors: true } });
	assert.equal(targetColoured(two), false, "with two series the colours tell them apart");
	assert.equal(barColor(two, { seriesIndex: 1, value: 40 }), seriesColor({}, 1));
	const withLine = data({ config: { type: "bar", target: 30, targetColors: true }, series: [{ label: "Sales", path: [], values: [20, 40] }, { label: "Margin", path: [], values: [1, 2], line: true }] });
	assert.deepEqual(legendItems(withLine).map((item) => [item.label, Boolean(item.line)]), [["At or above target", false], ["Below target", false], ["Margin", true]], "a line keeps its own entry");
	assert.equal(markTitle(withLine, 0, 1, 1), "Central · Margin: 1.00", "a line's point is not measured against the target");
});

test("a line's markers are left out where its points sit closer than a marker", () => {
	const scale = { width: 560, plot: { left: 48, right: 12 } };
	const days = { categories: Array.from({ length: 365 }, (_, index) => ({ label: String(index) })) };
	const months = { categories: Array.from({ length: 12 }, (_, index) => ({ label: String(index) })) };
	assert.equal(denseMarkers(scale, days), true);
	assert.equal(denseMarkers(scale, months), false);
	assert.equal(denseMarkers(scale, { categories: [{ label: "one" }] }), false);
});

test("axis ticks close together get the decimals that tell them apart", () => {
	const texts = axisTickTexts([3380000, 3390000, 3400000, 3410000], { function: "count" });
	assert.equal(new Set(texts).size, 4, texts.join(" "));
});

test("a target far from every value is left off the axis, and the chart says so", () => {
	// Regional values near 120 under a target for all regions together.
	const regional = (config) => data({ config: { type: "line", showLegend: true, ...config }, series: [{ label: "Central", path: [], values: [110, 120] }, { label: "West", path: [], values: [115, 130] }] });
	const far = regional({ target: 705 });
	assert.equal(targetOutside(far), "above");
	assert.equal(targetLine(far, cartesianScale(size, far)), null, "no line drawn");
	assert.ok(cartesianScale(size, far).maximum < 200, "the axis fits the values, not the target");
	assert.match(truncationText(far), /^Target 705 is above every value, so it is not drawn$/);
	const near = regional({ target: 125 });
	assert.equal(targetOutside(near), "");
	assert.ok(targetLine(near, cartesianScale(size, near)));
	assert.equal(targetOutside(regional({ target: -900 })), "below");
	// Bars stand on zero, so a target a few times the tallest bar still shows.
	assert.equal(targetOutside(data({ config: { type: "bar", target: 100 } })), "");
	assert.equal(targetOutside(data({ config: { type: "bar", target: 500 } })), "above");
	// With an axis set by hand, the target shows when it is inside that range.
	assert.equal(targetOutside(regional({ target: 705, axisMin: 600, axisMax: 720 })), "");
	assert.equal(targetOutside(regional({ target: 705, axisMax: 700 })), "above");
});

test("values cut off by an axis set by hand are counted and named in the note", () => {
	const set = data({ config: { type: "line", showLegend: true, axisMin: 15, axisMax: 35 } });
	assert.equal(beyondBounds(set), 2, "10 below the minimum, 40 above the maximum");
	assert.equal(truncationText(set), "2 values are outside the axis range set for this chart · clear Minimum and Maximum to fit them");
	assert.equal(beyondBounds(data({ config: { type: "line", axisMin: 0 } })), 0);
	assert.equal(beyondBounds(data()), 0, "an automatic axis fits every value");
});

test("the chart dialog's note gives the limits the charts use", async () => {
	const { readFile } = await import("node:fs/promises");
	const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
	const note = html.match(/<p class="chart-dialog-note"[^>]*>([^<]*)<\/p>/)[1];
	assert.ok(note.includes(`up to ${categoryLimitFor("line")} points`), note);
	assert.ok(note.includes(`stacked bar ${categoryLimitFor("stacked_bar")} categories`), note);
	assert.ok(note.includes(`other charts ${categoryLimitFor("pie")}`) && categoryLimitFor("horizontal_bar") === categoryLimitFor("pie"), note);
	assert.ok(note.includes("up to 8 series"), note);
});

test("a long value name is given room in the legend before it is cut", () => {
	const named = data({ series: [{ label: "Sum of Net sales", path: [], values: [1, 2] }, { label: "Sum of Net sales (Moving average)", path: [], values: [1, 2] }] });
	const { shown, hidden } = legendLayout(named, 560);
	assert.equal(shown.length, 2);
	assert.equal(hidden.length, 0);
	assert.ok("Sum of Net sales (Moving average)".length * 4.4 <= legendLabelWidth, "the name fits under the cap the legend draws with");
});

test("a donut's centre adds up its slices, and its tooltip gives the grand total when they are only part of it", () => {
	assert.equal(donutCentreTitle(1234.5, 1234.5, {}), "Total of the slices shown: 1,234.50");
	assert.equal(donutCentreTitle(1000, 5000, {}), "Total of the slices shown: 1,000.00 · Grand total of every row: 5,000.00", "a top 10 of a longer list");
	assert.equal(donutCentreTitle(1000, null, {}), "Total of the slices shown: 1,000.00");
});

test("money in Thousands or Millions keeps its dollar sign on the axis and in tooltips", () => {
	const millions = { format: "millions", money: true };
	assert.deepEqual(axisTickTexts([0, 200e9, 400e9, 600e9], millions), ["$0", "$200B", "$400B", "$600B"]);
	assert.equal(chartValueText(503214914823.8, millions), "$503,214.9M");
	assert.deepEqual(axisTickTexts([0, 200e9], { format: "millions" }), ["0", "200B"], "a count in Millions has none");
	assert.deepEqual(axisTickTexts([0, 200e9], { format: "number", money: true }), ["0", "200B"], "nor money set to plain Number");
});

test("a step to or from a partial period is dashed, and its point hollow", () => {
	const months = lineData({ categories: [{ label: "Sep", path: [] }, { label: "Oct*", path: [], partial: "Oct 2026 covers Oct 1 – Oct 27" }, { label: "Nov", path: [] }], series: [{ label: "Sales", path: [], values: [500, 67, 510] }] });
	const [line] = linePoints(months, cartesianScale(size, months));
	assert.deepEqual(line.points.map((point) => Boolean(point.partial)), [false, true, false]);
	assert.equal((line.partialPath.match(/M /g) || []).length, 2, "both steps touching October are dashed");
	assert.doesNotMatch(line.path, / L /, "no solid step touches it");
	const whole = lineData({ categories: [{ label: "Sep", path: [] }, { label: "Oct", path: [] }], series: [{ label: "Sales", path: [], values: [500, 510] }] });
	assert.equal(linePoints(whole, cartesianScale(size, whole))[0].partialPath, undefined);
});

test("the axis title sits above a footnote, which keeps lines of its own at the foot", () => {
	const config = { type: "line", showLegend: false, showLabels: false, xTitle: "Month" };
	const partial = lineData({ config, categories: [{ label: "Sep", path: [] }, { label: "Oct*", path: [], partial: "Oct 2025 is a partial month: the data covers Oct 28 – Oct 31, 2025 only" }], series: [{ label: "Sales", path: [], values: [500, 67] }] });
	const whole = lineData({ config, categories: [{ label: "Sep", path: [] }, { label: "Oct", path: [] }], series: [{ label: "Sales", path: [], values: [500, 510] }] });
	const [noted, plain] = [cartesianScale(size, partial), cartesianScale(size, whole)];
	const room = noted.plot.bottom - plain.plot.bottom;
	assert.ok(room >= 15, "the plot leaves the footnote its lines");
	assert.equal(noted.axisTitles[0].y, noted.height - 6 - room, "the title is lifted by as much");
	assert.equal(plain.axisTitles[0].y, plain.height - 6, "without a footnote it stays at the foot");
});

test("a chart's summary names the highest, the lowest and the change over time", () => {
	const month = (value) => [{ dimension: "business_date@month", value }];
	const money = { format: "currency", decimals: 0 };
	const data = {
		categories: [{ label: "Aug 2026", path: month("2026-08-01") }, { label: "Sep 2026", path: month("2026-09-01") }, { label: "Oct 2026*", path: month("2026-10-01"), partial: "a partial month" }],
		series: [{ label: "West", values: [100, 120, 40], measure: money }, { label: "East", values: [null, null, null], measure: money }],
	};
	assert.equal(chartSummary(data), "West: highest Sep 2026 $120, lowest Aug 2026 $100; from Aug 2026 to Sep 2026 it rises 20.0% to $120. Partial periods are left out.");
	const short = { ...data, categories: data.categories.slice(1), series: [{ label: "West", values: [120, 40], measure: money }] };
	assert.equal(chartSummary(short), "West: highest Sep 2026 $120, lowest Oct 2026 (partial) $40; from Sep 2026 to Oct 2026 (partial) it falls 66.7% to $40.", "with one whole period the partial one is named");
	const regions = { categories: [{ label: "West", path: [{ dimension: "region", value: "West" }] }, { label: "East", path: [{ dimension: "region", value: "East" }] }], series: [1, 2, 3, 4].map((index) => ({ label: `S${index}`, values: [index, index * 2] })) };
	const text = chartSummary(regions);
	assert.doesNotMatch(text, /from West/, "regions are not a time line");
	assert.match(text, /^S1: highest East 2(\.00)?, lowest West 1(\.00)?\. S2:/);
	assert.match(text, /1 more series is in the legend\.$/);
	const top = { categories: [{ label: "West" }, { label: "East" }, { label: "Other (4 items)", other: true }], series: [{ label: "Sales", values: [30, 20, 2] }] };
	assert.match(chartSummary(top), /^Sales: of the 2 shown, highest West 30(\.00)?, lowest East 20/, "Other is not the lowest, nor East the lowest of all");
	assert.match(chartSummary({ ...regions, rowsLeftOut: true }), /^S1: of the 2 shown, highest East/);
	assert.equal(chartSummary({ categories: [], series: [] }), "");
	assert.match(chartSummary(data, "25th percentile of Net sales"), /^Values are 25th percentile of Net sales\. West: highest Sep 2026/, "series named by a region say what they are highest by");
	assert.match(chartSummary(top, "Sales"), /^Sales: /, "a series named by its value has said it");
	assert.match(chartSummary({ ...regions, series: regions.series.map((series, measureIndex) => ({ ...series, measureIndex })) }, "S2"), /^S1: /, "several values are each named");
});

// marketing (round 23): with a footnote, the names under the axis were drawn
// at the card's foot, under the axis title, which overlapped them.
test("the names under the axis sit above the axis title and the footnote", () => {
	const categories = ["Oct 2025", "Nov 2025", "Dec 2025"].map((label, index) => ({ label, partial: index === 0 ? "Oct 2025: Oct 28 – Oct 31 only" : "" }));
	const data = { config: { type: "line", xTitle: "Month" }, categories, series: [{ label: "Net sales", values: [1, 2, 3] }], measure: {}, totals: [1, 2, 3] };
	const scale = cartesianScale({ width: 420, height: 260 }, data);
	const [title] = scale.axisTitles;
	const labels = categoryLabels(data, scale);
	assert.ok(labels[0].y > scale.height - scale.plot.bottom, "below the axis");
	assert.ok(labels[0].y + 6 < title.y - 6, `above the axis title: ${labels[0].y} vs ${title.y}`);
	const plain = cartesianScale({ width: 420, height: 260 }, { ...data, config: { type: "line" }, categories: categories.map((category) => ({ ...category, partial: "" })) });
	assert.equal(categoryLabels(data, plain)[0].y, plain.height - 19, "where they were without a title or footnote");
});

test("a short plot keeps every other value label, and zero", () => {
	const ticks = [0, 1, 2, 3, 4];
	const short = axisTicks({ ticks, yFor: (value) => 50 - value * 9 });
	assert.deepEqual(short.map((tick) => tick.value), [4, 2, 0]);
	const tall = axisTicks({ ticks, yFor: (value) => 200 - value * 40 });
	assert.deepEqual(tall.map((tick) => tick.value), [4, 3, 2, 1, 0]);
	const signed = axisTicks({ ticks: [-2, -1, 0, 1, 2], yFor: (value) => 50 - value * 9 });
	assert.ok(signed.some((tick) => tick.value === 0), "zero stays");
});

// first-time (round 25): twelve months of bars named every other bar.
test("a bar chart with few enough bars names every bar, wrapping a long name", () => {
	const months = ["Oct 2025", "Nov 2025", "Dec 2025", "Jan 2026", "Feb 2026", "Mar 2026", "Apr 2026", "May 2026", "Jun 2026", "Jul 2026", "Aug 2026", "Sep 2026"];
	const bars = data({ categories: months.map((label) => ({ label, path: [] })), series: [{ label: "Net sales", path: [], values: months.map((_, index) => index + 1) }] });
	const labels = categoryLabels(bars, cartesianScale({ width: 560, height: 300 }, bars));
	assert.equal(labels.length, 12, "every month is named");
	assert.deepEqual(labels[0].lines, ["Oct", "2025"], "on two lines where one does not fit its bar");
	assert.equal(labels[0].text, "Oct 2025");
	const line = { ...bars, config: { ...bars.config, type: "line" } };
	assert.ok(categoryLabels(line, cartesianScale({ width: 560, height: 300 }, line)).length < 12, "a line's points still take every nth name");
	assert.deepEqual(wrappedLabel("Northeast region office", 9), ["Northeast", "region o…"]);
	assert.deepEqual(wrappedLabel("Central", 9), ["Central"]);
	assert.deepEqual(wrappedLabel("Northeast", 7), ["Northe…"], "a word too long is cut short, not split");
});

// first-time (round 25): a new bar chart of six nearly equal regions showed
// six bars of the same height and nothing to tell them apart.
test("a new bar chart starts with data labels on a few bars, or bars of nearly equal height", () => {
	const few = data({ series: [{ label: "x", path: [], values: [10, 20] }] });
	assert.equal(labelsSuggested(few), true);
	const many = (values) => data({ categories: values.map((_, index) => ({ label: `c${index}`, path: [] })), series: [{ label: "x", path: [], values }] });
	assert.equal(labelsSuggested(many(Array.from({ length: 20 }, (_, index) => 100 + index * 10))), false, "twenty bars of different heights need none");
	assert.equal(labelsSuggested(many(Array.from({ length: 20 }, (_, index) => 1000 + index))), true, "twenty bars within a few percent");
	assert.equal(labelsSuggested({ ...few, config: { type: "line" } }), false, "only bars");
	assert.equal(labelsSuggested(null), false);
});

test("labels of a value in millions read in millions, as its cells do", () => {
	// marketing (round 26): "$4.4393B" on a bar beside "$4,439.3M" in the pivot.
	const millions = { format: "millions", money: true };
	const apart = [4_439_300_000, 3_120_450_000];
	assert.deepEqual(apart.map((value) => chartLabelText(value, millions, apart)), ["$4,439.3M", "$3,120.5M"]);
	const close = [4_439_312_000, 4_439_348_000];
	assert.deepEqual(close.map((value) => chartLabelText(value, millions, close)), ["$4,439.3M", "$4,439.3M"], "as the pivot shows them");
	assert.equal(chartLabelText(52_400, { format: "thousands" }, [52_400]), "52K");
	assert.equal(chartLabelText(52_400, { format: "thousands", decimals: 1 }, [52_400]), "52.4K", "the value's own decimals");
	assert.equal(chartLabelText(null, millions, [1]), "—");
});

test("labels of nearly equal values take the decimals that tell them apart", () => {
	const values = [6138255732597.4, 6138157332715.2, 6137668203068.6];
	const currency = { format: "currency" };
	assert.deepEqual(values.map((value) => chartLabelText(value, currency, values)), ["$6.1383T", "$6.1382T", "$6.1377T"]);
	const five = [29501.5, 29501.03];
	assert.deepEqual(five.map((value) => chartLabelText(value, { format: "currency", decimals: 2 }, five)), ["$29,501.50", "$29,501.03"], "as their cells, not $29.50K twice");
	assert.deepEqual(axisTickTexts([29498, 29499, 29500], { format: "currency", decimals: 2 }), ["$29,498", "$29,499", "$29,500"]);
	assert.equal(chartLabelText(1200000, currency, [1200000, 2500000]), "$1.2M", "values far apart keep one decimal");
});

test("side-by-side bars draw no data labels that would run into each other", () => {
	const wide = data({ config: { type: "bar", showLabels: true }, series: [{ label: "a", path: [], values: [6138255732597.4, 6138157332715.2], measure: { format: "currency" } }, { label: "b", path: [], values: [0.6138, 0.6138], measure: { format: "percent" }, secondary: true }] });
	const drawn = barMarks(wide, cartesianScale({ width: 320, height: 300 }, wide)).map((bar, index) => ({ ...bar.label, width: dataLabelWidth(index % 2 ? "61.4%" : "$6.1383T") }));
	for (let index = 1; index < drawn.length; index += 1) {
		const [left, right] = [drawn[index - 1], drawn[index]];
		if (left.x && right.x) assert.ok(Math.abs(left.y - right.y) >= 9 || right.x - left.x >= (left.width + right.width) / 2, "two bars as tall as each other on a narrow card: every second label is a line higher");
	}
	const short = data({ config: { type: "bar", showLabels: true }, series: [{ label: "a", path: [], values: [12, 25] }, { label: "b", path: [], values: [0.4, 0.6], measure: { format: "percent" } }] });
	assert.ok(barMarks(short, cartesianScale({ width: 1200, height: 300 }, short)).every((bar) => bar.label), "labels that fit over their bars are drawn");
	const apart = data({ config: { type: "bar", showLabels: true }, series: [{ label: "a", path: [], values: [6138255732597.4, 6138157332715.2] }, { label: "b", path: [], values: [0.167, 0.167] }] });
	assert.ok(barMarks(apart, cartesianScale({ width: 640, height: 300 }, apart)).every((bar) => bar.label), "labels at different heights do not meet");
});

// first-time (round 25): revenue and its % of total on one axis left the
// percentages flat along zero.
test("percentages beside amounts suit a secondary axis", () => {
	const percent = { format: "percent" };
	const mixed = data({ series: [{ label: "Net sales", path: [], values: [1, 2], measure: { format: "currency" } }, { label: "% of total", path: [], values: [0.4, 0.6], measure: percent, secondary: true }] });
	assert.equal(secondaryAxisSuits(mixed), true);
	assert.equal(secondaryAxisSuits({ ...mixed, series: mixed.series.map((series) => ({ ...series, measure: percent })) }), false, "all percentages share a scale");
	assert.equal(secondaryAxisSuits({ ...mixed, series: [mixed.series[0]] }), false, "nothing on the right");
	assert.equal(secondaryAxisSuits({ ...mixed, config: { type: "pie" } }), false);
});

// first-time (round 27): two months by region had Show data labels ticked and
// none drawn, with nothing saying why.
test("two months by region show their data labels, and a chart too full for them says so", () => {
	const months = (count, width) => [{ width, height: 300 }, data({
		config: { type: "bar", showLegend: true, showLabels: true },
		categories: Array.from({ length: count }, (_, index) => ({ label: `Region ${index}`, path: [] })),
		series: ["Sep", "Oct"].map((label, at) => ({ label, path: [], values: Array.from({ length: count }, (_, index) => 9e8 + index * 1e7 + at * 3e6), measure: { format: "currency" } })),
	})];
	const [size, six] = months(6, 760);
	assert.deepEqual(dataLabelsDrawn(size, six), { values: 12, labels: 12 });
	assert.equal(dataLabelsNote(size, six), "");
	const [narrow, thirty] = months(30, 400);
	assert.equal(dataLabelsDrawn(narrow, thirty).labels, 0);
	assert.match(dataLabelsNote(narrow, thirty), /^The data labels do not fit at this size, so none is drawn\. Make the chart larger, or choose Horizontal bar/);
	assert.equal(dataLabelsNote(narrow, { ...thirty, config: { type: "bar" } }), "", "labels not asked for");
});

test("a Top 10 beside a far taller Other keeps its data labels", () => {
	const top = data({
		config: { type: "bar", showLabels: true },
		categories: Array.from({ length: 11 }, (_, index) => ({ label: index === 10 ? "Other" : `Restaurant ${index}`, path: [] })),
		series: [{ label: "Net sales", path: [], values: [...Array.from({ length: 10 }, (_, index) => 412345 - index * 987), 6.4e9], measure: { format: "currency" } }],
	});
	assert.equal(dataLabelsDrawn({ width: 640, height: 300 }, top).labels, 11);
});

test("an axis whose bounds are too close for their size still ends", () => {
	const { ticks } = boundedAxis({ low: 0, high: 1 }, 1e17, 1e17 + 16);
	assert.ok(ticks.length > 0 && ticks.length <= 21);
});

// The same cases as TestAChartOfAFilteredPivotNamesItsPeriod in Go.
test("a chart of a filtered pivot names its period", () => {
	const today = new Date(2026, 11, 29);
	const between = (value, valueTo, more = {}) => ({ column: "day", operator: "between", value, valueTo, ...more });
	const or = { group: "g", groupLogic: "or" };
	const name = (filters, rows = []) => filteredPeriods(filters, ["region", ...rows], today);
	assert.equal(name([]), "");
	assert.equal(name([between("2026-09-01", "2026-09-30")]), "Sep 2026");
	assert.equal(name([between("2026-08-01", "2026-09-30")]), "Aug 2026 and Sep 2026");
	assert.equal(name([between("2026-07-01", "2026-09-30")]), "Jul 2026 – Sep 2026");
	assert.equal(name([between("2026-01-01", "2026-12-31")]), "2026");
	assert.equal(name([between("2026-09-01", "2026-09-15")]), "Sep 1 – Sep 15, 2026");
	assert.equal(name([{ column: "day", operator: "equals", value: "2026-09-03" }]), "Sep 3, 2026");
	assert.equal(name([{ column: "day", operator: "last_month", value: "" }]), "Nov 2026");
	assert.equal(name([{ column: "day", operator: "last_n_months", value: "2" }]), "Oct 2026 and Nov 2026");
	assert.equal(name([{ column: "day", operator: "on_or_after", value: "2026-09-01" }]), "", "no last day");
	assert.equal(name([{ column: "region", operator: "equals", value: "West" }]), "");
	assert.equal(name([between("2026-05-01", "2026-05-31", or), between("2026-09-01", "2026-09-30", or)]), "May 2026 and Sep 2026");
	assert.equal(name([between("2026-05-01", "2026-05-31"), between("2026-09-01", "2026-09-30")]), "", "both of two");
	assert.equal(name([between("2026-05-01", "2026-05-31", or), { column: "region", operator: "equals", value: "West", ...or }]), "");
	assert.equal(name([between("2026-08-01", "2026-09-30")], ["day@month"]), "", "the axis says the months");
});

test("a chart asked for on a table's sheet finds the pivot already made from it", () => {
	const sheets = [{ id: "w1" }, { id: "p1", follows: "w1", built: true }, { id: "p2", follows: "w1", built: true }, { id: "p3", follows: "w1", built: false }, { id: "p4", follows: "w9", built: true }];
	assert.equal(builtPivotOf(sheets, "w1", (sheet) => sheet).id, "p2", "the latest one that is built");
	assert.equal(builtPivotOf(sheets, "w2", (sheet) => sheet), null);
});

// firstrun (round 36): Chart of Region and Net sales in September went to an August and September pivot.
test("a chart of selected columns goes to a pivot already made only when it is of the same thing", () => {
	const filters = [{ column: "day", operator: "between", value: "2026-09-01", valueTo: "2026-09-30", group: "" }];
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "sales" }] };
	const shown = { search: "", filters };
	const is = (change, rows = shown) => isPivotOf({ search: "", filters: [{ column: "day", operator: "between", value: "2026-09-01", valueTo: "2026-09-30" }], pivot: { ...pivot, ...change } }, ["region", "sales"], rows);
	assert.equal(is({}), true);
	assert.equal(is({ measures: [{ function: "sum", column: "sales" }, { function: "count", column: "" }] }), true);
	for (const change of [{ columns: ["day@month"] }, { rows: ["store"] }, { filters: [{ column: "region", operator: "equals", value: "West" }] }, { wholePeriods: true }, { rowRule: { limit: 5 } }, { measures: [{ function: "sum", column: "sales", showAs: "percentOfGrand" }] }]) assert.equal(is(change), false, JSON.stringify(change));
	assert.equal(is({}, { search: "", filters: [] }), false, "the sheet shows other rows");
});

test("a Top 10 across asks for the height its names and labels need", () => {
	const categories = Array.from({ length: 11 }, (_, index) => ({ label: `Restaurant ${index}`, path: [] }));
	const top = data({ config: { type: "horizontal_bar", showLegend: false, showLabels: true }, categories, series: [{ label: "Revenue", path: [], values: categories.map((_, index) => 100 - index) }] });
	const wanted = horizontalBarsHeight(560, top);
	assert.ok(wanted > 62 + 11 * 13, `${wanted}`);
	assert.equal(horizontalBarsHeight(560, { ...top, config: { ...top.config, type: "bar" } }), 0, "upright bars need no more");
	assert.equal(grownDockHeight(200, 160, 260, 700), 300, "the dock grows by what the card lacks");
	assert.equal(grownDockHeight(200, 160, 900, 700), 420, "up to three fifths");
	assert.equal(grownDockHeight(300, 260, 200, 700), 0, "never smaller");
});

test("month names are shortened, not cut, when there is no room for them", () => {
	const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
	const months = data({ categories: names.map((label) => ({ label, path: [label] })), series: [{ label: "Sales", path: [], values: names.map(() => 5) }] });
	const small = { width: 520, height: 240 };
	assert.deepEqual(categoryLabels(months, cartesianScale(small, months)).map((label) => label.text), names.map((name) => name.slice(0, 3)));
});

// firstrun (round 31): "Sum of Net sales by Region" did not say which months.
test("a default title ends with the periods the chart covers", () => {
	const month = (value) => ({ path: [{ dimension: "business_date@month", value }] });
	const names = { "2026-08-01": "Aug 2026", "2026-09-01": "Sep 2026", "2026-10-01": "Oct 2026" };
	const matrix = { columnFields: ["business_date@month"], columns: Object.keys(names).map(month), labelFor: ([step]) => names[step.value] };
	const region = { path: [{ dimension: "region", value: "West" }] };
	const drawn = (type, series, config = {}, categories = [region]) => ({ config: { type, ...config }, series, categories });
	const [august, september] = matrix.columns;
	assert.equal(chartPeriods(drawn("bar", [august, august, september]), matrix), "Aug 2026 and Sep 2026", "a line of the same month names it once");
	assert.equal(chartPeriods(drawn("bar", matrix.columns), matrix), "Aug 2026 – Oct 2026");
	assert.equal(chartPeriods(drawn("line", [region], { switched: true }, [september]), matrix), "Sep 2026", "switched, the months run along the axis");
	assert.equal(chartPeriods(drawn("pie", [region]), matrix), "Aug 2026 – Oct 2026", "a pie draws the total of every column");
	assert.equal(chartPeriods(drawn("bar", [region]), { ...matrix, columnFields: ["region"] }), "", "the legend names others");
	assert.equal(chartPeriods(null, matrix), "");
	assert.equal(chartTitleText({}, "Sum of Net sales", ["Region"], "Aug 2026 and Sep 2026"), "Sum of Net sales by Region, Aug 2026 and Sep 2026");
	assert.equal(chartTitleText({ title: "Sales" }, "Sum of Net sales", ["Region"], "Sep 2026"), "Sales", "a title of your own is left as it is");
});

// firstrun (round 31): five bars from $0 within 2% of each other told nothing apart.
test("bars that look the same height say why, and what tells them apart", () => {
	const bars = (values, config) => data({ config: { type: "bar", ...config }, series: [{ label: "x", path: [], values }] });
	assert.equal(closeBarsNote(bars([100, 99, 98])), "Bars start at zero, so values within 5% of each other look the same. Tick Show data labels to tell them apart, or type a Minimum under Vertical axis.");
	assert.match(closeBarsNote(bars([100, 99], { showLabels: true })), /Their data labels tell them apart, or type a Minimum/);
	assert.doesNotMatch(closeBarsNote(bars([100, 99], { type: "horizontal_bar" })), /Minimum/, "bars across have no such setting");
	assert.equal(closeBarsNote(bars([100, 99], { axisMin: 90 })), "", "already cut to show them");
	assert.equal(closeBarsNote(bars([100, 60])), "");
	assert.equal(closeBarsNote(bars([100])), "", "one bar has none to be told from");
	assert.equal(closeBarsNote(bars([100, 99], { type: "line" })), "");
});

// firstrun (round 32): the panel said Series "Pivot columns" while the regions were the lines.
test("the chart settings name what is drawn along the axis and as series", () => {
	const of = (config, fields) => { const { categories, series } = axisFields({ type: "bar", ...config }, { rows: ["Region", "Month"], columns: [], values: ["Net sales"], ...fields }); return [categories, series]; };
	assert.deepEqual(of({ type: "line" }), ["Month", "Region"]);
	assert.deepEqual(of({}), ["Region → Month", "Net sales"]);
	assert.deepEqual(of({}, { rows: ["Region"], columns: ["Month"] }), ["Region", "Month"]);
	assert.deepEqual(of({ switched: true }, { rows: ["Region"], columns: ["Month"] }), ["Month", "Region"]);
	assert.deepEqual(of({ type: "pie" }, { rows: ["Region"], columns: ["Month"] }), ["Region", "Net sales"]);
	assert.deepEqual(of({}, { rows: ["Region"], columns: ["Month"], values: ["Net sales", "Orders"] }), ["Region", "Month, for each value"]);
});

// firstrun (round 34): the picture sent around had "Oct 2026*" and nothing saying what * means.
test("a picture's footnote keeps the facts and leaves out what to do about them here", async () => {
	const { pictureNote } = await import("./chart-view.js");
	const note = pictureNote("* Oct 2026 is a partial month: the data covers Oct 1 – Oct 27, 2026 only · Showing first 2 categories · narrow the pivot to chart the rest");
	assert.match(note, /^\* Oct 2026 is a partial month: .* · Showing first 2 categories/);
	assert.doesNotMatch(note, /narrow the pivot/);
	assert.equal(pictureNote(undefined), "");
});

test("why a chart of selected cells draws a pivot is the true reason, with what was placed", async () => {
	const { pivotForCellsMessage } = await import("./chart-view.js");
	assert.equal(pivotForCellsMessage("partial", { rows: ["Region"], values: ["Sum of Net sales"] }, true), "Only some of the table's rows are loaded, so the chart draws a pivot of all of them: Region in Rows, Sum of Net sales in Values. Choose Update to build it, and the chart is added.");
	assert.match(pivotForCellsMessage("words", { rows: ["Region"], values: ["Count of Rows"] }), /no numbers to plot.*The chart appears below it\.$/);
	assert.match(pivotForCellsMessage("long", { rows: [], values: ["Sum of Net sales"] }), /up to 1,000 rows.*Choose a field for Rows/);
});

test("money left on Automatic reads in billions once it is that large, as its pivot does", () => {
	const money = { format: "currency", automatic: true };
	const amounts = [6.1383e12, 6.1378e12];
	assert.equal(chartLabelText(amounts[0], money, amounts), "$6,138.3B");
	assert.deepEqual(axisTickTexts([0, 4e12, 8e12], money), ["$0B", "$4,000B", "$8,000B"]);
	assert.equal(chartLabelText(2.5e9, money, [2.5e9, 3e6]), "$2,500.0M", "some are a billion, not all ten: millions");
});

test("two periods side by side write the change above each pair, without cutting the axis", async () => {
	const { changeLabels, periodChanges } = await import("./chart-view.js");
	const month = (value) => ({ measureIndex: 0, path: [{ dimension: "business_date@month", value }] });
	const data = { config: { type: "bar" }, measure: { format: "currency" }, categories: [{}, {}, {}], series: [{ ...month("2026-08-01"), values: [520.5, 100, 0] }, { ...month("2026-09-01"), values: [505.4, null, 5] }] };
	assert.deepEqual(periodChanges(data).map((change) => change?.text || null), ["\u22122.9%", null, null]);
	const scale = { categoryWidth: 100, baseline: 200, plot: { left: 40 } };
	assert.deepEqual(changeLabels(data, scale, [{ categoryIndex: 0, y: 50 }, { categoryIndex: 0, y: 60 }]), [{ x: 90, y: 46, text: "\u22122.9%" }]);
	assert.equal(periodChanges({ ...data, series: [data.series[1], data.series[0]] }), null, "not in date order");
	assert.equal(periodChanges({ ...data, series: [data.series[0], { ...data.series[1], partial: "so far" }] }), null, "a part of a period is not a fall");
	assert.equal(periodChanges({ ...data, series: data.series.map((series) => ({ ...series, path: [{ dimension: "region", value: series.path[0].value }] })) }), null);
	assert.equal(periodChanges({ ...data, measure: { format: "percent" } }), null);
});

// firstrun (round 45): Chart with one cell selected only asked for columns.
test("a chart of a table with one cell selected is offered a text column and an amount", async () => {
	const { suggestedColumns } = await import("./chart-view.js");
	const columns = [{ key: "order_id", type: "text" }, { key: "business_date", type: "date" }, { key: "region", type: "text" }, { key: "restaurant", type: "text" }, { key: "transactions", type: "number" }, { key: "net_sales", type: "currency" }];
	const keys = (active) => { const found = suggestedColumns(columns, active); return found && [found.category.key, found.measure.key]; };
	assert.deepEqual(keys("order_id"), ["region", "net_sales"]);
	assert.deepEqual(keys("restaurant"), ["restaurant", "net_sales"]);
	assert.deepEqual(keys("transactions"), ["region", "transactions"]);
	assert.equal(suggestedColumns([{ key: "business_date", type: "date" }], ""), null);
});
