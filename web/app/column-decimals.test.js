import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ columnDecimals, decimalsOf, evenDecimals, forgetColumnDecimals, mostEvenDecimals }, { formatNumericValue }, { state }] = await loadBrowserModules(["./column-decimals.js", "./format.js", "./state.js"]);

test("a number's decimals are those it needs, as text or as a number", () => {
	assert.deepEqual(["0.920", "0.92", "7", "7.000", "-1.5", 0.9, 1, 1.000007, 0.1 + 0.2, 1.2e-7, "", null, "R2"].map(decimalsOf), [2, 2, 0, 0, 1, 1, 0, 6, 1, 8, 0, 0, 0]);
	assert.equal(evenDecimals([1, 1.000007, 0.92]), 6);
	assert.equal(evenDecimals([1, 0.123456789]), 0, "a long decimal does not claim its precision for the rest");
});

// hr (round 32): 0.9 and 1 stood beside 0.92.
test("the numbers of a column on Automatic show the same decimals, and none is rounded for it", (t) => {
	const kept = { page: state.page, source: state.source };
	t.after(() => { Object.assign(state, kept); forgetColumnDecimals(); });
	const calculated = { key: "ratio", type: "number", calculated: true, expression: "=[A]/[B]" };
	const plain = { key: "rate", type: "number" };
	const load = (...rows) => { state.page = { rows: rows.map(([ratio, rate]) => ({ ratio, rate })) }; };
	const shown = (column, value) => formatNumericValue(value, "number", undefined, Boolean(column.calculated), columnDecimals(column));
	state.source = "DB.S.T";
	load([0.9, "0.9"], [1, "1"], [0.9178, "0.925"]);
	assert.deepEqual([0.9, 1, 0.9178].map((value) => shown(calculated, value)), ["0.90", "1.00", "0.92"]);
	assert.deepEqual(["0.9", "1", "0.925", "0.12345"].map((value) => shown(plain, value)), ["0.900", "1.000", "0.925", "0.12345"], "a typed value with more keeps them");
	load([1, "1"], [2, "2"]);
	assert.deepEqual([shown(calculated, 1), shown(plain, "1")], ["1.00", "1.000"], "rows scrolled to later read alike");
	load([1, "1"]);
	state.source = "DB.S.OTHER";
	forgetColumnDecimals();
	assert.deepEqual([shown(calculated, 1), shown(plain, "1")], ["1", "1"], "whole numbers stay whole");
	assert.equal(columnDecimals({ key: "rate", type: "currency" }), 0, "money and percentages have their own places");
});

test("a floating-point number keeps to its reliable digits when lined up", () => {
	assert.equal(formatNumericValue(0.1 + 0.2, "number", undefined, false, 3), "0.300");
	assert.equal(formatNumericValue(1.000007, "number", undefined, false, 6), "1.000007");
	assert.equal(formatNumericValue(1, "number", undefined, false, 6), "1.000000");
	assert.equal(formatNumericValue(2.345, "number", 1, false, 3), "2.3", "chosen decimals win");
});

test("the shared decimals are the most any number needs, whatever the order", () => {
	const most = (values) => Math.max(...values.map(decimalsOf));
	for (let round = 0; round < 200; round += 1) {
		const values = Array.from({ length: 20 }, (_, at) => Math.round((Math.sin(round * 31 + at) * 10 ** (at % 9)) * 10 ** (round % 7)) / 10 ** (round % 7));
		assert.equal(evenDecimals(values), most(values) > mostEvenDecimals ? 0 : most(values), values.join(" "));
		assert.equal(evenDecimals([...values].reverse()), evenDecimals(values));
	}
	assert.equal(evenDecimals([1.005, 2, 0.1 + 0.2, NaN, -0.25]), 3);
});
