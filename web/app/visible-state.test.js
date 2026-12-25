import test from "node:test";
import assert from "node:assert/strict";
import { sortChips } from "./sort-model.js";
import { hiddenRuns } from "./column-layout.js";

const label = (key) => ({ region: "Region", sales: "Net sales" }[key] || key);

test("one sort key is a plain chip, several are numbered", () => {
	assert.deepEqual(sortChips({ sort: "", direction: "asc", thenBy: [] }, label), []);
	const one = sortChips({ sort: "region", direction: "asc", thenBy: [] }, label);
	assert.equal(one[0].text, "Region ↑");
	const two = sortChips({ sort: "region", direction: "asc", thenBy: [{ column: "sales", direction: "desc" }] }, label);
	assert.deepEqual(two.map((chip) => chip.text), ["1. Region ↑", "2. Net sales ↓"]);
	assert.match(two[1].title, /descending, after the first key/);
	assert.deepEqual(two.map((chip) => chip.spoken), ["1. Region, ascending", "2. Net sales, descending"], "the arrows read as words");
});

test("hidden columns are found before the shown column that follows them, and at the end", () => {
	const layout = { order: ["a", "b", "c", "d", "e", "f"], hidden: ["b", "c", "f"] };
	const runs = hiddenRuns(layout, ["a", "d", "e"]);
	assert.deepEqual([...runs.before], [["d", ["b", "c"]]]);
	assert.deepEqual(runs.after, ["f"]);
	assert.deepEqual(hiddenRuns({ order: ["a", "b"], hidden: [] }, ["a", "b"]), { before: new Map(), after: [] });
	// A column neither shown nor hidden (not returned yet) does not break a run.
	assert.deepEqual([...hiddenRuns({ order: ["x", "a", "b"], hidden: ["x"] }, ["b"]).before], [["b", ["x"]]]);
});
