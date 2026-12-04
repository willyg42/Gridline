import test from "node:test";
import assert from "node:assert/strict";
import { registerActions } from "./actions.js";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { sortPivotRows }] = await loadBrowserModules(["./state.js", "./pivot-grid.js"]);

function setUp(rowRule) {
	const calls = fakeActions();
	registerActions({ loadPivot: () => calls.push(["loadPivot"]) });
	state.pivot = { rows: ["a"], columns: ["b"], measures: [{ function: "count", column: "" }, { function: "sum", column: "n" }], rowRule };
	state.pivotResult = { leaf: { rows: [] } };
	return calls;
}

test("sorting by a total ranks the rows, saves the workbook and reloads the pivot", () => {
	const calls = setUp(undefined);
	sortPivotRows(1);
	assert.deepEqual(state.pivot.rowRule, { measureIndex: 1, direction: "desc", limit: 0, operator: "", value: 0 });
	assert.equal(state.pivotResult, null, "the old result is dropped while the new order loads");
	assert.deepEqual(calls.map((call) => call[0]), ["persistWorkbook", "loadPivot"]);
	assert.deepEqual(state.pivot.rows, ["a"], "the rest of the pivot is unchanged");
});

test("sorting the same total again flips it, and a third time clears the ranking", () => {
	setUp({ measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 });
	sortPivotRows(0);
	assert.equal(state.pivot.rowRule.direction, "asc");
	sortPivotRows(0);
	assert.equal(state.pivot.rowRule, null);
});

test("a header with no value to rank is ignored", () => {
	const calls = setUp(undefined);
	sortPivotRows(-1);
	assert.equal(state.pivot.rowRule, undefined);
	assert.deepEqual(calls, []);
});
