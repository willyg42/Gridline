import test from "node:test";
import assert from "node:assert/strict";
import {
	buildQueryParams, composeRollingPage, editScopeHash, getCachedPage, isCalculatedColumnKey, isPlaceId, pageReadAs, newCursorHistory, pageCacheKey,
	projectedColumnKeys, queryScopeHash, rememberPage, rowNumberFor,
} from "./paging.js";

const baseQuery = {
	source: "DB.S.T", pageSize: 250, sort: "order_id", direction: "asc", search: "", filters: [], columns: [], calculatedColumns: [],
};

test("calculated column keys are recognized by prefix", () => {
	assert.equal(isCalculatedColumnKey("__calculated__margin"), true);
	assert.equal(isCalculatedColumnKey("region"), false);
	assert.equal(isCalculatedColumnKey(undefined), false);
	assert.equal(isCalculatedColumnKey(null), false);
});

test("query params always carry the source, limit, sort, and direction", () => {
	const params = buildQueryParams("", baseQuery);
	assert.equal(params.get("source"), "DB.S.T");
	assert.equal(params.get("limit"), "250");
	assert.equal(params.get("sort"), "order_id");
	assert.equal(params.get("direction"), "asc");
	for (const optional of ["cursor", "search", "filters", "columns", "calculatedColumns"]) {
		assert.equal(params.has(optional), false, `${optional} must be omitted when empty`);
	}
});

test("optional query params appear only when set, and structured ones are JSON", () => {
	const query = {
		...baseQuery, search: "west", filters: [{ column: "region", operator: "equals", value: "Central" }],
		columns: ["region"], calculatedColumns: [{ key: "__calculated__m", name: "M", expression: "=1", type: "number" }],
	};
	const params = buildQueryParams("abc", query);
	assert.equal(params.get("cursor"), "abc");
	assert.equal(params.get("search"), "west");
	assert.deepEqual(JSON.parse(params.get("filters")), query.filters);
	assert.deepEqual(JSON.parse(params.get("columns")), ["region"]);
	assert.deepEqual(JSON.parse(params.get("calculatedColumns")), query.calculatedColumns);
});

test("the cache key differs by cursor and by every query field", () => {
	const key = pageCacheKey("", baseQuery);
	assert.notEqual(key, pageCacheKey("c1", baseQuery));
	assert.notEqual(key, pageCacheKey("", { ...baseQuery, sort: "region" }));
	assert.notEqual(key, pageCacheKey("", { ...baseQuery, direction: "desc" }));
	assert.notEqual(key, pageCacheKey("", { ...baseQuery, search: "x" }));
	assert.notEqual(key, pageCacheKey("", { ...baseQuery, pageSize: 100 }));
	assert.equal(key, pageCacheKey("", { ...baseQuery }));
});

test("projected columns: not ready or empty layouts request nothing", () => {
	const layout = { order: ["a", "b"], hidden: [] };
	assert.deepEqual(projectedColumnKeys({ layoutReady: false, columnLayout: layout, calculatedColumns: [], supportsWarehouseFormulas: true }), []);
	assert.deepEqual(projectedColumnKeys({ layoutReady: true, columnLayout: { order: [], hidden: [] }, calculatedColumns: [], supportsWarehouseFormulas: true }), []);
});

test("projected columns follow layout order and skip hidden columns", () => {
	const layout = { order: ["a", "b", "c"], hidden: ["b"] };
	assert.deepEqual(projectedColumnKeys({ layoutReady: true, columnLayout: layout, calculatedColumns: [], supportsWarehouseFormulas: true }), ["a", "c"]);
});

test("until the provider evaluates formulas, calculated columns pull in their source dependencies", () => {
	const layout = { order: ["a", "__calculated__x", "__calculated__y"], hidden: ["__calculated__y"] };
	const calculatedColumns = [
		{ key: "__calculated__x", dependencies: ["b", "__calculated__z", "a"] },
		{ key: "__calculated__z", dependencies: ["c", "b"] },
		{ key: "__calculated__y", dependencies: ["hiddenDependency"] },
	];
	const withoutCapability = projectedColumnKeys({ layoutReady: true, columnLayout: layout, calculatedColumns, supportsWarehouseFormulas: false });
	assert.deepEqual(withoutCapability, ["a", "__calculated__x", "b", "c"], "dependencies are added once, nested calculated columns are followed, hidden columns are not");
	const withCapability = projectedColumnKeys({ layoutReady: true, columnLayout: layout, calculatedColumns, supportsWarehouseFormulas: true });
	assert.deepEqual(withCapability, ["a", "__calculated__x"]);
});

