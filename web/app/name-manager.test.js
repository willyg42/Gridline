import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, names] = await loadBrowserModules(["./state.js", "./elements.js", "./name-manager.js"]);

test("the name box selects whole columns, as a formula names them", async () => {
	fakeActions();
	Object.assign(state, { names: [], pivotResult: null, source: "DB.S.T", exactCount: null, pageRowNumbers: [1, 2], pageSize: 100, selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 } });
	state.page = { columns: ["a", "b", "c", "d"].map((key) => ({ key, label: key, width: 100 })), rows: [{}, {}], rowIds: ["1", "2"] };
	elements.grid.focus = () => {};
	assert.equal(await names.nameBoxEntry("c:c"), true);
	assert.deepEqual([state.selection.mode, state.selection.anchorColumn, state.selection.focusColumn], ["columns", 2, 2]);
	await names.nameBoxEntry("$B:$D");
	assert.deepEqual([state.selection.mode, state.selection.anchorColumn, state.selection.focusColumn], ["columns", 1, 3]);
	await assert.rejects(names.nameBoxEntry("Z:Z"), /columns this worksheet does not show/);
	assert.equal(await names.goToColumns("C3"), false);
	assert.deepEqual(state.names, [], "and names nothing");
});
