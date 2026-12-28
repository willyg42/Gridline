import test from "node:test";
import assert from "node:assert/strict";
import { blankSheetPage, blankSheetSize, blankSheetSource, columnLetter, generalValue, isBlankSheetSource, lastUsedCell, maximumBlankSheetColumns, maximumBlankSheetRows, placeOf, sizeOfSheet } from "./blank-sheet-model.js";

test("a blank sheet is columns A to Z over a thousand empty rows, each known by its number", () => {
	const page = blankSheetPage();
	assert.equal(page.columns.length, 26);
	assert.deepEqual([page.columns[0].key, page.columns[25].key], ["A", "Z"]);
	assert.ok(page.columns.every((column) => column.type === "general" && column.sortable === false));
	assert.equal(page.rows.length, 1000);
	assert.deepEqual([page.rowIds[0], page.rowIds[999]], ["sheet:1", "sheet:1000"]);
	assert.equal(page.source.identifier, blankSheetSource);
	assert.ok(isBlankSheetSource(blankSheetSource) && !isBlankSheetSource("DEMO.PUBLIC.T"));
});

test("typed text is a number when it reads as one, as in a cell", () => {
	assert.equal(generalValue("1,250"), 1250);
	assert.equal(generalValue("$1,250.50"), 1250.5);
	assert.equal(generalValue("(40)"), -40);
	assert.equal(generalValue("30%"), 0.3);
	assert.equal(generalValue("-$5"), -5);
	assert.equal(generalValue("Central"), "Central");
	assert.equal(generalValue("1,25"), "1,25", "a comma not before three digits is text");
	assert.equal(generalValue("2026-01-01"), "2026-01-01");
	assert.equal(generalValue(""), "");
});

// scale (round 33): 10,000 rows could be copied and a blank sheet had 1,000.
test("a blank sheet is as long and as wide as its cells need, with rows to spare", () => {
	const at = (row, letter) => `sheet:${row}\u001f${letter}`;
	assert.deepEqual(blankSheetSize([at(3, "B")]), { rows: 1000, columns: 26 });
	assert.deepEqual(blankSheetSize([at(10_001, "J")]), { rows: 10_101, columns: 26 });
	assert.deepEqual(blankSheetSize([at(5, "AC"), "\u001ecolumn\u001fB"]), { rows: 1000, columns: 29 });
	assert.deepEqual(blankSheetSize([at(900_000, "ZZ")]), { rows: maximumBlankSheetRows, columns: maximumBlankSheetColumns });
	assert.deepEqual(sizeOfSheet({ values: { [at(2, "A")]: 1 }, notes: { [at(2000, "A")]: {} } }), { rows: 2100, columns: 26 });
	assert.deepEqual([25, 26, 51, 52, 701].map(columnLetter), ["Z", "AA", "AZ", "BA", "ZZ"]);
	for (const index of [0, 25, 26, 300, 701]) assert.deepEqual(placeOf(at(7, columnLetter(index))), { row: 7, column: index });
	const page = blankSheetPage({ rows: 2100, columns: 28 });
	assert.deepEqual([page.rows.length, page.rowIds.at(-1), page.columns.at(-1).key, page.approximateRows], [2100, "sheet:2100", "AB", 2100]);
});

test("a blank sheet's last cell is the last with something in it", () => {
	const at = (row, letter) => `sheet:${row}\u001f${letter}`;
	assert.deepEqual(lastUsedCell({ values: { [at(9, "B")]: 0, [at(500, "D")]: "" }, formulas: { [at(4, "C")]: {} } }), { row: 9, column: 2 });
	assert.deepEqual(lastUsedCell({}), { row: 0, column: -1 });
});
