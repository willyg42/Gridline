import test from "node:test";
import assert from "node:assert/strict";
import { nextRegion } from "./regions-model.js";

test("F6 goes round the page's regions in order, and Shift+F6 back", () => {
	const shown = ["toolbar", "formula", "grid", "tabs", "status"];
	assert.equal(nextRegion("grid", shown), "tabs", "no side panel open: past it");
	assert.equal(nextRegion("status", shown), "toolbar", "round to the start");
	assert.equal(nextRegion("toolbar", shown, true), "status", "Shift+F6 goes back");
	assert.equal(nextRegion("grid", [...shown, "panel"]), "panel", "an open side panel comes after the grid");
	assert.equal(nextRegion("", shown), "grid", "from outside every region, the grid");
	assert.equal(nextRegion("", ["toolbar"]), "toolbar");
	assert.equal(nextRegion("grid", []), "");
});

test("F6 also reaches the app header first and the charts after the grid", () => {
	const shown = ["header", "toolbar", "formula", "grid", "charts", "tabs", "status"];
	assert.equal(nextRegion("status", shown), "header", "round to the header");
	assert.equal(nextRegion("header", shown), "toolbar");
	assert.equal(nextRegion("grid", shown), "charts", "the charts under the grid");
	assert.equal(nextRegion("charts", shown), "tabs");
	assert.equal(nextRegion("toolbar", shown, true), "header", "Shift+F6 back to the header");
	assert.equal(nextRegion("", shown), "grid", "still the grid from outside every region");
});

test("F6 reaches the table picker in the grid's place, and an out-of-date pivot's Update", () => {
	const picking = ["header", "picker", "tabs", "status"];
	assert.equal(nextRegion("header", picking), "picker");
	assert.equal(nextRegion("tabs", picking, true), "picker");
	assert.equal(nextRegion("", picking), "picker", "from outside every region, the picker");
	const stale = ["header", "toolbar", "update", "formula", "grid", "tabs"];
	assert.equal(nextRegion("toolbar", stale), "update");
	assert.equal(nextRegion("formula", stale, true), "update");
});

test("F6 from a control between two regions goes to the one below, Shift+F6 to the one above", () => {
	const shown = ["header", "toolbar", "formula", "grid", "tabs"];
	assert.equal(nextRegion("header", shown, false, true), "toolbar", "from Details in the figures line");
	assert.equal(nextRegion("header", shown, true, true), "header");
	assert.equal(nextRegion("tabs", shown, false, true), "header", "past the last one, round to the first");
});
