import test from "node:test";
import assert from "node:assert/strict";
import { buildRuleContext, cellStyle, conditionInputs, describeRule, maximumRules, normalizeRule, normalizeRules, ruleSwatch, scaleColor } from "./conditional-format-model.js";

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
