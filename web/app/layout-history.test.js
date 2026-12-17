import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, history, edits] = await loadBrowserModules(["./state.js", "./layout-history.js", "./cell-edits.js"]);

function setUp() {
	const calls = [];
	fakeActions({ restoreColumnLayout: (snapshot) => calls.push(["restore", snapshot]), persistWorkbook: () => {}, render: () => {}, showToast: (message) => calls.push(["toast", message]) });
	Object.assign(state, { columnLayout: { order: ["a", "b", "c"], hidden: [], pinned: [], widths: {} }, editUndo: [], editRedo: [], formulaValueCache: new Map() });
	return calls;
}

test("a layout change is recorded as a copy, and an unchanged layout is not", () => {
	setUp();
	const before = history.layoutSnapshot(state.columnLayout);
	assert.equal(history.recordLayoutChange(before), false);
	state.columnLayout.order = ["b", "a", "c"];
	state.columnLayout.widths.a = 200;
	assert.equal(history.recordLayoutChange(before), true);
	const action = state.editUndo.at(-1);
	assert.equal(action.domain, "layout");
	assert.deepEqual(action.previous.order, ["a", "b", "c"]);
	assert.deepEqual(action.next.widths, { a: 200 });
	state.columnLayout.order.push("z");
	assert.deepEqual(action.next.order, ["b", "a", "c"], "later edits must not change what was recorded");
});

test("undo and redo hand the stored layout to the grid", () => {
	const calls = setUp();
	const before = history.layoutSnapshot(state.columnLayout);
	state.columnLayout.hidden = ["b"];
	history.recordLayoutChange(before);
	edits.undoEdit();
	assert.deepEqual(calls.find((call) => call[0] === "restore")[1].hidden, []);
	assert.equal(state.editRedo.length, 1);
	edits.redoEdit();
	assert.deepEqual(calls.filter((call) => call[0] === "restore")[1][1].hidden, ["b"]);
	assert.equal(state.editUndo.length, 1);
});
