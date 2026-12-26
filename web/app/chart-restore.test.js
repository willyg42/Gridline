import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ actions }, { restoreChart }] = await loadBrowserModules(["./actions.js", "./charts.js"]);

// a11y (round 25): deleting a chart could not be undone.
test("Undo puts a deleted chart back at its place, once", (t) => {
	let saved = 0;
	const persist = actions.persistWorkbook;
	actions.persistWorkbook = () => { saved += 1; };
	t.after(() => { actions.persistWorkbook = persist; });
	const sheet = { objects: [{ type: "chart", id: "a" }, { type: "chart", id: "c" }] };
	const chart = { type: "chart", id: "b" };
	assert.equal(restoreChart(sheet, chart, 1), true);
	assert.deepEqual(sheet.objects.map((object) => object.id), ["a", "b", "c"]);
	assert.equal(saved, 1);
	assert.equal(restoreChart(sheet, chart, 1), false, "a second Undo adds no copy");
	assert.equal(sheet.objects.length, 3);
});