test("calculated columns that depend on each other in a cycle do not loop forever", () => {
	const layout = { order: ["__calculated__x"], hidden: [] };
	const calculatedColumns = [
		{ key: "__calculated__x", dependencies: ["__calculated__y"] },
		{ key: "__calculated__y", dependencies: ["__calculated__x", "src"] },
	];
	assert.deepEqual(projectedColumnKeys({ layoutReady: true, columnLayout: layout, calculatedColumns, supportsWarehouseFormulas: false }), ["__calculated__x", "src"]);
});

test("the page cache is least-recently-used", () => {
	const cache = new Map();
	rememberPage(cache, "a", 1, 2);
	rememberPage(cache, "b", 2, 2);
	assert.equal(getCachedPage(cache, "a"), 1, "reading a makes it the most recent");
	rememberPage(cache, "c", 3, 2);
	assert.deepEqual([...cache.keys()], ["a", "c"], "b was the least recently used");
	assert.equal(getCachedPage(cache, "b"), null);
	rememberPage(cache, "a", 10, 2);
	assert.equal(cache.get("a"), 10);
	assert.equal(cache.size, 2);
});

test("cursor history starts with the first page", () => {
	assert.deepEqual([...newCursorHistory()], [[1, ""]]);
	assert.deepEqual([...newCursorHistory("x")], [[1, "x"]]);
	assert.notEqual(newCursorHistory(), newCursorHistory());
});

test("the query scope hash ignores page size but reacts to everything else", () => {
	const hash = queryScopeHash(baseQuery);
	assert.match(hash, /^[0-9a-z]+$/);
	assert.equal(hash, queryScopeHash({ ...baseQuery, pageSize: 25 }));
	assert.notEqual(hash, queryScopeHash({ ...baseQuery, sort: "region" }));
	assert.notEqual(hash, queryScopeHash({ ...baseQuery, search: "x" }));
	assert.notEqual(hash, queryScopeHash({ ...baseQuery, filters: [{ column: "a", operator: "equals", value: "1" }] }));
	assert.equal(baseQuery.pageSize, 250, "the input must not be modified");
});

test("row numbers come from loaded rows, falling back to position", () => {
	const context = { pageRowNumbers: [251, 252, 253], pageIndex: 2, pageSize: 250 };
	assert.equal(rowNumberFor(context, 1), 252);
	assert.equal(rowNumberFor(context, 7), 258, "beyond the loaded numbers it counts from the page start");
	assert.equal(rowNumberFor({ pageRowNumbers: [], pageIndex: 1, pageSize: 250 }, 0), 1);
});

function segment(pageIndex, rowCount, extra = {}) {
	const first = (pageIndex - 1) * 10;
	return { pageIndex, page: { rows: Array.from({ length: rowCount }, (_, i) => ({ n: first + i + 1 })), ...extra } };
}

test("a rolling window stitches page segments into one page with row numbers", () => {
	const segments = [
		segment(2, 3, { nextCursor: "c3", previousCursor: "c1" }),
		segment(3, 2, { nextCursor: "c4", rowIds: ["id-a", "id-b"] }),
	];
	const { page, rowNumbers } = composeRollingPage({
		segments, pageSize: 10, latestPage: undefined, columns: [{ key: "n" }], availableColumns: [{ key: "n" }, { key: "m" }],
		cursorForPage: (index) => `history-${index}`,
	});
	assert.deepEqual(rowNumbers, [11, 12, 13, 21, 22]);
	assert.equal(page.rows.length, 5);
	assert.deepEqual(page.rowIds, ["position:11", "position:12", "position:13", "id-a", "id-b"], "rows without ids are identified by position");
	assert.equal(page.nextCursor, "c4", "the next cursor is the last segment's");
	assert.equal(page.previousCursor, "c1", "the previous cursor is the first segment's own when it has one");
	assert.deepEqual(page.columns, [{ key: "n" }]);
	assert.deepEqual(page.availableColumns, [{ key: "n" }, { key: "m" }]);
});

test("the previous cursor falls back to history, and is empty on the first page", () => {
	const middle = composeRollingPage({
		segments: [segment(3, 1, { nextCursor: "" })], pageSize: 10, columns: [], availableColumns: [], cursorForPage: (index) => `history-${index}`,
	});
	assert.equal(middle.page.previousCursor, "history-2");
	assert.equal(middle.page.nextCursor, "", "no next cursor on the final page");

	const first = composeRollingPage({
		segments: [segment(1, 1, { previousCursor: "ignored" })], pageSize: 10, columns: [], availableColumns: [], cursorForPage: () => "x",
	});
	assert.equal(first.page.previousCursor, "");
});

