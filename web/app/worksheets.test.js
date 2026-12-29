import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ headingFollowsTab }] = await loadBrowserModules(["./worksheets.js"]);

test("a pivot sheet's made-up heading is renamed with its tab", () => {
	// marketing (round 26): "RESTAURANT_PERFORMANCE pivot" stayed above a tab renamed "Monthly sales".
	const source = { database: "DEMO", schema: "PUBLIC", table: "RESTAURANT_PERFORMANCE" };
	assert.equal(headingFollowsTab({ source, name: "RESTAURANT_PERFORMANCE pivot", pivotSheet: true }, "Pivot"), true, "the name it was made with");
	assert.equal(headingFollowsTab({ source, name: "Monthly sales", pivotSheet: true }, "Monthly sales"), true, "renamed again, it still follows");
	assert.equal(headingFollowsTab({ source, name: "Sales by month", pivotSheet: true }, "Pivot"), false, "a heading named by hand is kept");
	assert.equal(headingFollowsTab({ source, name: "RESTAURANT_PERFORMANCE", pivotSheet: false }, "Worksheet 1"), false, "a table's sheet keeps its table's name");
	assert.equal(headingFollowsTab(null, "Pivot"), false);
});

test("the open sheet's tab is scrolled into view", async (t) => {
	// hr (round 34): with eight sheets, a new one's tab was off screen.
	const [{ renderWorksheetName }, { elements }, { state }] = await loadBrowserModules(["./worksheets.js", "./elements.js", "./state.js"]);
	const strip = elements.sheetTabs;
	const before = { worksheets: state.worksheets, box: strip.getBoundingClientRect, find: strip.querySelector, left: strip.scrollLeft };
	t.after(() => { state.worksheets = before.worksheets; strip.getBoundingClientRect = before.box; strip.querySelector = before.find; strip.scrollLeft = before.left; });
	state.worksheets = [];
	let tab = { left: 700, right: 800, width: 100 };
	strip.getBoundingClientRect = () => ({ left: 30, right: 530, width: 500 });
	strip.querySelector = () => ({ getBoundingClientRect: () => tab });
	const after = (at, from) => { tab = at; strip.scrollLeft = from; renderWorksheetName(); return strip.scrollLeft; };
	assert.equal(after({ left: 700, right: 800, width: 100 }, 0), 270, "past the right edge");
	assert.equal(after({ left: -170, right: -70, width: 100 }, 270), 70, "past the left edge");
	assert.equal(after({ left: 100, right: 200, width: 100 }, 40), 40, "in view, it stays");
});
