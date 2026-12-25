import assert from "node:assert/strict";
import test from "node:test";
import { adjacentSheet, pageTitle, sheetStep, tabMove } from "./sheet-tab-keys.js";

test("arrows move along the sheet tabs and wrap; Home and End go to the ends", () => {
	assert.equal(tabMove("ArrowRight", 0, 3), 1);
	assert.equal(tabMove("ArrowRight", 2, 3), 0);
	assert.equal(tabMove("ArrowLeft", 0, 3), 2);
	assert.equal(tabMove("Home", 2, 3), 0);
	assert.equal(tabMove("End", 0, 3), 2);
	assert.equal(tabMove("Enter", 0, 3), null, "Enter opens the tab, as a click does");
	assert.equal(tabMove("ArrowRight", 0, 0), null);
});

test("Ctrl+Page Down and Up open the next and previous sheet, and stop at the ends", () => {
	assert.equal(sheetStep({ key: "PageDown", ctrlKey: true }), 1);
	assert.equal(sheetStep({ key: "PageUp", ctrlKey: true, shiftKey: true }), -1, "with Shift too");
	assert.equal(sheetStep({ key: "PageDown" }), 0, "Page Down alone moves the grid a screen");
	assert.equal(sheetStep({ key: "PageDown", ctrlKey: true, altKey: true }), 0);
	const sheets = [{ id: "a" }, { id: "b" }, { id: "c" }];
	assert.equal(adjacentSheet(sheets, "b", 1), "c");
	assert.equal(adjacentSheet(sheets, "b", -1), "a");
	assert.equal(adjacentSheet(sheets, "c", 1), "", "the last stays last");
	assert.equal(adjacentSheet(sheets, "missing", 1), "");
});

test("the browser title names the open sheet and the saved workbook", () => {
	assert.equal(pageTitle("Pivot", "Weekly pack"), "Pivot - Weekly pack - Gridline");
	assert.equal(pageTitle("Worksheet 1"), "Worksheet 1 - Gridline");
	assert.equal(pageTitle("", ""), "Gridline");
});
