const test = require("node:test");
const assert = require("node:assert/strict");
const { applyOverlayChanges, calculateFillTarget, parseTabularText, seriesValue, translateFormula, validateMatrix } = require("./range-editing.js");

test("parses rectangular tabular text with quoted tabs and newlines", () => {
	assert.deepEqual(parseTabularText('A\t"B\tC"\r\n1\t"two\nlines"'), [["A", "B\tC"], ["1", "two\nlines"]]);
});

test("translates relative references while preserving absolute references and strings", () => {
	assert.equal(translateFormula('=SUM(A1:$B2)+C$3+$D$4&"A1"', 2, 1), '=SUM(B3:$B4)+D$3+$D$4&"A1"');
	assert.equal(translateFormula("=A1", 0, 0), "=A1");
	assert.throws(() => translateFormula("=A1", -1, 0), /invalid cell reference/);
});

test("validates bounds and cell budgets atomically", () => {
	assert.deepEqual(validateMatrix([[1, 2], [3, 4]], 1, 1, 3, 3), { rows: 2, columns: 2, cells: 4 });
	assert.throws(() => validateMatrix([[1, 2]], 0, 2, 3, 3), /fit inside/);
	assert.throws(() => validateMatrix([Array(101).fill(1)], 0, 0, 200, 200, 100), /limited/);
});

test("applies and reverses mixed value and formula changes atomically", () => {
	const formulas = { a: "=A1" };
	const values = { b: "old" };
	const changes = [
		{ key: "a", previous: { kind: "formula", value: "=A1" }, next: { kind: "value", value: "new" } },
		{ key: "b", previous: { kind: "value", value: "old" }, next: { kind: "formula", value: "=B2" } },
	];
	applyOverlayChanges(formulas, values, changes, "next");
	assert.deepEqual(formulas, { b: "=B2" });
	assert.deepEqual(values, { a: "new" });
	applyOverlayChanges(formulas, values, changes, "previous");
	assert.deepEqual(formulas, { a: "=A1" });
	assert.deepEqual(values, { b: "old" });
});

test("calculates bounded fill geometry in the dominant drag direction", () => {
	const bounds = { startRow: 2, endRow: 3, startColumn: 1, endColumn: 2 };
	assert.deepEqual(calculateFillTarget(bounds, 6, 4), {
		direction: "down",
		fillBounds: { startRow: 4, endRow: 6, startColumn: 1, endColumn: 2 },
		selectionBounds: { startRow: 2, endRow: 6, startColumn: 1, endColumn: 2 },
	});
	assert.equal(calculateFillTarget(bounds, 3, 2), null);
	assert.equal(calculateFillTarget(bounds, 3, 0).direction, "left");
});

test("extends numeric and ISO date series while rejecting ordinary text", () => {
	assert.equal(seriesValue([10, 15], 4), 30);
	assert.equal(seriesValue([10, 15], -1), 5);
	assert.equal(seriesValue(["2026-11-01", "2026-11-03"], 3), "2026-11-07");
	assert.equal(seriesValue(["2026-02-30", "2026-03-01"], 2), null);
	assert.equal(seriesValue(["East", "West"], 2), null);
	assert.equal(seriesValue([1], 2), null);
});
