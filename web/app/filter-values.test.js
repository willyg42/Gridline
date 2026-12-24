import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [values] = await loadBrowserModules(["./filter-values.js"]);

test("Enter after a search keeps the values it lists when none is ticked", () => {
	values.resetPickedValues();
	values.renderValueList([{ value: "Southeast", count: 10 }], "text", "Southeast");
	assert.equal(values.pickSearchMatches("Southeast"), true);
	assert.deepEqual(values.pickedValues(), ["Southeast"]);
	// Values already ticked are what the person chose: Enter keeps them alone.
	values.resetPickedValues(["West"]);
	values.renderValueList([{ value: "Southeast", count: 10 }], "text", "South");
	assert.equal(values.pickSearchMatches("South"), false);
	assert.deepEqual(values.pickedValues(), ["West"]);
	// Only once the list of the search typed has come back, and only with a search.
	values.resetPickedValues();
	values.renderValueList([{ value: "Southeast", count: 10 }, { value: "Southwest", count: 4 }], "text", "South");
	assert.equal(values.pickSearchMatches("Southe"), false, "the list is still for an earlier search");
	assert.equal(values.pickSearchMatches(""), false, "no search, nothing ticked by Enter");
	assert.equal(values.pickSearchMatches(" South "), true);
	assert.deepEqual(values.pickedValues(), ["Southeast", "Southwest"]);
});
