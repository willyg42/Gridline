import test from "node:test";
import assert from "node:assert/strict";
import { buildRuleContext, cellStyle, conditionInputs, describeRule, fileRules, fileRulesNote, formulaTruth, maximumRules, normalizeRule, normalizeRules, rankRequests, ruleSwatch, scaleColor, withWholeTableRanks } from "./conditional-format-model.js";

const sales = { key: "net_sales", type: "currency" };
const region = { key: "region", type: "text" };
const day = { key: "business_date", type: "date" };
const noContext = new Map();

test("a rule is kept only when it is complete and valid for its column", () => {
	assert.deepEqual(normalizeRule({ id: "a", column: "net_sales", condition: "greater_than", value: " 30,000 ", style: "green" }, "currency"),
		{ id: "a", column: "net_sales", condition: "greater_than", value: "30,000", style: "green" });
	assert.equal(normalizeRule({ column: "net_sales", condition: "greater_than", value: "lots", style: "green" }, "currency"), null, "a number is needed");
	assert.equal(normalizeRule({ column: "net_sales", condition: "between", value: "1", style: "green" }, "currency"), null, "between needs two values");
	assert.equal(normalizeRule({ column: "net_sales", condition: "greater_than", value: "1", style: "purple" }), null, "unknown style");
	assert.equal(normalizeRule({ column: "", condition: "blank", style: "green" }), null, "no column");
	assert.equal(normalizeRule({ column: "x", condition: "drop_table", style: "green" }), null, "unknown condition");
	assert.equal(normalizeRule({ column: "x", condition: "top", count: 0, style: "green" }), null, "top needs a count");
	assert.equal(normalizeRule({ column: "x", condition: "color_scale", scale: "rainbow" }), null, "unknown scale");
	const scale = normalizeRule({ column: "x", condition: "color_scale", scale: "red-green", style: "green", value: "9" });
	assert.deepEqual(Object.keys(scale).sort(), ["column", "condition", "id", "scale"], "a scale keeps only what it uses");
	assert.ok(normalizeRule({ column: "business_date", condition: "greater_than", value: "2026-01-01", style: "yellow" }, "date"));
	assert.equal(normalizeRule({ column: "business_date", condition: "greater_than", value: "soon", style: "yellow" }, "date"), null);
	assert.equal(conditionInputs("between"), 2);
	assert.equal(conditionInputs("blank"), 0);
});

test("the list keeps valid rules in order, up to the maximum", () => {
	const many = Array.from({ length: maximumRules + 5 }, (_, index) => ({ id: `r${index}`, column: "region", condition: "not_blank", style: "green" }));
	const rules = normalizeRules([{ column: "net_sales", condition: "greater_than", value: "x", style: "green" }, ...many], { net_sales: "currency" });
	assert.equal(rules.length, maximumRules);
	assert.equal(rules[0].id, "r0");
	assert.deepEqual(normalizeRules("nonsense"), []);
});

test("highlight rules compare numbers, percentages, dates and text", () => {
	const rules = normalizeRules([
		{ id: "big", column: "net_sales", condition: "greater_than", value: "$30,000", style: "green" },
		{ id: "mid", column: "net_sales", condition: "between", value: "20000", valueTo: "10000", style: "yellow" },
		{ id: "west", column: "region", condition: "text_contains", value: "WEST", style: "light-red" },
		{ id: "late", column: "business_date", condition: "greater_than", value: "2026-10-01", style: "red-text" },
	], { net_sales: "currency", business_date: "date" });
	assert.deepEqual(cellStyle(rules, noContext, sales, 30000.01), { fill: "#c6efce", text: "#006100" });
	assert.deepEqual(cellStyle(rules, noContext, sales, "15000"), { fill: "#ffeb9c", text: "#9c5700" }, "between works with the bounds either way round");
	assert.equal(cellStyle(rules, noContext, sales, 25000), null);
	assert.equal(cellStyle(rules, noContext, sales, null), null, "a blank is not a number");
	assert.equal(cellStyle(rules, noContext, region, "Southwest").fill, "#ffc7ce");
	assert.equal(cellStyle(rules, noContext, region, "Central"), null);
	assert.deepEqual(cellStyle(rules, noContext, day, "2026-10-27"), { fill: "", text: "#c00000" });
	assert.equal(cellStyle(rules, noContext, day, "2026-09-30"), null);
	const labor = normalizeRules([{ id: "p", column: "labor_pct", condition: "greater_than", value: "25%", style: "green" }], { labor_pct: "percent" });
	assert.ok(cellStyle(labor, noContext, { key: "labor_pct", type: "percent" }, 0.3));
	assert.equal(cellStyle(labor, noContext, { key: "labor_pct", type: "percent" }, 0.2), null);
});

