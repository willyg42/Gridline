import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ filterGroupName }] = await loadBrowserModules(["./filters-panel.js"]);

// firstrun (round 31): one filter alone read "Group 1 · All".
test("filters say how they combine only when there is more than one", () => {
	const group = (count, logic = "and") => ({ entries: Array.from({ length: count }, () => ({})), logic });
	const names = (...groups) => groups.map((_, index) => filterGroupName(groups, index));
	assert.deepEqual(names(group(1)), [""]);
	assert.deepEqual(names(group(1, "or")), [""]);
	assert.deepEqual(names(group(2)), ["All of"]);
	assert.deepEqual(names(group(2, "or"), group(1)), ["Group 1 · Any of", "Group 2"]);
});
