import test from "node:test";
import assert from "node:assert/strict";
import { workbookFileName } from "./file-names.js";

test("a workbook file name is the first worksheet's name, made safe", () => {
	assert.equal(workbookFileName("Q3 Sales review"), "Q3-Sales-review.gridline");
	assert.equal(workbookFileName("a/b\\c:d"), "abcd.gridline");
	assert.equal(workbookFileName("  "), "Workbook.gridline");
	assert.equal(workbookFileName(undefined), "Workbook.gridline");
	assert.equal(workbookFileName("--x--"), "x.gridline");
});
