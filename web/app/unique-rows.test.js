import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, history, { toggleUniqueRows }] = await loadBrowserModules(["./state.js", "./query-history.js", "./unique-rows.js"]);

// a11y (round 30): on a table that refuses Unique rows, the next Ctrl+Z said
// "Query change undone" and nothing changed.
test("Unique rows that Snowflake refuses leaves nothing to undo, and one shown is a step", async (t) => {
	const kept = Object.fromEntries(["source", "page", "unique", "connectedTableError", "sort", "direction", "thenBy", "filters", "search", "editUndo", "editRedo", "queryBaseline"].map((name) => [name, state[name]]));
	t.after(() => { Object.assign(state, kept); });
	let refuse = true;
	fakeActions({
		resetPaging: async (message, options = {}) => {
			if (options.recordHistory !== false) history.recordQueryChange();
			state.connectedTableError = refuse && state.unique ? "not available" : "";
		},
	});
	const redo = [{ label: "Sort", domain: "query" }];
	Object.assign(state, { source: "DB.S.SMALL", page: { columns: [{ key: "a", label: "A" }], rows: [{ a: 1 }] }, unique: false, connectedTableError: "", sort: "", direction: "asc", thenBy: [], filters: [], search: "", editUndo: [], editRedo: redo });
	history.rememberLoadedQuery(state);
	await toggleUniqueRows();
	assert.equal(state.unique, false);
	assert.deepEqual(state.editUndo, []);
	assert.equal(state.editRedo, redo);
	refuse = false;
	await toggleUniqueRows();
	assert.equal(state.unique, true);
	assert.equal(state.editUndo.length, 1);
});