test("at least, at most and not equal to include or leave out the value itself", () => {
	const rules = normalizeRules([
		{ id: "floor", column: "net_sales", condition: "greater_than_or_equal", value: "$30,000", style: "green" },
		{ id: "ceiling", column: "net_sales", condition: "less_than_or_equal", value: "10000", style: "light-red" },
	], { net_sales: "currency" });
	assert.equal(cellStyle(rules, noContext, sales, 30000).fill, "#c6efce", "30,000 is at least 30,000");
	assert.equal(cellStyle(rules, noContext, sales, 29999.99), null);
	assert.equal(cellStyle(rules, noContext, sales, 10000).fill, "#ffc7ce", "10,000 is at most 10,000");
	const notWest = normalizeRules([{ id: "n", column: "region", condition: "not_equal_to", value: "west", style: "yellow" }]);
	assert.equal(cellStyle(notWest, noContext, region, "West"), null);
	assert.equal(cellStyle(notWest, noContext, region, "East").fill, "#ffeb9c");
	assert.equal(cellStyle(notWest, noContext, region, ""), null, "a blank is not compared");
	assert.equal(normalizeRule({ column: "net_sales", condition: "less_than_or_equal", value: "lots", style: "green" }, "currency"), null, "the value must be a number");
	assert.equal(describeRule({ condition: "greater_than_or_equal", value: "5" }, "Net sales"), "Net sales at least 5");
	assert.equal(describeRule({ condition: "less_than_or_equal", value: "5" }, "Net sales"), "Net sales at most 5");
	assert.equal(describeRule({ condition: "not_equal_to", value: "West" }, "Region"), "Region not equal to West");
});

test("the first matching rule wins, and equal and blank rules work on text", () => {
	const rules = normalizeRules([
		{ id: "a", column: "region", condition: "equal_to", value: "west", style: "green" },
		{ id: "b", column: "region", condition: "not_blank", style: "yellow" },
		{ id: "c", column: "region", condition: "blank", style: "light-red" },
	]);
	assert.equal(cellStyle(rules, noContext, region, "West").fill, "#c6efce");
	assert.equal(cellStyle(rules, noContext, region, "East").fill, "#ffeb9c");
	assert.equal(cellStyle(rules, noContext, region, " ").fill, "#ffc7ce");
});

test("top, bottom and color scales rank the loaded values", () => {
	const rules = normalizeRules([
		{ id: "top", column: "net_sales", condition: "top", count: 2, style: "green" },
		{ id: "bottom", column: "net_sales", condition: "bottom", count: 1, style: "light-red" },
		{ id: "scale", column: "net_sales", condition: "color_scale", scale: "white-red" },
	]);
	const loaded = [10, 50, null, "40", 20, 50];
	const context = buildRuleContext(rules, () => loaded, () => "currency");
	assert.equal(cellStyle(rules, context, sales, 50).fill, "#c6efce", "ties at the top are all included");
	assert.equal(cellStyle(rules, context, sales, 40).fill, scaleColor(["#ffffff", "#f8696b"], 0.75), "neither top nor bottom, so the scale colors it");
	assert.equal(cellStyle(rules, context, sales, 10).fill, "#ffc7ce");
	assert.equal(cellStyle(rules, context, sales, 30).fill, scaleColor(["#ffffff", "#f8696b"], 0.5), "between the ends the scale blends");
	assert.equal(cellStyle(rules, context, sales, "n/a"), null, "text gets no scale color");
	assert.equal(buildRuleContext(rules, () => [], () => "currency").size, 0, "nothing loaded, nothing ranked");
});

