import test from "node:test";
import assert from "node:assert/strict";
import {
	columnLayoutFor, columnMatchesQuery, columnsSummary, connectedTableNameFor, databaseChoices, keptSelection, schemaChoices,
	matchedColumnsText, selectionToggle, sourceChangeState, sourceHint, tableChoices,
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
	assert.equal(columnsSummary(7, 7, ["Net sales"]).text, "7 of 7 selected · Net sales is restricted on another sheet, so not offered");
	assert.equal(columnsSummary(6, 6, ["Pay", "Bonus"]).text, "6 of 6 selected · Pay and Bonus are restricted on another sheet, so not offered");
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
	for (const key of ["pageCache", "pageSegments", "pageRowNumbers", "pivotCollapsed", "formulas", "values", "formats", "editUndo", "editRedo", "calculatedColumns"]) {
		assert.notEqual(first[key], second[key], `${key} must be a new container`);
	}
});

// The source-change reset is a second, narrower list of per-worksheet fields.
// Anything it resets must be a field a worksheet really has, or the reset
// silently does nothing.
test("every field a source change resets is one a worksheet carries", () => {
	const known = new Set([
		...Object.keys(freshRuntime({ view: { sort: "", direction: "asc", search: "", filters: [], pageSize: 250, pivot: {} }, columnLayout: { order: [] } })),
		"source", "columnLayout", "formulas", "values", "formats", "notes", "calculatedColumns",
	]);
	const reset = Object.keys(sourceChangeState({ source: "s", columns, selectedKeys: new Set() }));
	assert.deepEqual(reset.filter((key) => !known.has(key)), [], "a field was renamed in one list but not the other");
});

const orders = { identifier: '"S"."P"."ORDERS"', database: "S", schema: "P", table: "ORDERS", type: "BASE TABLE", extra: "dropped" };
const items = { identifier: '"S"."P"."ITEMS"', database: "S", schema: "P", table: "ITEMS" };

test("a recently opened table moves to the front once, and only the newest few are kept", async () => {
	const { addRecentSource, recentSourcesLimit } = await import("./source-picker.js");
	let list = addRecentSource([], orders);
	list = addRecentSource(list, items);
	list = addRecentSource(list, orders);
	assert.deepEqual(list.map((entry) => entry.table), ["ORDERS", "ITEMS"]);
	assert.equal(list[0].extra, undefined, "only the fields the picker needs are stored");
	assert.equal(list[1].type, "TABLE");
	let long = [];
	for (let index = 0; index < recentSourcesLimit + 3; index += 1) long = addRecentSource(long, { ...items, identifier: `x${index}`, table: `T${index}` });
	assert.equal(long.length, recentSourcesLimit);
	assert.equal(long[0].table, `T${recentSourcesLimit + 2}`);
});

test("recents are kept per connection and survive corrupt or missing storage", async () => {
	const { readRecentSources, writeRecentSources, recentSourcesKey } = await import("./source-picker.js");
	const data = new Map();
	const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
	writeRecentSources(storage, "org|ada", [orders]);
	assert.equal(readRecentSources(storage, "org|ada")[0].table, "ORDERS");
	assert.deepEqual(readRecentSources(storage, "other"), []);
	assert.notEqual(recentSourcesKey("a"), recentSourcesKey("b"));
	data.set(recentSourcesKey("bad"), "{not json");
	assert.deepEqual(readRecentSources(storage, "bad"), []);
	data.set(recentSourcesKey("odd"), JSON.stringify([{ nope: 1 }, orders]));
	assert.equal(readRecentSources(storage, "odd").length, 1);
	assert.deepEqual(readRecentSources({ getItem: () => { throw new Error("blocked"); } }, "x"), []);
	assert.doesNotThrow(() => writeRecentSources({ setItem: () => { throw new Error("blocked"); } }, "x", [orders]));
});

test("the search line says what was found and what was not covered", async () => {
	const { searchSummary } = await import("./source-picker.js");
	assert.equal(searchSummary({ query: "", count: 2 }), "Starred and recently opened tables");
	assert.equal(searchSummary({ query: "", count: 0 }), "");
	assert.equal(searchSummary({ query: "ord", count: 1, searched: 3, total: 3 }), "1 match");
	assert.equal(searchSummary({ query: "ord", count: 12, searched: 3, total: 3 }), "12 matches");
	assert.equal(searchSummary({ query: "ord", count: 4, searched: 2, total: 3 }), "4 matches · searched 2 of 3 databases");
	assert.equal(searchSummary({ query: "zz", count: 0, searched: 3, total: 3 }), "No matching tables or views");
	assert.equal(searchSummary({ query: "zz", count: 0, searched: 40, total: 90, partial: true }), "No matches in the 40 of 90 databases searched");
});

test("a table's hint gives its size and when it last changed, and views give neither", () => {
	const now = Date.parse("2026-12-16T12:00:00Z");
	assert.equal(sourceHint({ rowCount: 1_200_000, lastAltered: "2026-12-13T12:00:00Z" }, now), "1.2M rows · changed 3 d ago");
	assert.equal(sourceHint({ rowCount: 1, lastAltered: "2026-12-16T11:59:30Z" }, now), "1 row · changed just now");
	assert.equal(sourceHint({ rowCount: 0 }, now), "0 rows");
	assert.equal(sourceHint({ type: "VIEW" }, now), "");
	assert.match(tableChoices([{ identifier: "A.P.T", database: "A", schema: "P", table: "T", type: "TABLE", rowCount: 5000 }], "A", "P")[0].label, /^T · TABLE · 5K rows/);
});

test("a table found by its columns says which", () => {
	assert.equal(matchedColumnsText({ matchedColumns: ["REGION", "SUB_REGION"] }), "Columns: REGION, SUB_REGION");
	assert.equal(matchedColumnsText({}), "");
	assert.equal(matchedColumnsText({ matchedColumns: [] }), "");
});

test("starred tables toggle, persist per connection and list before recents", async () => {
	const { toggleFavoriteSource, isFavoriteSource, readFavoriteSources, writeFavoriteSources, favoritesThenRecents, favoriteSourcesLimit } = await import("./source-picker.js");
	const a = { identifier: "D.S.A", database: "D", schema: "S", table: "A" };
	const b = { identifier: "D.S.B", database: "D", schema: "S", table: "B" };
	let list = toggleFavoriteSource([], a);
	list = toggleFavoriteSource(list, b);
	assert.deepEqual(list.map((item) => item.table), ["B", "A"]);
	assert.equal(isFavoriteSource(list, a), true);
	assert.deepEqual(toggleFavoriteSource(list, a).map((item) => item.table), ["B"]);
	assert.deepEqual(favoritesThenRecents(list, [a, { ...b, identifier: "D.S.C", table: "C" }]).map((item) => item.table), ["B", "A", "C"]);
	const store = new Map();
	const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
	writeFavoriteSources(storage, "one", list);
	assert.equal(readFavoriteSources(storage, "one").length, 2);
	assert.equal(readFavoriteSources(storage, "two").length, 0);
	store.set("gridline:favorite-sources:bad", "{not json");
	assert.deepEqual(readFavoriteSources(storage, "bad"), []);
	let long = [];
	for (let index = 0; index < favoriteSourcesLimit + 3; index += 1) long = toggleFavoriteSource(long, { ...a, identifier: `x${index}`, table: `T${index}` });
	assert.equal(long.length, favoriteSourcesLimit);
});
