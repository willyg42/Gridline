import test from "node:test";
import assert from "node:assert/strict";
import { sparkline, sparklineSummary } from "./sparkline-model.js";

test("a line runs through every value, top for the highest, with its high, low and last points", () => {
	const line = sparkline([1, 3, 2], { width: 24, height: 12 });
	assert.equal(line.segments.length, 1);
	assert.deepEqual(line.segments[0].map((point) => point.x), [2, 12, 22]);
	assert.equal(line.high.x, 12);
	assert.equal(line.high.y, 2, "the highest value at the top inset");
	assert.equal(line.low.y, 10, "the lowest at the bottom inset");
	assert.deepEqual(line.last, line.segments[0][2]);
});

test("a missing value breaks the line, and too few values draw nothing", () => {
	const line = sparkline([1, null, 3, 4, "", 2]);
	assert.equal(line.segments.length, 3);
	assert.deepEqual(line.segments.map((segment) => segment.length), [1, 2, 1]);
	assert.equal(sparkline([5, null]), null);
	assert.equal(sparkline([]), null);
	assert.equal(sparkline([null, "x"], { kind: "column" }), null);
});

test("equal values make a flat line across the middle, with no high or low", () => {
	const line = sparkline([4, 4, 4], { height: 20 });
	assert.ok(line.segments[0].every((point) => point.y === 10));
	assert.equal(line.high, null);
	assert.equal(line.low, null);
	assert.ok(!sparkline([4, 4], { kind: "column" }).bars.some((bar) => bar.high || bar.low));
});

test("columns stand on zero, negatives hang below it", () => {
	const chart = sparkline([2, -2, null, 4], { kind: "column", width: 40, height: 22 });
	assert.equal(chart.bars.length, 3, "a missing value has no bar");
	const [up, down, tall] = chart.bars;
	assert.ok(up.y + up.height <= chart.zero + 0.05 && !up.negative);
	assert.ok(down.negative && Math.abs(down.y - chart.zero) < 0.05);
	assert.ok(tall.high && down.low);
	assert.ok(tall.height > up.height);
	const positive = sparkline([1, 2], { kind: "column", height: 20 });
	assert.equal(positive.zero, 18, "with no negatives the zero line is at the bottom");
});

test("the summary names the first, last, high and low values and their columns", () => {
	assert.equal(sparklineSummary([3, null, 9, 1], ["Jan", "Feb", "Mar", "Apr"], (value) => `$${value}`), "From $3 (Jan) to $1 (Apr); high $9 (Mar), low $1 (Apr)");
	assert.equal(sparklineSummary([null, 5], ["A", "B"]), "B: 5");
	assert.equal(sparklineSummary([], []), "No values to chart");
	assert.equal(sparklineSummary([4, 4, 4], ["Jan", "Feb", "Mar"]), "Level at 4 from Jan to Mar");
});
