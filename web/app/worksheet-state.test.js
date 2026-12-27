import test from "node:test";
import assert from "node:assert/strict";
import { defaultSelection, savedCollapsed, freshRuntime, isPivotActive, snapshotRuntime } from "./worksheet-state.js";

const view = {
	sort: "region", direction: "desc", thenBy: [], search: "west", searchColumns: ["a"], filters: [{ column: "a", operator: "equals", value: "1" }], pageSize: 100,
	pivot: { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] },
};
const emptyLayout = { order: [], hidden: [], pinned: [], widths: {} };

// A live state with a value in every field a snapshot reads.
function liveState() {
	return {
		page: { rows: [1] }, cursor: "c", pageIndex: 3, cursorHistory: new Map([[1, ""], [3, "c"]]),
		sort: "s", direction: "asc", thenBy: [{ column: "t", direction: "desc" }], search: "q", searchColumns: ["b"], filters: [], pageSize: 50, exactCount: 99, countState: "ready",
		selection: { mode: "rows", anchorRow: 1, anchorColumn: 0, focusRow: 2, focusColumn: 0 },
		pageCache: new Map([["k", 1]]), prefetchGeneration: 4, availableColumns: [{ key: "a" }], layoutReady: true,
		formulas: { f: 1 }, values: { v: 1 }, formats: { m: 1 }, editUndo: [{ label: "a" }], editRedo: [],
		calculatedColumns: [{ key: "__calculated__x" }], querySession: { id: "abc" },
		pageSegments: [{ pageIndex: 3 }], pageRowNumbers: [501], locationBack: [1], locationForward: [],
		pivot: { rows: [], columns: [], measures: [] }, pivotResult: { leaf: {} }, pivotCollapsed: new Set(["y"]),
	};
}

test("a fresh runtime starts with nothing loaded and takes the saved view", () => {
	const fresh = freshRuntime({ view, columnLayout: emptyLayout });
	assert.equal(fresh.page, null);
	assert.equal(fresh.cursor, "");
	assert.equal(fresh.pageIndex, 1);
	assert.deepEqual([...fresh.cursorHistory], [[1, ""]]);
	assert.equal(fresh.sort, "region");
	assert.equal(fresh.direction, "desc");
	assert.equal(fresh.search, "west");
	assert.equal(fresh.pageSize, 100);
	assert.deepEqual(fresh.filters, view.filters);
	assert.equal(fresh.exactCount, null);
	assert.equal(fresh.countState, "idle");
	assert.equal(fresh.formulaEditing, false);
	assert.equal(fresh.querySession, null);
	assert.deepEqual(fresh.pageSegments, []);
	assert.deepEqual(fresh.pivot, view.pivot);
	assert.equal(fresh.pivotResult, null);
});

test("fresh runtimes never share mutable containers", () => {
	const first = freshRuntime({ view, columnLayout: emptyLayout });
	const second = freshRuntime({ view, columnLayout: emptyLayout });
	for (const key of ["cursorHistory", "selection", "pageCache", "prefetches", "availableColumns", "editUndo", "editRedo", "pageSegments", "pageRowNumbers", "locationBack", "locationForward", "pivotCollapsed"]) {
		assert.notEqual(first[key], second[key], `${key} must be a new container for each worksheet`);
	}
	first.editUndo.push("x");
	first.pivotCollapsed.add("g");
	assert.equal(second.editUndo.length, 0, "one worksheet's undo history must not leak into another");
	assert.equal(second.pivotCollapsed.size, 0);
});

test("the layout is ready only when the table already has column order", () => {
	assert.equal(freshRuntime({ view, columnLayout: emptyLayout }).layoutReady, false);
	assert.equal(freshRuntime({ view, columnLayout: { ...emptyLayout, order: ["a"] } }).layoutReady, true);
});

