import test from "node:test";
import assert from "node:assert/strict";
import { contextMenuItems } from "./context-menu-model.js";

const column = { key: "net", label: "Net", type: "number", sortable: true };
const context = (extra = {}) => ({ kind: "header", column, index: 1, sort: "", direction: "asc", visibleColumns: 3, maximumPinned: 4, ...extra });
const ids = (items) => items.map((entry) => entry?.id ?? "-").join(" ");
const find = (items, id) => items.find((entry) => entry?.id === id);

test("a header offers sorting, filtering, layout, totals and calculated columns", () => {
	const items = contextMenuItems(context({ partial: true }));
	assert.equal(ids(items), "copy - sort-asc sort-desc - filter - fit hide restrict freeze - move-left move-right - group - statistics - calculated-add validation");
	assert.equal(find(items, "sort-asc").label, "Sort smallest to largest");
	assert.equal(find(items, "statistics").label, "Total all rows");
});

test("the menu follows the column's state", () => {
	const items = contextMenuItems(context({ sort: "net", direction: "desc", filtered: true, anyFrozen: true, visibleColumns: 1, index: 4 }));
	assert.equal(find(items, "sort-desc").disabled, true);
	assert.ok(find(items, "sort-clear") && find(items, "filter-clear") && find(items, "unfreeze"));
	assert.equal(find(items, "hide").disabled, true);
	assert.equal(find(items, "freeze").disabled, true);
});

// supply (round 24): a column could be moved only from the Columns panel.
test("a header moves its column left or right, but not past an edge", () => {
	const items = contextMenuItems(context({ canMoveLeft: false, canMoveRight: true }));
	assert.equal(find(items, "move-left").disabled, true);
	assert.equal(find(items, "move-right").disabled, false);
});

test("a cell filters by its value; calculated or edited cells do not", () => {
	const cell = contextMenuItems(context({ kind: "cell" }));
	assert.equal(ids(cell), "cut copy copy-headers copy-shown copy-shown-headers paste paste-special clear - note-edit - trace-dependents - filter-value - sort-asc sort-desc - hide freeze");
	assert.equal(find(contextMenuItems(context({ kind: "cell", blank: true })), "filter-value").label, "Filter to blank cells");
	assert.equal(find(contextMenuItems(context({ kind: "cell", edited: true })), "filter-value"), undefined);
	assert.equal(find(contextMenuItems(context({ kind: "cell", alreadyFiltered: true })), "filter-value").disabled, true);
	const calculated = contextMenuItems(context({ kind: "cell", column: { ...column, calculated: true, sortable: false } }));
	assert.equal(ids(calculated), "cut copy copy-headers copy-shown copy-shown-headers paste paste-special clear - note-edit - trace-dependents - hide freeze");
});

test("a cell with a note can be edited or deleted, and any note opens the notes list", () => {
	assert.equal(ids(contextMenuItems(context({ kind: "cell", note: "Check", hasNotes: true }))).split(" - ")[1], "note-edit note-delete note-list");
	assert.equal(ids(contextMenuItems(context({ kind: "cell", hasNotes: true }))).split(" - ")[1], "note-edit note-list", "the list is offered from any cell once the table has a note");
});

test("a row offers the clipboard", () => {
	assert.equal(ids(contextMenuItems({ kind: "row" })), "cut copy copy-headers copy-shown copy-shown-headers paste paste-special clear");
});

test("with a sort in place another column can be added to it", () => {
	const other = { key: "region", label: "Region", type: "text", sortable: true };
	const items = contextMenuItems(context({ kind: "header", column: other, sort: "net", direction: "asc" }));
	assert.equal(find(items, "sort-then-asc").label, "Then sort A to Z");
	assert.equal(find(items, "sort-clear"), undefined);
	const further = contextMenuItems(context({ kind: "header", column: other, sort: "net", thenBy: [{ column: "region", direction: "desc" }] }));
	assert.equal(find(further, "sort-then-desc").disabled, true);
	assert.ok(find(further, "sort-remove"));
	const full = contextMenuItems(context({ kind: "header", column: other, sort: "net", thenBy: ["a", "b", "c"].map((column) => ({ column, direction: "asc" })) }));
	assert.equal(find(full, "sort-then-asc").disabled, true);
});

test("a calculated column's header offers Filter when Snowflake works out its formula", () => {
	const calculated = { ...column, calculated: true };
	assert.ok(find(contextMenuItems(context({ column: calculated, warehouseFormulas: true })), "filter"), "worked out in Snowflake: it can be filtered");
	assert.equal(find(contextMenuItems(context({ column: calculated, warehouseFormulas: false })), "filter"), undefined, "worked out in the browser: it cannot");
	assert.equal(find(contextMenuItems(context({ kind: "cell", column: calculated, warehouseFormulas: true })), "filter-value"), undefined, "a cell's computed value is not matched exactly");
});

test("a cell typed over a table's value offers its Snowflake value back", () => {
	assert.equal(find(contextMenuItems(context({ kind: "cell", typedOver: true, edited: true })), "restore-value").label, "Restore Snowflake value");
	assert.equal(find(contextMenuItems(context({ kind: "cell" })), "restore-value"), undefined, "nothing typed, nothing to restore");
	assert.equal(find(contextMenuItems(context({ kind: "cell", edited: true })), "restore-value"), undefined, "a blank sheet's cells are its own");
});

test("with columns selected apart, the menu says which commands take all of them", () => {
	const items = contextMenuItems(context({ together: 2, several: true }));
	assert.equal(find(items, "hide").label, "Hide 2 columns");
	assert.equal(find(items, "fit").label, "Fit 2 column widths");
	assert.equal(find(items, "restrict").label, "Restrict Net in this workbook only…", "one column is named, not the selection");
	assert.equal(find(contextMenuItems(context({ together: 3, visibleColumns: 3 })), "hide").disabled, true, "a column must stay");
	assert.equal(find(contextMenuItems(context()), "hide").label, "Hide column");
});

test("Restrict for everyone is offered only to someone who may set a table rule", () => {
	const column = { key: "net", label: "Net", type: "number" };
	const offered = (mayRestrictForAll) => contextMenuItems({ kind: "header", column, index: 0, visibleColumns: 3, maximumPinned: 3, mayRestrictForAll }).filter(Boolean).find((item) => item.id === "restrict-all");
	assert.equal(offered(false), undefined);
	assert.equal(offered(true).label, "Restrict Net for everyone…");
});
