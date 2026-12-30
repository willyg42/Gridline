import test from "node:test";
import assert from "node:assert/strict";
import { findSpecialCells, isErrorValue, joinFound, matchesKind, specialSummary } from "./go-to-special-model.js";

// A 3 by 3 grid: blanks, a typed value, a formula and an error.
const grid = [
	[{ value: 1 }, { value: "" }, { value: 7, overlay: { kind: "value", value: 7 } }],
	[{ value: null }, { value: "#DIV/0!", overlay: { kind: "formula", value: { expression: "=1/0" } } }, { value: "West" }],
	[{ value: 2, overlay: { kind: "formula", value: { expression: "=1+1" } } }, { value: "", overlay: { kind: "value", value: "" } }, { value: "#N/A" }],
];
const cell = (row, column) => ({ overlay: null, ...grid[row][column] });
const all = { startRow: 0, endRow: 2, startColumn: 0, endColumn: 2 };

test("each kind finds its cells, row by row", () => {
	assert.deepEqual(findSpecialCells("blanks", all, cell).cells, [{ row: 0, column: 1 }, { row: 1, column: 0 }, { row: 2, column: 1 }]);
	assert.deepEqual(findSpecialCells("values", all, cell).cells, [{ row: 0, column: 2 }], "a cell typed blank is a blank, not a value");
	assert.deepEqual(findSpecialCells("formulas", all, cell).cells, [{ row: 1, column: 1 }, { row: 2, column: 0 }]);
	assert.deepEqual(findSpecialCells("errors", all, cell).cells, [{ row: 1, column: 1 }, { row: 2, column: 2 }], "formula errors and source errors alike");
	assert.deepEqual(findSpecialCells("errors", { startRow: 1, endRow: 2, startColumn: 2, endColumn: 2 }, cell).cells, [{ row: 2, column: 2 }], "only within the bounds");
});

test("the search stops at the limit and says so", () => {
	const found = findSpecialCells("blanks", all, cell, 2);
	assert.equal(found.cells.length, 2);
	assert.equal(found.more, true);
	assert.equal(specialSummary("blanks", found, false), "Selected the first 2 blanks in the loaded rows");
	assert.equal(findSpecialCells("blanks", all, cell, 3).more, false, "exactly the limit is not more");
});

test("the summary counts what was selected and where", () => {
	assert.equal(specialSummary("formulas", { cells: [{}], more: false }, true), "Selected 1 formula in the selection");
	assert.equal(specialSummary("values", { cells: [{}, {}], more: false }, false), "Selected 2 typed values in the loaded rows");
	assert.equal(specialSummary("errors", { cells: [], more: false }, false), "No errors in the loaded rows");
	assert.equal(isErrorValue("#VALUE!"), true);
	assert.equal(isErrorValue("#hashtag"), false);
	assert.equal(matchesKind("nope", "", null), false);
});

test("what is found in several areas is put together, up to the same limit", () => {
	const some = (count, more = false) => ({ cells: Array.from({ length: count }, (_, row) => ({ row, column: 0 })), more });
	assert.deepEqual([joinFound(some(2), some(3)).cells.length, joinFound(some(2), some(3)).more], [5, false]);
	const full = joinFound(some(9000), some(9000));
	assert.equal(full.cells.length < 18000, full.more, "past the limit it says there are more");
	assert.equal(joinFound(some(1, true), some(1)).more, true);
});
