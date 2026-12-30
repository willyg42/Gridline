import test from "node:test";
import assert from "node:assert/strict";
import { coordinatesForBinding, localCoordinates, normalizeReference, resolveRange, resolveReference } from "./formula-refs.js";

// A tiny grid: result rows 11-13 loaded, three columns A-C.
const values = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
const columns = [{ key: "a" }, { key: "b" }, { key: "c" }];

function parse(reference) {
	const match = /^\$?([A-Z])\$?(\d+)$/.exec(reference.toUpperCase());
	if (!match) throw new Error("#REF!");
	return { column: match[1].charCodeAt(0) - 65, globalRow: Number(match[2]) };
}

function makeContext(overrides = {}) {
	return {
		parseCellReference: parse,
		pageRowNumbers: [11, 12, 13],
		columnCount: 3,
		rowCount: 3,
		boundRow: (rowId) => [0, 1, 2].findIndex((index) => rowId === `row-${index}`),
		getCellValue: (row, column) => values[row][column],
		...overrides,
	};
}

test("references are normalized by dropping dollar signs and upper-casing", () => {
	assert.equal(normalizeReference("$a$12"), "A12");
	assert.equal(normalizeReference("b3"), "B3");
});

test("a local reference resolves through the loaded row numbers", () => {
	assert.deepEqual(localCoordinates("B12", makeContext()), { row: 1, column: 1 });
	assert.deepEqual(localCoordinates("$C$13", makeContext()), { row: 2, column: 2 });
});

test("a reference outside the loaded rows or columns is #REF!", () => {
	assert.throws(() => localCoordinates("A99", makeContext()), /#REF!/);
	assert.throws(() => localCoordinates("A1", makeContext()), /#REF!/, "row 1 is not loaded");
	assert.throws(() => localCoordinates("D11", makeContext()), /#REF!/, "column D does not exist");
});

test("a binding finds the row by identity and the column by key", () => {
	assert.deepEqual(coordinatesForBinding({ rowId: "row-2", columnKey: "b" }, makeContext(), columns), { row: 2, column: 1 });
	assert.throws(() => coordinatesForBinding({ rowId: "row-9", columnKey: "b" }, makeContext(), columns), /#REF!/);
	assert.throws(() => coordinatesForBinding({ rowId: "row-0", columnKey: "zzz" }, makeContext(), columns), /#REF!/);
});

test("a plain reference reads the loaded cell", () => {
	assert.equal(resolveReference("B12", [], {}, makeContext(), columns), 5);
});

test("a bound reference follows the pinned row even if the grid reordered", () => {
	const context = makeContext({ boundRow: (rowId) => 2 - Number(rowId.slice(4)) });
	const formula = { bindings: { A11: { rowId: "row-0", columnKey: "c" } } };
	assert.equal(resolveReference("A11", [], formula, context, columns), 9, "row-0 is now the last loaded row");
});

test("an error value in a referenced cell propagates", () => {
	const context = makeContext({ getCellValue: () => "#DIV/0!" });
	assert.throws(() => resolveReference("A11", [], {}, context, columns), /#DIV\/0!/);
});

test("ordinary text that merely contains a hash is not an error", () => {
	const context = makeContext({ getCellValue: () => "Order #5" });
	assert.equal(resolveReference("A11", [], {}, context, columns), "Order #5");
});

test("a range reads every cell, in row-major order, whichever corner comes first", () => {
	assert.deepEqual(resolveRange("A11", "B12", [], {}, makeContext(), columns), [1, 2, 4, 5]);
	assert.deepEqual(resolveRange("B12", "A11", [], {}, makeContext(), columns), [1, 2, 4, 5]);
	assert.deepEqual(resolveRange("C13", "C13", [], {}, makeContext(), columns), [9]);
});

test("a bound range reads exactly the pinned cells", () => {
	const formula = { ranges: { "A11:B12": [{ rowId: "row-2", columnKey: "a" }, { rowId: "row-0", columnKey: "c" }] } };
	assert.deepEqual(resolveRange("a11", "$B$12", [], formula, makeContext(), columns), [7, 3]);
});

test("the evaluation stack is passed through to cell reads", () => {
	let seen;
	const context = makeContext({ getCellValue: (row, column, stack) => { seen = stack; return 0; } });
	const stack = ["A1"];
	resolveReference("A11", stack, {}, context, columns);
	assert.equal(seen, stack);
});
