import test from "node:test";
import assert from "node:assert/strict";
import {
	columnLayoutFor, columnMatchesQuery, columnsSummary, connectedTableNameFor, databaseChoices, keptSelection, schemaChoices,
	selectionToggle, sourceChangeState, tableChoices,
} from "./source-picker.js";
import { freshRuntime } from "./worksheet-state.js";

const sources = [
	{ identifier: "A.PUBLIC.ORDERS", database: "A", schema: "PUBLIC", table: "ORDERS", type: "TABLE" },
	{ identifier: "A.PUBLIC.ITEMS", database: "A", schema: "PUBLIC", table: "ITEMS", type: "VIEW" },
	{ identifier: "A.RAW.EVENTS", database: "A", schema: "RAW", table: "EVENTS" },
	{ identifier: "B.PUBLIC.USERS", database: "B", schema: "PUBLIC", table: "USERS", type: "TABLE" },
];
const columns = [
	{ key: "order_id", label: "Order ID", type: "text" },
	{ key: "region", label: "Region", type: "text" },
	{ key: "net_sales", label: "Net sales", type: "currency" },
];

test("databases come from the server's list, or else from the loaded sources", () => {
	assert.deepEqual(databaseChoices(["X", "Y"], sources), ["X", "Y"]);
	assert.deepEqual(databaseChoices([], sources), ["A", "B"]);
	assert.deepEqual(databaseChoices([], []), []);
});

test("schemas are those of the chosen database, once each, in order", () => {
	assert.deepEqual(schemaChoices(sources, "A"), ["PUBLIC", "RAW"]);
	assert.deepEqual(schemaChoices(sources, "B"), ["PUBLIC"]);
	assert.deepEqual(schemaChoices(sources, "NOPE"), []);
});

test("tables are labelled with their type, defaulting to TABLE", () => {
	assert.deepEqual(tableChoices(sources, "A", "PUBLIC"), [
		{ value: "A.PUBLIC.ORDERS", label: "ORDERS · TABLE" },
		{ value: "A.PUBLIC.ITEMS", label: "ITEMS · VIEW" },
	]);
	assert.deepEqual(tableChoices(sources, "A", "RAW"), [{ value: "A.RAW.EVENTS", label: "EVENTS · TABLE" }]);
	assert.deepEqual(tableChoices(sources, "A", "NOPE"), []);
});

test("a choice is kept when it is still offered, and dropped when it is not", () => {
	assert.equal(keptSelection(["a", "b"], "b"), "b");
	assert.equal(keptSelection(["a", "b"], "z"), undefined);
	assert.equal(keptSelection([], ""), undefined);
});

test("column search matches label, key, or type, ignoring case", () => {
	assert.equal(columnMatchesQuery(columns[1], "region"), true);
	assert.equal(columnMatchesQuery(columns[0], "order_id"), true, "by key");
	assert.equal(columnMatchesQuery(columns[2], "currency"), true, "by type");
	assert.equal(columnMatchesQuery(columns[2], "net sal"), true, "by part of the label");
	assert.equal(columnMatchesQuery(columns[1], "zzz"), false);
	assert.equal(columnMatchesQuery(columns[1], ""), true, "an empty query matches everything");
});

test("the toggle clears a selection that has anything in it, otherwise selects all", () => {
	assert.deepEqual([...selectionToggle(columns, new Set(["region"]))], []);
	assert.deepEqual([...selectionToggle(columns, new Set())], ["order_id", "region", "net_sales"]);
	const original = new Set(["region"]);
	selectionToggle(columns, original);
	assert.equal(original.size, 1, "the input must not be modified");
});

test("the summary counts the selection and says what the controls should do", () => {
	assert.deepEqual(columnsSummary(8, 8), { text: "8 of 8 selected", openDisabled: false, toggleLabel: "Clear all" });
	assert.deepEqual(columnsSummary(0, 8), { text: "0 of 8 selected", openDisabled: true, toggleLabel: "Select all" });
	assert.equal(columnsSummary(1250, 2000).text, "1,250 of 2,000 selected");
});