test("scale colors run from the first stop to the last", () => {
	assert.equal(scaleColor(["#000000", "#ffffff"], 0), "#000000");
	assert.equal(scaleColor(["#000000", "#ffffff"], 1), "#ffffff");
	assert.equal(scaleColor(["#f8696b", "#ffeb84", "#63be7b"], 0.5), "#ffeb84");
	assert.equal(scaleColor(["#000000", "#ffffff"], 2), "#ffffff", "clamped");
});

test("rules read as a sentence and show their colors", () => {
	assert.equal(describeRule({ condition: "between", value: "1", valueTo: "5" }, "Net sales"), "Net sales between 1 and 5");
	assert.equal(describeRule({ condition: "top", count: 10 }, "Net sales"), "Top 10 of Net sales");
	assert.equal(describeRule({ condition: "text_contains", value: "west" }, "Region"), 'Region contains "west"');
	assert.deepEqual(ruleSwatch({ condition: "color_scale", scale: "white-green" }), { scale: ["#ffffff", "#63be7b"] });
	assert.deepEqual(ruleSwatch({ condition: "blank", style: "red-text" }), { fill: "", text: "#c00000" });
});

test("ranking rules ask Snowflake and take its answers in place of the loaded rows'", () => {
	const rules = [
		{ id: "s", column: "net_sales", condition: "color_scale", scale: "red-green" },
		{ id: "t", column: "net_sales", condition: "top", count: 5, style: "green" },
		{ id: "b", column: "when", condition: "bottom", count: 3, style: "green" },
		{ id: "e", column: "net_sales", condition: "greater_than", value: "1", style: "green" },
		{ id: "x", column: "local", condition: "top", count: 1, style: "green" },
	];
	const asked = rankRequests(rules, (column) => column !== "local");
	assert.deepEqual(asked.map(({ request }) => request), [{ column: "net_sales", kind: "range" }, { column: "net_sales", kind: "top", count: 5 }, { column: "when", kind: "bottom", count: 3 }]);
	const loaded = new Map([["s", { min: 1, max: 9 }], ["t", { threshold: 7 }], ["b", { threshold: 0 }]]);
	const types = { net_sales: "currency", when: "date" };
	const ranked = withWholeTableRanks(loaded, asked, [{ available: true, low: "2", high: "5000.5" }, { available: false }, { available: true, high: "2026-01-31" }], (key) => types[key]);
	assert.deepEqual(ranked.get("s"), { min: 2, max: 5000.5 });
	assert.deepEqual(ranked.get("t"), { threshold: 7 }, "no answer keeps the loaded rows' rank");
	assert.equal(ranked.get("b").threshold, Date.UTC(2026, 0, 31));
});

