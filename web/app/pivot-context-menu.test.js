import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ orderEntries, pivotCellMenu, sortedBy, valueSorts }] = await loadBrowserModules(["./pivot-context-menu.js"]);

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

// firstrun (round 31): Sep 2026's heading menu sorted by the total of every month.
test("a sort is in place only for the value and the column it was made by", () => {
	const sep = { key: "2026-09", label: "Sep 2026" };
	const pivot = { rowRule: { measureIndex: 0, direction: "desc", limit: 0, operator: "" }, columnSort: { ...sep, measureIndex: 0, direction: "desc" } };
	assert.equal(sortedBy(pivot, 0, sep), "desc");
	assert.equal(sortedBy(pivot, 0, null), "", "not by the total");
	assert.equal(sortedBy(pivot, 1, sep), "", "nor by another value");
	assert.equal(sortedBy({ rowRule: pivot.rowRule }, 0, null), "desc");
	assert.equal(sortedBy({ rowRule: { ...pivot.rowRule, limit: 10 } }, 0, null), "", "a Top 10 can still be sorted");
	assert.deepEqual(valueSorts("desc").map((entry) => entry.disabled), [true, false]);
	const blank = valueSorts("", "No total");
	assert.ok(blank.every((entry) => entry.disabled && entry.reason === "No total"), "a blank column says why it cannot sort");
});

test("a pivot heading offers a custom order for its text fields", () => {
	const columns = [{ key: "region", label: "Region", type: "text" }, { key: "status", label: "Status", type: "status" }, { key: "net", label: "Net", type: "currency" }];
	assert.deepEqual(orderEntries(["region"], columns), [{ id: "order:region", label: "Custom order…" }]);
	assert.deepEqual(orderEntries(["region", "status", "net"], columns).map((entry) => entry.label), ["Custom order of Region…", "Custom order of Status…"]);
	assert.deepEqual(orderEntries(["net", "business_date@month"], columns), []);
	assert.deepEqual(orderEntries(["region"], columns, ["region"]), []);
});
