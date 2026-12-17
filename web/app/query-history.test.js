import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, history, edits] = await loadBrowserModules(["./state.js", "./elements.js", "./query-history.js", "./cell-edits.js"]);

function setUp() {
	const calls = [];
	fakeActions({ resetPaging: (message, options) => calls.push([message, options]), persistWorkbook: () => {}, render: () => {}, showToast: (message) => calls.push(["toast", message]) });
	Object.assign(state, { sort: "", direction: "asc", thenBy: [], search: "", filters: [], editUndo: [], editRedo: [], queryBaseline: null, formulaValueCache: new Map() });
	elements.search = { value: "" };
	return calls;
}

test("a change of sort, filter or search is recorded against what was loaded", () => {
	setUp();
	assert.equal(history.recordQueryChange(), false, "with no loaded query there is nothing to step back to");
	history.rememberLoadedQuery(state);
	state.sort = "region";
	assert.equal(history.recordQueryChange(), true);
	assert.equal(state.editUndo.at(-1).label, "Sort");
	assert.equal(state.editUndo.at(-1).previous.sort, "");
	state.filters = [{ column: "region", operator: "equals", value: "West" }];
	history.recordQueryChange();
	assert.equal(state.editUndo.at(-1).label, "Filter");
	assert.equal(history.recordQueryChange(), false, "nothing changed since");
	state.search = "x";
	state.sort = "";
	history.recordQueryChange();
	assert.equal(state.editUndo.at(-1).label, "Query change");
});

test("undo and redo restore the earlier definition and reload the rows without recording again", () => {
	const calls = setUp();
	history.rememberLoadedQuery(state);
	state.sort = "region";
	state.direction = "desc";
	history.recordQueryChange();
	edits.undoEdit();
	assert.equal(state.sort, "");
	assert.equal(state.direction, "asc");
	assert.equal(state.editRedo.length, 1);
	const reload = calls.find((call) => Array.isArray(call) && call[1]?.recordHistory === false);
	assert.ok(reload, "the reload must not add a new history entry");
	assert.equal(state.editUndo.length, 0);
	edits.redoEdit();
	assert.deepEqual([state.sort, state.direction], ["region", "desc"]);
	assert.equal(state.editUndo.length, 1);
});

test("undoing a filter restores the search box too", () => {
	setUp();
	history.rememberLoadedQuery(state);
	state.search = "west";
	history.recordQueryChange();
	elements.search.value = "west";
	edits.undoEdit();
	assert.equal(state.search, "");
	assert.equal(elements.search.value, "");
});

test("changing only the search columns is a search change that undo reverses", () => {
	const calls = setUp();
	Object.assign(state, { search: "west", searchColumns: [], availableColumns: [] });
	elements.search = { value: "west", placeholder: "" };
	history.rememberLoadedQuery(state);
	state.searchColumns = ["region"];
	assert.equal(history.recordQueryChange(), true);
	assert.equal(state.editUndo.at(-1).label, "Search");
	edits.undoEdit();
	assert.deepEqual(state.searchColumns, []);
	assert.equal(elements.search.placeholder, "Search rows");
	assert.ok(calls.length > 0);
	state.searchColumns = [];
});