test("data bars start at zero, and negative values grow the other way from an axis", async () => {
	const { dataBar } = await import("./conditional-format-model.js");
	assert.deepEqual(dataBar(50, 10, 100), { start: 0, width: 0.5, negative: false, axis: 0 }, "all positive: measured from zero, not from the lowest value");
	assert.deepEqual(dataBar(100, 10, 100), { start: 0, width: 1, negative: false, axis: 0 });
	assert.deepEqual(dataBar(0, -50, 50), { start: 0.5, width: 0, negative: false, axis: 0.5 }, "zero has no bar, but its cell still shows the axis");
	assert.deepEqual(dataBar(-25, -50, 50), { start: 0.25, width: 0.25, negative: true, axis: 0.5 });
	assert.deepEqual(dataBar(50, -50, 50), { start: 0.5, width: 0.5, negative: false, axis: 0.5 });
	assert.deepEqual(dataBar(-10, -10, -2), { start: 0, width: 1, negative: true, axis: 1 }, "all negative: the axis is at the right");
	const outside = dataBar(-50, -10, 90);
	assert.deepEqual([outside.start, outside.width], [0, 0.1], "a value below the lowest stops at the edge, never crossing zero");
	assert.equal(dataBar(5, 0, 0), null);
});

test("icons fall in thirds of the range, at 67% and 33%", async () => {
	const { iconBand } = await import("./conditional-format-model.js");
	assert.deepEqual([100, 67, 66, 33, 32, 0].map((value) => iconBand(value, 0, 100)), ["high", "high", "middle", "middle", "low", "low"]);
	assert.equal(iconBand(5, 5, 5), "high", "every value the same: each at the top");
	assert.equal(iconBand(0.43, 0.1, 1.1), "middle", "exactly on a threshold despite rounding");
});

test("data bars and icons are rules that keep their choices, and show with a highlight", async () => {
	const { cellStyle, describeRule, normalizeRule, ruleSwatch } = await import("./conditional-format-model.js");
	assert.deepEqual(normalizeRule({ id: "b", column: "net", condition: "data_bar", bar: "green" }), { id: "b", column: "net", condition: "data_bar", bar: "green" });
	assert.equal(normalizeRule({ id: "b", column: "net", condition: "data_bar", bar: "plaid" }).bar, "blue", "an unknown colour falls back to the first");
	assert.deepEqual(normalizeRule({ id: "i", column: "net", condition: "icon_set", icons: "shapes", reverse: true }), { id: "i", column: "net", condition: "icon_set", icons: "shapes", reverse: true });
	assert.equal(describeRule({ condition: "data_bar" }, "Net sales"), "Data bars on Net sales");
	assert.equal(describeRule({ condition: "icon_set", icons: "arrows", reverse: true }, "Net sales"), "Arrows on Net sales, reversed");
	assert.equal(ruleSwatch({ condition: "icon_set", icons: "symbols" }).icons.length, 3);
	const column = { key: "net", type: "number" };
	const rules = [
		{ id: "h", column: "net", condition: "greater_than", value: "90", style: "green" },
		{ id: "b", column: "net", condition: "data_bar", bar: "blue" },
		{ id: "i", column: "net", condition: "icon_set", icons: "arrows" },
	];
	const context = new Map([["b", { min: 0, max: 100 }], ["i", { min: 0, max: 100 }]]);
	const high = cellStyle(rules, context, column, "95");
	assert.equal(high.fill, "#c6efce", "the highlight's fill");
	assert.equal(high.bar.width, 0.95);
	assert.deepEqual([high.icon.glyph, high.icon.band], ["▲", "high"]);
	const low = cellStyle(rules, context, column, 10);
	assert.equal(low.fill, "", "no highlight");
	assert.deepEqual([low.icon.name, low.bar.width], ["Down arrow", 0.1]);
	assert.equal(cellStyle([rules[1], rules[2]], context, { key: "net", type: "date" }, "2026-01-01"), null, "no bars or icons on a date column");
	assert.equal(ruleSwatch({ condition: "icon_set", icons: "shapes" }).icons.map((icon) => icon.glyph).join(""), "●▲◆", "shapes differ, not only colors");
	const reversed = cellStyle([{ ...rules[2], reverse: true }], context, column, 10);
	assert.equal(reversed.icon.name, "Up arrow", "reversed: the low band gets the first icon");
	assert.equal(cellStyle(rules, context, column, "n/a"), null, "text has no bar or icon");
});

