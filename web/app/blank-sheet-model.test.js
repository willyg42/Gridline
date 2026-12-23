import test from "node:test";
import assert from "node:assert/strict";
import { blankSheetPage, blankSheetSource, generalValue, isBlankSheetSource } from "./blank-sheet-model.js";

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
