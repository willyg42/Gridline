import test from "node:test";
import assert from "node:assert/strict";
import {
	cellCount, clampIndex, positiveModulo, rangeReference, selectionBoundsFor, shiftedRows, sourceCoordinateForFill, visibleRowIndex,
} from "./selection.js";

const cellSelection = (anchorRow, anchorColumn, focusRow, focusColumn, mode = "cells") => ({ anchorRow, anchorColumn, focusRow, focusColumn, mode });

test("clampIndex keeps indexes inside the grid, even an empty one", () => {
	assert.equal(clampIndex(-3, 10), 0);
	assert.equal(clampIndex(4, 10), 4);
	assert.equal(clampIndex(99, 10), 9);
	assert.equal(clampIndex(5, 0), 0);
});

test("bounds are ordered regardless of the drag direction", () => {
	assert.deepEqual(selectionBoundsFor(cellSelection(5, 4, 2, 1), 20, 8), { startRow: 2, endRow: 5, startColumn: 1, endColumn: 4 });
	assert.deepEqual(selectionBoundsFor(cellSelection(2, 1, 5, 4), 20, 8), { startRow: 2, endRow: 5, startColumn: 1, endColumn: 4 });
});

test("bounds are clamped to the loaded rows and columns", () => {
	assert.deepEqual(selectionBoundsFor(cellSelection(0, 0, 50, 50), 10, 4), { startRow: 0, endRow: 9, startColumn: 0, endColumn: 3 });
});

test("row selections span every column, column selections every row, and all selections both", () => {
	assert.deepEqual(selectionBoundsFor(cellSelection(3, 2, 5, 2, "rows"), 20, 8), { startRow: 3, endRow: 5, startColumn: 0, endColumn: 7 });
	assert.deepEqual(selectionBoundsFor(cellSelection(3, 2, 3, 4, "columns"), 20, 8), { startRow: 0, endRow: 19, startColumn: 2, endColumn: 4 });
	assert.deepEqual(selectionBoundsFor(cellSelection(3, 2, 3, 4, "all"), 20, 8), { startRow: 0, endRow: 19, startColumn: 0, endColumn: 7 });
});

test("an empty grid still yields valid bounds", () => {
	assert.deepEqual(selectionBoundsFor(cellSelection(0, 0, 0, 0, "all"), 0, 0), { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 });
});

test("cell counts include both ends", () => {
	assert.equal(cellCount({ startRow: 2, endRow: 4, startColumn: 1, endColumn: 2 }), 6);
	assert.equal(cellCount({ startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }), 1);
});

test("shifting rows moves the selection and keeps it in range", () => {
	assert.deepEqual(shiftedRows({ anchorRow: 5, focusRow: 8 }, -3, 20), { anchorRow: 2, focusRow: 5 });
	assert.deepEqual(shiftedRows({ anchorRow: 1, focusRow: 2 }, -10, 20), { anchorRow: 0, focusRow: 0 });
	assert.deepEqual(shiftedRows({ anchorRow: 18, focusRow: 19 }, 10, 20), { anchorRow: 19, focusRow: 19 });
});

test("range references collapse a single cell", () => {
	const letters = (index) => String.fromCharCode(65 + index);
	const rowNumber = (row) => row + 1;
	assert.equal(rangeReference({ startRow: 4, endRow: 4, startColumn: 2, endColumn: 2 }, letters, rowNumber), "C5");
	assert.equal(rangeReference({ startRow: 0, endRow: 8, startColumn: 0, endColumn: 3 }, letters, rowNumber), "A1:D9");
});

test("the first visible row accounts for the sticky header and clamps to the loaded rows", () => {
	const base = { rowCount: 100, headerHeight: 38, rowHeight: 43 };
	assert.equal(visibleRowIndex({ ...base, scrollTop: 0 }), 0);
	assert.equal(visibleRowIndex({ ...base, scrollTop: 43 * 10 }), 10);
	assert.equal(visibleRowIndex({ ...base, scrollTop: 43 * 10 - 1 }), 9, "the header stays put, so only rows count");
	assert.equal(visibleRowIndex({ ...base, scrollTop: 1_000_000 }), 99);
	assert.equal(visibleRowIndex({ ...base, rowCount: 0, scrollTop: 500 }), 0);
});

test("positive modulo never goes negative", () => {
	assert.equal(positiveModulo(-1, 3), 2);
	assert.equal(positiveModulo(7, 3), 1);
	assert.equal(positiveModulo(-6, 3), 0);
});

test("filling down repeats the source rows in a loop", () => {
	const source = { startRow: 2, endRow: 4, startColumn: 1, endColumn: 2 };
	assert.deepEqual(sourceCoordinateForFill(source, "down", 5, 2), { row: 2, column: 2 });
	assert.deepEqual(sourceCoordinateForFill(source, "down", 7, 1), { row: 4, column: 1 });
	assert.deepEqual(sourceCoordinateForFill(source, "up", 1, 1), { row: 4, column: 1 }, "filling up wraps backwards");
	assert.deepEqual(sourceCoordinateForFill(source, "up", -1, 2), { row: 2, column: 2 });
});

test("filling sideways repeats the source columns in a loop", () => {
	const source = { startRow: 2, endRow: 4, startColumn: 1, endColumn: 2 };
	assert.deepEqual(sourceCoordinateForFill(source, "right", 3, 3), { row: 3, column: 1 });
	assert.deepEqual(sourceCoordinateForFill(source, "right", 3, 4), { row: 3, column: 2 });
	assert.deepEqual(sourceCoordinateForFill(source, "left", 3, 0), { row: 3, column: 2 });
});
