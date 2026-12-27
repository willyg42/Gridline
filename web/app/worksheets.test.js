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