test("the layout lists every column in order and hides the unselected ones", () => {
	assert.deepEqual(columnLayoutFor(columns, new Set(["order_id", "net_sales"])), {
		order: ["order_id", "region", "net_sales"], hidden: ["region"], pinned: [], widths: {},
	});
	assert.deepEqual(columnLayoutFor(columns, new Set(columns.map((column) => column.key))).hidden, []);
	assert.deepEqual(columnLayoutFor([], new Set()), { order: [], hidden: [], pinned: [], widths: {} });
});

test("a table is named after its source the first time only", () => {
	const selected = { table: "ORDERS" };
	assert.equal(connectedTableNameFor({ source: "", name: "My name" }, selected, "A.PUBLIC.ORDERS"), "ORDERS", "no source yet");
	assert.equal(connectedTableNameFor({ source: "A.X.Y", name: "Connected table 3" }, selected, "A.PUBLIC.ORDERS"), "ORDERS", "still the placeholder");
	assert.equal(connectedTableNameFor({ source: "A.X.Y", name: "Quarterly sales" }, selected, "A.PUBLIC.ORDERS"), "Quarterly sales", "a chosen name is kept");
});

test("the name falls back to the last part of the source, then to the old name", () => {
	assert.equal(connectedTableNameFor({ source: "", name: "Connected table 1" }, undefined, "DB.S.EVENTS"), "EVENTS");
	assert.equal(connectedTableNameFor({ source: "", name: "Connected table 1" }, undefined, ""), "Connected table 1");
});

test("opening a source resets everything that belonged to the previous data", () => {
	const next = sourceChangeState({ source: "A.PUBLIC.ORDERS", columns, selectedKeys: new Set(["region"]) });
	assert.equal(next.source, "A.PUBLIC.ORDERS");
	assert.deepEqual(next.columnLayout.hidden, ["order_id", "net_sales"]);
	assert.equal(next.layoutReady, true);
	assert.equal(next.sort, "");
	assert.equal(next.exactCount, null);
	assert.equal(next.countState, "idle");
	assert.deepEqual(next.formulas, {});
	assert.deepEqual(next.values, {});
	assert.deepEqual(next.calculatedColumns, []);
	assert.deepEqual(next.editUndo, []);
	assert.equal(next.groupResult, null);
	assert.equal(next.pivotResult, null);
	assert.equal(next.querySession, null);
	assert.equal(next.formulaEditing, false);
});

test("opening a source keeps the search, filters, page size, and selection", () => {
	const next = sourceChangeState({ source: "s", columns, selectedKeys: new Set() });
	for (const kept of ["search", "filters", "pageSize", "direction", "selection", "page", "cursor", "pageIndex"]) {
		assert.equal(kept in next, false, `${kept} must not be touched`);
	}
});

test("each source change gets its own containers", () => {
	const first = sourceChangeState({ source: "s", columns, selectedKeys: new Set() });
	const second = sourceChangeState({ source: "s", columns, selectedKeys: new Set() });
	for (const key of ["pageCache", "pageSegments", "pageRowNumbers", "groupCollapsed", "pivotCollapsed", "formulas", "values", "formats", "editUndo", "editRedo", "calculatedColumns"]) {
		assert.notEqual(first[key], second[key], `${key} must be a new container`);
	}
});

// The source-change reset is a second, narrower list of per-worksheet fields.
// Anything it resets must be a field a worksheet really has, or the reset
// silently does nothing.
test("every field a source change resets is one a worksheet carries", () => {
	const known = new Set([
		...Object.keys(freshRuntime({ view: { sort: "", direction: "asc", search: "", filters: [], pageSize: 250, grouping: {}, pivot: {} }, columnLayout: { order: [] } })),
		"source", "columnLayout", "formulas", "values", "formats", "calculatedColumns",
	]);
	const reset = Object.keys(sourceChangeState({ source: "s", columns, selectedKeys: new Set() }));
	assert.deepEqual(reset.filter((key) => !known.has(key)), [], "a field was renamed in one list but not the other");
});
