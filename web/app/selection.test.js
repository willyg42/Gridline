import test from "node:test";
import assert from "node:assert/strict";
import {
	activeCellOf, cellCount, clampIndex, positiveModulo, rangeReference, selectionBoundsFor, sourceCoordinateForFill, visibleRowIndex, activeRowLoaded, activeRowNumber, placeSelection, rowSpan, selectionEnds,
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

test("a selection keeps its rows of the whole result as other rows load around it", () => {
	const range = cellSelection(1, 4, 3, 4);
	const ends = selectionEnds(range, [5, 6, 7, 8]);
	assert.deepEqual(ends, { anchor: 6, focus: 8 });
	assert.deepEqual(placeSelection(range, ends, [3, 4, 5, 6, 7, 8]), cellSelection(3, 4, 5, 4), "all of it loaded: no span");
	const partly = placeSelection(range, ends, [8, 9, 10]);
	assert.deepEqual(rowSpan(partly), { from: 6, to: 8, anchor: 6, focus: 8 });
	assert.equal(activeRowLoaded(partly, [8, 9, 10]), false);
	assert.equal(activeRowNumber(partly, [8, 9, 10]), 6);
	const gone = placeSelection(partly, selectionEnds(partly, [8, 9, 10]), [100, 101]);
	assert.deepEqual(selectionBoundsFor(gone, 2, 8, [100, 101]), { startRow: 0, endRow: -1, startColumn: 4, endColumn: 4 }, "none of its rows are among these");
	assert.deepEqual(placeSelection(gone, selectionEnds(gone, [100, 101]), [5, 6, 7, 8]), range, "and back again");
	const column = placeSelection(cellSelection(3, 2, 0, 2, "columns"), { anchor: 5, focus: 5 }, [90, 91]);
	assert.equal(rowSpan(column), null, "a whole column covers every row");
	assert.equal(activeRowLoaded(column, [90, 91]), false, "but its active cell is a cell like any other");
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

test("a selection that runs past the loaded rows paints the loaded part of its span", async () => {
	const { spanRows, spanSelection } = await import("./selection.js");
	const numbers = [501, 502, 503, 504, 505];
	assert.deepEqual(spanRows({ from: 2, to: 1_000_000 }, numbers), { startRow: 0, endRow: 4 });
	assert.deepEqual(spanRows({ from: 503, to: 1_000_000 }, numbers), { startRow: 2, endRow: 4 });
	assert.deepEqual(spanRows({ from: 1, to: 502 }, numbers), { startRow: 0, endRow: 1 });
	assert.deepEqual(spanRows({ from: 900, to: 1_000 }, numbers), { startRow: 5, endRow: 4 }, "none loaded: no rows");
	assert.deepEqual(spanRows({ from: 1, to: 9 }, numbers), { startRow: 0, endRow: -1 });
	const before = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	const down = spanSelection(before, 2, 1_000_000, 5, [999_998, 999_999, 1_000_000]);
	assert.deepEqual(down, { mode: "cells", anchorRow: 0, anchorColumn: 2, focusRow: 2, focusColumn: 5, span: { from: 2, to: 1_000_000, anchor: 2, focus: 1_000_000 } });
	const up = spanSelection(before, 900, 1, 2, [1, 2, 3]);
	assert.deepEqual(up.span, { from: 1, to: 900, anchor: 900, focus: 1 });
	assert.equal(up.focusRow, 0);
	assert.deepEqual(selectionBoundsFor(down, 3, 8, [999_998, 999_999, 1_000_000]), { startRow: 0, endRow: 2, startColumn: 2, endColumn: 5 });
});

test("the active cell of a range is where it began, loaded or not; whole rows keep their focus", () => {
	assert.deepEqual(activeCellOf(cellSelection(0, 5, 2, 5)), { row: 0, column: 5 });
	assert.deepEqual(activeCellOf(cellSelection(4, 7, 4, 0, "rows")), { row: 4, column: 0 });
});
