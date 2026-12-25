const test = require("node:test");
const assert = require("node:assert/strict");
const { columnIndexToLetters, parseGoToReference } = require("./grid-navigation.js");

test("parses row, cell, absolute cell, and range destinations", () => {
	assert.deepEqual(parseGoToReference("250000"), { startRow: 250000, endRow: 250000, startColumn: null, endColumn: null, normalized: "250000" });
	assert.deepEqual(parseGoToReference("$b$12"), { startRow: 12, endRow: 12, startColumn: 1, endColumn: 1, normalized: "B12" });
	assert.deepEqual(parseGoToReference("F20:A10"), { startRow: 10, endRow: 20, startColumn: 0, endColumn: 5, normalized: "A10:F20" });
});

test("converts wide column indexes and rejects malformed destinations", () => {
	assert.equal(columnIndexToLetters(0), "A");
	assert.equal(columnIndexToLetters(26), "AA");
	assert.throws(() => parseGoToReference("A0"), /Enter a row number/);
	assert.throws(() => parseGoToReference("A1:B2:C3"), /Enter a row number/);
});

test("a column's heading names it for Go to, whatever its case", () => {
	const { columnNamed } = require("./grid-navigation.js");
	assert.equal(columnNamed(" net SALES ", ["Region", "Net sales"]), 1);
	assert.equal(columnNamed("Units", ["Region", "Net sales"]), -1);
	assert.equal(columnNamed("", ["Region"]), -1);
});
