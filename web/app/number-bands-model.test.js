import test from "node:test";
import assert from "node:assert/strict";
import { bandUnit, niceStep, readBands, suggestedStep, typedText } from "./number-bands-model.js";

const read = (by, start = "", end = "", unit = "$", range = null) => readBands({ by, start, end }, unit, range);

test("bands are read as a person types them", () => {
	assert.deepEqual(read("$5,000", "15000", "150,000"), { bucket: "by5000from15000to150000$" });
	assert.deepEqual(read("5%", "", "50", "%"), { bucket: "by0.05to0.5%" });
	assert.deepEqual(read("0.5", "-2", "", ""), { bucket: "by0.5from-2" });
});

test("what makes no bands is refused, naming its box", () => {
	assert.deepEqual([read("").box, read("0").box, read("abc").box, read("10", "5x").box, read("10", "20", "20").box], ["by", "by", "by", "start", "end"]);
	assert.match(read("5%").error, /needs a number/, "a percentage of money is no step");
	assert.match(read("1", "0", "13500").error, /^That makes about 13,500 bands, more than the 1,000 a pivot takes\. Use \$20 or more, or a Start and an End$/);
	assert.match(read("1", "", "", "$", { low: 0, high: 90000 }).error, /90,000 bands/, "counted from the column's own range too");
	assert.equal(read("100", "", "", "$", { low: 0, high: 90000 }).bucket, "by100$");
});

test("the step suggested is a round one that makes about ten bands", () => {
	assert.equal(suggestedStep(12_000, 71_000), 5000);
	assert.equal(suggestedStep(1, 9), 1, "whole numbers have no half steps");
	assert.equal(suggestedStep(0.21, 0.35), 0.02);
	assert.equal(suggestedStep(5, 5), null);
	assert.equal(niceStep(135), 200);
});

test("bands are written as the column is, and the boxes keep what was chosen", () => {
	assert.deepEqual([bandUnit({ type: "currency" }), bandUnit({ type: "number" }), bandUnit({ type: "number" }, { numberFormat: "percent" }), bandUnit({ type: "number" }, { numberFormat: "custom", code: "$#,##0" })], ["$", "", "%", "$"]);
	assert.deepEqual([typedText(0.05, "%"), typedText(5000, "$"), typedText(null, "$")], ["5%", "5000", ""]);
});