test("the latest page's metadata wins over the last segment's", () => {
	const latest = { queryId: "new", elapsedMs: 5 };
	const { page } = composeRollingPage({
		segments: [segment(1, 1, { queryId: "old" })], pageSize: 10, latestPage: latest, columns: [], availableColumns: [], cursorForPage: () => "",
	});
	assert.equal(page.queryId, "new");
	assert.equal(page.elapsedMs, 5);
});

test("the chosen search columns are part of the page's identity", () => {
	const plain = pageCacheKey("", baseQuery);
	const scoped = pageCacheKey("", { ...baseQuery, search: "x", searchColumns: ["region"] });
	assert.notEqual(scoped, pageCacheKey("", { ...baseQuery, search: "x" }));
	assert.equal(plain, pageCacheKey("", { ...baseQuery, searchColumns: [] }), "an empty choice is the default");
	assert.equal(buildQueryParams("", { ...baseQuery, searchColumns: ["region"] }).get("searchColumns"), '["region"]');
});

test("a sort or filter leaves the active cell in its column and row", async () => {
	const { keptCell } = await import("./paging.js");
	const page = { columns: [{ key: "region" }, { key: "net_sales" }], rows: new Array(250).fill({}) };
	assert.deepEqual(keptCell({ column: "net_sales", row: 5 }, page), { row: 4, column: 1 });
	assert.deepEqual(keptCell({ column: "net_sales", row: 9000 }, page), { row: 0, column: 1 }, "past the page: the first row");
	assert.equal(keptCell({ column: "status", row: 5 }, page), null, "a column no longer shown");
	assert.equal(keptCell({ column: "region", row: 1 }, { columns: page.columns, rows: [] }), null);
});

test("a range stays selected after a sort when both corners are on the page", async () => {
	const { keptRange } = await import("./paging.js");
	const page = { columns: [{ key: "region" }, { key: "net_sales" }], rows: Array.from({ length: 20 }, () => ({})) };
	assert.deepEqual(keptRange({ column: "net_sales", row: 5, anchor: { column: "net_sales", row: 1 } }, page), { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 4, focusColumn: 1 });
	assert.equal(keptRange({ column: "net_sales", row: 5 }, page), null, "one cell is kept by keptCell");
	assert.equal(keptRange({ column: "net_sales", row: 5, anchor: { column: "gone", row: 1 } }, page), null);
	assert.equal(keptRange({ column: "net_sales", row: 5, anchor: { column: "region", row: 900 } }, page), null, "a corner past the page");
	assert.equal(keptRange({ column: "net_sales", row: 900, anchor: { column: "region", row: 1 } }, page), null, "the active cell past the page");
});

test("a page is named by the view it was read under, on its connection and as of its time", () => {
	const read = (more, table) => pageReadAs({ ...baseQuery, ...more }, table).rows;
	assert.equal(read({ columns: ["region"] }), read({}), "which columns are shown moves no row");
	for (const more of [{ sort: "region" }, { direction: "desc" }, { search: "west" }, { filters: [{ column: "a", operator: "equals", value: "1" }] }, { pageSize: 100 }]) assert.notEqual(read(more), read({}), JSON.stringify(more));
	assert.notEqual(read({}, { connection: "ANA @ ACME" }), read({}));
	assert.notEqual(read({}, { asOf: "2026-12-01T00:00:00Z" }), read({}));
	const calculated = { key: "__calculated__x", expression: "a*2" };
	assert.equal(editScopeHash({ ...baseQuery, calculatedColumns: [calculated] }), editScopeHash(baseQuery));
	assert.notEqual(pageReadAs({ ...baseQuery, calculatedColumns: [calculated] }).calculated, pageReadAs(baseQuery).calculated);
	assert.deepEqual(["offset:4", "position:2", "ORD-1"].map(isPlaceId), [true, true, false]);
});

test("a column a table rule keeps out is still asked for, to come back when the rule is lifted", () => {
	const keys = projectedColumnKeys({ layoutReady: true, columnLayout: { order: ["a"], hidden: [], withheld: [{ key: "b", after: "a" }] }, calculatedColumns: [], supportsWarehouseFormulas: true });
	assert.deepEqual(keys, ["a", "b"]);
});
