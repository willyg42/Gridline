import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ pivotCellMenu }] = await loadBrowserModules(["./pivot-context-menu.js"]);

const ids = (entries) => entries.map((entry) => entry.id);

test("a value cell offers copy, sorting by its value, its rows and its settings", () => {
	const entries = pivotCellMenu({ kind: "value", measure: 1, drill: true });
	assert.deepEqual(ids(entries), ["copy", "copy-headers", "copy-shown", "copy-shown-headers", "sort-desc", "sort-asc", "drill", "number-format", "conditional-format", "value-settings", "note", "update", "settings"]);
	assert.deepEqual(entries.map((entry) => entry.label), ["Copy", "Copy with headers", "Copy as shown", "Copy as shown with headers", "Sort largest to smallest", "Sort smallest to largest", "Show the rows behind this", "Number format…", "Conditional formatting…", "Value field settings…", "New note…", "Update pivot", "Pivot settings…"]);
	assert.ok(entries.every((entry) => !entry.disabled));
	assert.equal(pivotCellMenu({ kind: "value", measure: 1, hasNote: true }).find((entry) => entry.id === "note").label, "Edit note…", "a value with a note offers to edit it");
});

test("the order the rows are already in is not offered again", () => {
	const sorted = pivotCellMenu({ kind: "value", measure: 0, drill: true, sorted: { measure: 0, direction: "desc" } });
	assert.equal(sorted.find((entry) => entry.id === "sort-desc").disabled, true);
	assert.ok(!sorted.find((entry) => entry.id === "sort-asc").disabled);
	const other = pivotCellMenu({ kind: "value", measure: 1, drill: true, sorted: { measure: 0, direction: "desc" } });
	assert.ok(!other.find((entry) => entry.id === "sort-desc").disabled, "another value's order does not count");
	const labels = pivotCellMenu({ kind: "label", drill: true, sorted: { labels: "asc" } });
	assert.equal(labels.find((entry) => entry.id === "label-asc").disabled, true);
});

test("a label sorts by label, and a total says why it has no rows of its own", () => {
	assert.deepEqual(ids(pivotCellMenu({ kind: "label", drill: true })), ["copy", "copy-headers", "copy-shown", "copy-shown-headers", "label-asc", "label-desc", "drill", "update", "settings"]);
	const total = pivotCellMenu({ kind: "value", measure: 0, drill: false });
	assert.equal(total.find((entry) => entry.id === "drill").disabled, true);
	assert.match(total.find((entry) => entry.id === "drill").reason, /double-click a cell/);
	const grouped = pivotCellMenu({ kind: "label", drill: true, collapse: "West", expand: "" });
	assert.equal(grouped.find((entry) => entry.id === "collapse").label, "Collapse West");
	assert.ok(!ids(grouped).includes("expand"), "an open group is not opened");
	assert.deepEqual(ids(pivotCellMenu({ kind: "other" })), ["copy", "copy-headers", "copy-shown", "copy-shown-headers", "update", "settings"]);
});
