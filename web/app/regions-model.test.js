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