test("the default selection is the top-left cell", () => {
	assert.deepEqual(defaultSelection(), { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	assert.notEqual(defaultSelection(), defaultSelection());
});

test("a snapshot copies the live fields and the scroll position", () => {
	const live = liveState();
	const snapshot = snapshotRuntime(live, 321, 443);
	assert.equal(snapshot.pageIndex, 3);
	assert.equal(snapshot.search, "q");
	assert.equal(snapshot.gridScrollTop, 321);
	assert.equal(snapshot.gridScrollLeft, 443, "across too, so the sheet comes back where it was left");
	assert.equal(snapshotRuntime(live, 0).gridScrollLeft, 0);
	assert.equal(snapshot.page, live.page, "the loaded page is kept by reference, not copied");
	assert.equal(snapshot.editUndo, live.editUndo);
	assert.equal(snapshot.pageCache, live.pageCache);
	assert.deepEqual(snapshot.formulas, { f: 1 });
});

test("a snapshot drops in-flight prefetches but keeps the cache", () => {
	const live = { ...liveState(), prefetches: new Map([["k", Promise.resolve()]]) };
	const snapshot = snapshotRuntime(live, 0);
	assert.equal(snapshot.prefetches.size, 0);
	assert.equal(snapshot.pageCache.size, 1);
});

test("a query session is kept only once the server has given it an id", () => {
	assert.deepEqual(snapshotRuntime(liveState(), 0).querySession, { id: "abc" });
	assert.equal(snapshotRuntime({ ...liveState(), querySession: { id: "" } }, 0).querySession, null);
	assert.equal(snapshotRuntime({ ...liveState(), querySession: null }, 0).querySession, null);
});

test("restoring a snapshot over fresh state gives back everything that was saved", () => {
	const live = liveState();
	const restored = { ...freshRuntime({ view, columnLayout: emptyLayout }), ...snapshotRuntime(live, 5) };
	for (const key of ["page", "cursor", "pageIndex", "sort", "direction", "thenBy", "search", "pageSize", "exactCount", "countState", "selection", "pageSegments", "pivot", "pivotResult", "editUndo"]) {
		assert.deepEqual(restored[key], live[key], `${key} must survive a round trip`);
	}
});

// The reason these live together: a per-worksheet field added to one list but
// not the other would silently leak between worksheets or be lost on switching.
test("fresh state and snapshots cover the same fields, apart from two known differences", () => {
	const fresh = Object.keys(freshRuntime({ view, columnLayout: emptyLayout })).sort();
	const snapshot = Object.keys(snapshotRuntime(liveState(), 0)).sort();
	const onlyFresh = fresh.filter((key) => !snapshot.includes(key));
	const onlySnapshot = snapshot.filter((key) => !fresh.includes(key));
	// formulaEditing is transient UI state: reset on arrival, never saved.
	assert.deepEqual(onlyFresh, ["formulaEditing"]);
	// These four are stored on the worksheet's table, and restored from it, not from a fresh start.
	assert.deepEqual(onlySnapshot, ["calculatedColumns", "formats", "formulas", "notes", "values"]);
});

test("a pivot is active only when fully configured", () => {
	assert.equal(isPivotActive({ rows: ["a"], columns: ["b"], measures: [{ function: "count" }] }), true);
	assert.equal(isPivotActive({ rows: ["a"], columns: [], measures: [{ function: "count" }] }), true, "rows only");
	assert.equal(isPivotActive({ rows: [], columns: ["b"], measures: [{ function: "count" }] }), true, "columns only");
	assert.equal(isPivotActive({ rows: [], columns: [], measures: [{ function: "count" }] }), false);
	assert.equal(isPivotActive({ rows: ["a"], columns: [], measures: [] }), false);
	assert.equal(isPivotActive(null), false);
});

test("a pivot's closed groups come back with its worksheet, but none of a restricted column", () => {
	const pivot = { rows: ["region", "status"], columns: [], measures: [{}] };
	const pivotCollapsed = new Set(["[\"West\"]"]);
	assert.deepEqual(savedCollapsed({ pivot, pivotCollapsed, columnLayout: { restricted: [] } }), ["[\"West\"]"]);
	assert.deepEqual(savedCollapsed({ pivot, pivotCollapsed, columnLayout: { restricted: ["region"] } }), []);
	assert.deepEqual(savedCollapsed({ pivot: { rows: [], columns: [], measures: [] }, pivotCollapsed, columnLayout: {} }), []);
	assert.deepEqual([...freshRuntime({ view: {}, columnLayout: { order: [] }, pivotCollapsed: ["[\"West\"]"] }).pivotCollapsed], ["[\"West\"]"]);
});