test("a formula rule keeps its formula and whole-row choice, and formats when true", () => {
	const rule = normalizeRule({ column: "on_hand", condition: "formula", formula: " =[On hand] < [Reorder point] ", style: "light-red", wholeRow: true }, "number");
	assert.deepEqual({ ...rule, id: "" }, { id: "", column: "on_hand", condition: "formula", style: "light-red", formula: "=[On hand] < [Reorder point]", wholeRow: true });
	assert.equal(normalizeRule({ column: "on_hand", condition: "formula", formula: "[On hand] < 5", style: "light-red" }), null, "a formula starts with =");
	assert.equal(normalizeRule({ column: "on_hand", condition: "formula", formula: "=1", style: "nope" }), null);
	assert.match(describeRule(rule, "On hand"), /^=\[On hand\] < \[Reorder point\] · whole row$/);
	const context = new Map();
	context.formulaMatch = (asked, row) => asked.id === rule.id && row === 2;
	const other = { key: "region", type: "text" };
	assert.ok(cellStyle([rule], context, other, "West", 2)?.fill, "a whole-row rule formats every cell of a true row");
	assert.equal(cellStyle([rule], context, other, "West", 1), null);
	assert.equal(cellStyle([{ ...rule, wholeRow: undefined }], context, other, "West", 2), null, "otherwise only its own column");
	assert.equal(cellStyle([rule], new Map(), other, "West", 2), null, "with no evaluator (a pivot) nothing is formatted");
});

test("a formula rule reads TRUE or a non-zero number as true", () => {
	for (const value of [true, 1, -2.5, "TRUE", " true "]) assert.equal(formulaTruth(value), true, String(value));
	for (const value of [false, 0, "", null, undefined, "#DIV/0!", "FALSE", "yes", Number.NaN]) assert.equal(formulaTruth(value), false, String(value));
});

test("a highlighted cell's style names the rule it matched", () => {
	const rules = normalizeRules([{ id: "big", column: "net_sales", condition: "greater_than", value: "1000", style: "green" }], { net_sales: "currency" });
	const style = cellStyle(rules, noContext, sales, 2000);
	assert.equal(style.rule.id, "big");
	assert.equal(describeRule(style.rule, "Net sales"), "Net sales greater than 1000");
	assert.equal(cellStyle(rules, noContext, sales, 10), null);
});

test("a file is sent the rules on its columns, and only names the others", () => {
	const rules = [
		{ id: "1", column: "sales", condition: "less_than", value: "5000", style: "light-red" },
		{ id: "2", column: "pay", condition: "greater_than", value: "90000", style: "green" },
		{ id: "3", column: "sales", condition: "formula", formula: "=[pay] > 90000", style: "green", wholeRow: true },
	];
	assert.deepEqual(fileRules(rules, { columns: ["region", "sales"] }), [
		{ column: "sales", condition: "less_than", value: "5000", style: "light-red" },
		{ column: "pay", condition: "greater_than" },
		{ column: "sales", condition: "formula" },
	], "never a formula, nor what a column left out is compared with");
	const pivot = [{ id: "4", column: "pivot:a", condition: "data_bar", bar: "blue" }, { id: "5", column: "pivot:b", condition: "top", count: 3, style: "green" }];
	assert.deepEqual(fileRules(pivot, { measureOf: (key) => (key === "pivot:a" ? 0 : -1), labelOf: (key) => (key === "pivot:a" ? "Sales" : "Moving average") }), [{ measure: 0, column: "Sales", condition: "data_bar", bar: "blue" }, { column: "Moving average", condition: "top" }]);
	assert.equal(fileRulesNote([], "xlsx"), "");
	assert.match(fileRulesNote(rules, "csv"), /only in an Excel file/);
	assert.match(fileRulesNote(rules, "xlsx"), /as rules of the sheet\. The formula rule is left out/);
	assert.match(fileRulesNote([rules[2]], "xlsx"), /does not carry/);
});
