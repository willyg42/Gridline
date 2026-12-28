import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, history, edits] = await loadBrowserModules(["./state.js", "./elements.js", "./query-history.js", "./cell-edits.js"]);

function setUp() {
	const calls = [];
	fakeActions({ resetPaging: (message, options) => calls.push([message, options]), persistWorkbook: () => {}, render: () => {}, showToast: (message) => calls.push(["toast", message]) });
	Object.assign(state, { sort: "", direction: "asc", thenBy: [], search: "", filters: [], editUndo: [], editRedo: [], queryBaseline: null, formulaValueCache: new Map(), pivot: { rows: [], columns: [], measures: [] } });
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

// scale (round 27): the search a new pivot sheet took from its worksheet was
// cleared before anything was built, and the sheet still said it followed.
test("clearing the search a pivot sheet was made with can be undone, and it follows the filters still", (t) => {
	const calls = setUp();
	const before = { worksheets: state.worksheets, activeWorksheetId: state.activeWorksheetId, followBar: elements.followBar };
	t.after(() => { Object.assign(state, before); elements.followBar = before.followBar; });
	elements.followBar = null;
	const table = { type: "connectedTable", id: "t2", source: "DB.S.T", followsWorksheetId: "w1", followPaused: false, view: { search: "R2029", filters: [] } };
	Object.assign(state, { worksheets: [{ id: "w2", objects: [table], activeObjectId: "t2" }], activeWorksheetId: "w2", search: "" });
	assert.equal(history.recordQueryChange(), true);
	assert.equal(table.followPaused, false);
	assert.equal(state.editUndo.at(-1).previous.search, "R2029", "and Ctrl+Z puts the search back");
	assert.ok(!calls.some((call) => call[0] === "toast"));
	state.filters = [{ column: "region", operator: "equals", value: "West" }];
	history.recordQueryChange();
	assert.equal(table.followPaused, true, "a filter of its own ends that");
	assert.ok(calls.some((call) => call[0] === "toast"));
});

// a11y (round 29): undoing a pivot's own filter left it cut off from its data sheet.
test("undoing the filter that gave a pivot its own makes it follow its data sheet again", (t) => {
	setUp();
	const kept = { worksheets: state.worksheets, active: state.activeWorksheetId, source: state.source };
	t.after(() => { state.worksheets = kept.worksheets; state.activeWorksheetId = kept.active; state.source = kept.source; });
	const data = { type: "connectedTable", id: "d", source: "A.B.C", view: { search: "", filters: [] } };
	const pivot = { type: "connectedTable", id: "p", source: "A.B.C", followsWorksheetId: "w1", followPaused: false };
	state.worksheets = [{ id: "w1", name: "Data", objects: [data], activeObjectId: "d" }, { id: "w2", name: "Pivot", objects: [pivot], activeObjectId: "p" }];
	state.activeWorksheetId = "w2";
	state.source = "A.B.C";
	const filterIt = () => {
		history.rememberLoadedQuery({});
		state.filters = [{ column: "region", operator: "equals", value: "West" }];
		history.recordQueryChange();
	};
	filterIt();
	assert.equal(pivot.followPaused, true);
	edits.undoEdit();
	assert.equal(pivot.followPaused, false, "back to following");
	edits.redoEdit();
	assert.equal(pivot.followPaused, true, "its own again");
	edits.undoEdit();
	filterIt();
	data.view = { search: "", filters: [{ column: "region", operator: "equals", value: "East" }] };
	edits.undoEdit();
	assert.equal(pivot.followPaused, true, "the data sheet moved on meanwhile, so the bar goes on offering to follow it");
	// Once its pivot is built it has its own filters, and undo says nothing of following.
	const before = state.pivot;
	t.after(() => { state.pivot = before; });
	state.pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
	pivot.followPaused = false;
	filterIt();
	assert.equal(state.editUndo.at(-1).unlinked, undefined);
	edits.undoEdit();
	assert.equal(pivot.followPaused, true, "filters changed on it are its own from then on");
});

// a11y (round 30): Unique rows refused by Snowflake left a step that undid nothing.
test("a change that did not happen after all is taken off the undo stack", () => {
	setUp();
	history.rememberLoadedQuery(state);
	const older = { label: "Cell edit", domain: "content", changes: [] };
	const redo = [{ label: "Sort", domain: "query" }];
	state.editUndo = [older];
	state.unique = true;
	history.recordQueryChange();
	const refused = state.editUndo.at(-1);
	assert.equal(refused.label, "Unique rows");
	state.unique = false;
	assert.equal(history.takeBackQueryChange(refused, redo), true);
	assert.deepEqual(state.editUndo, [older]);
	assert.equal(state.editRedo, redo, "what could be redone still can");
	assert.equal(history.recordQueryChange(), false, "and the next change starts from the rows shown");
	assert.equal(history.takeBackQueryChange(refused, []), false, "only while it is the last step");
	assert.equal(history.takeBackQueryChange(null), false);
	assert.deepEqual(state.editUndo, [older]);
});

test("restricting a column is no search to undo, and no step brings it back into the search", (t) => {
	t.after(() => { state.searchColumns = []; });
	const calls = setUp();
	state.searchColumns = [];
	history.rememberLoadedQuery(state);
	state.sort = "region";
	history.recordQueryChange();
	const without = (columns) => (columns.length ? columns.filter((column) => column !== "pay") : ["name"]);
	state.searchColumns = without(state.searchColumns);
	history.keepOutOfSearch(without);
	assert.equal(history.recordQueryChange(), false, "leaving a column out is not a search");
	edits.undoEdit();
	assert.deepEqual(calls.filter(([kind]) => kind === "toast").map(([, message]) => message), ["Sort undone"]);
	assert.deepEqual(state.searchColumns, ["name"], "undoing the sort keeps the column out of the search");
});
