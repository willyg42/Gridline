import test from "node:test";
import assert from "node:assert/strict";
import { addsToSelection, areaReference, areasHold, areasOfCells, areasText, cellsIn, columnRuns, lineUp, opensMenu, separated, takeOut } from "./selection-areas.js";

const area = (from, to, startColumn, endColumn = startColumn) => ({ from, to, startColumn, endColumn });
const columns = (start, end = start) => area(1, Infinity, start, end);
const letters = (index) => "ABCDEFGH"[index];

test("a cell taken out of a range leaves the rows above and below it and the cells beside it", () => {
	assert.deepEqual(takeOut([area(1, 5, 0, 2)], area(3, 3, 1)), [area(1, 2, 0, 2), area(3, 3, 0), area(3, 3, 2), area(4, 5, 0, 2)]);
	assert.deepEqual(takeOut([area(1, 1, 0)], area(1, 1, 0)), [], "nothing is left of the cell itself");
	assert.deepEqual(takeOut([columns(1, 3), area(2, 2, 2)], columns(2)), [columns(1), columns(3)], "a column goes from every area it is in");
	assert.equal(takeOut([columns(1), area(2, 2, 3)], area(5, 5, 1)), null, "whole columns have no holes");
	const row = { ...area(4, 4, 0, 3), wholeRows: true };
	assert.deepEqual(takeOut([row], area(4, 4, 3)), [area(4, 4, 0, 2)], "a row with a cell taken out is no longer a whole row");
	assert.deepEqual(takeOut([{ ...row, to: 6 }], { ...row, from: 5, to: 5 }), [row, { ...row, from: 6, to: 6 }]);
});

test("cells in two areas count once", () => {
	const areas = [area(1, 4, 0, 1), area(3, 6, 1, 2)];
	assert.equal(cellsIn(areas), 14);
	assert.equal(separated([area(1, 4, 0), area(2, 3, 0)]).length, 1, "an area inside another adds nothing");
	assert.equal(areasHold(areas, area(5, 5, 2)), true);
	assert.equal(areasHold(areas, area(5, 5, 0)), false);
});

test("areas over the same rows or the same columns line up as one block, others do not", () => {
	assert.deepEqual(lineUp([columns(4), columns(2)]), { columns: [2, 4], rows: [{ from: 1, to: Infinity }] });
	assert.deepEqual(lineUp([area(2, 5, 4), area(2, 5, 0, 1)]), { columns: [0, 1, 4], rows: [{ from: 2, to: 5 }] });
	assert.deepEqual(lineUp([area(8, 9, 0, 1), area(1, 2, 0, 1)]), { columns: [0, 1], rows: [{ from: 1, to: 2 }, { from: 8, to: 9 }] });
	assert.deepEqual(lineUp([area(1, 2, 0), area(3, 4, 0)]), { columns: [0], rows: [{ from: 1, to: 4 }] }, "areas that touch are one stretch");
	assert.equal(lineUp([area(1, 2, 0), area(2, 3, 2)]), null);
	assert.equal(lineUp([columns(0), area(2, 3, 2)]), null);
	assert.equal(lineUp([]), null);
});

test("separate cells become runs down each column", () => {
	assert.deepEqual(areasOfCells([{ row: 3, column: 1 }, { row: 2, column: 1 }, { row: 9, column: 1 }, { row: 2, column: 0 }]), [area(2, 2, 0), area(2, 3, 1), area(9, 9, 1)]);
	assert.deepEqual(columnRuns([0, 1, 4]), [{ from: 0, to: 1 }, { from: 4, to: 4 }]);
});

test("areas are named as a spreadsheet names them", () => {
	assert.equal(areaReference(columns(2), letters), "C:C");
	assert.equal(areaReference({ ...area(5, 6, 0, 3), wholeRows: true }, letters), "5:6");
	assert.equal(areaReference(area(2, 9, 1, 3), letters), "B2:D9");
	assert.equal(areasText([area(1, 1, 0), area(2, 2, 1), area(3, 3, 2)], letters, 2), "A1, B2 and 1 more");
});

test("Ctrl adds to the selection, and on a Mac Command does, where Ctrl+click opens the menu", () => {
	assert.equal(addsToSelection({ ctrlKey: true }, "Win32"), true);
	assert.equal(addsToSelection({}, "Win32"), false);
	assert.equal(addsToSelection({ ctrlKey: true }, "MacIntel"), false);
	assert.equal(addsToSelection({ metaKey: true }, "MacIntel"), true);
	assert.equal(opensMenu({ ctrlKey: true }, "MacIntel"), true);
	assert.equal(opensMenu({ ctrlKey: true }, "Win32"), false);
});
