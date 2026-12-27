import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient, rollingPageLimit, setVirtualRowHeight, setVirtualHeaderHeight }, { elements }, load] = await loadBrowserModules(["./state.js", "./elements.js", "./page-loading.js"]);
// These tests work out scroll positions from a 43 px row, whatever the app's default density is.
setVirtualRowHeight(43);
setVirtualHeaderHeight(38);

const toasts = [];
const nodeList = [];
function node() {
	const item = { children: [], attributes: {}, dataset: {}, style: {}, title: "", textContent: "", colSpan: 1, classes: new Set(), addEventListener() {}, replaceChildren(...kids) { item.children = kids; },
		classList: { toggle(name, on) { on ? item.classes.add(name) : item.classes.delete(name); }, add: (...names) => names.forEach((name) => item.classes.add(name)), remove: (...names) => names.forEach((name) => item.classes.delete(name)), contains: (name) => item.classes.has(name) },
		append(...kids) { kids.forEach((kid) => { kid.parent = item; }); item.children.push(...kids); }, prepend(...kids) { kids.forEach((kid) => { kid.parent = item; }); item.children.unshift(...kids); },
		setAttribute(name, value) { item.attributes[name] = value; }, remove() { item.removed = true; if (item.parent) item.parent.children = item.parent.children.filter((kid) => kid !== item); } };
	Object.defineProperty(item, "className", { get: () => [...item.classes].join(" "), set: (value) => { item.classes = new Set(String(value).split(/\s+/).filter(Boolean)); } });
	return item;
}

// A page of `size` rows; rows are { n: <result row number> }.
const makePage = (startRow, size, { next = "", previous, queryId = "q" } = {}) => ({
	columns: [{ key: "n", label: "N", type: "number", width: 100 }],
	availableColumns: [{ key: "n", label: "N", type: "number" }],
	rows: Array.from({ length: size }, (_, index) => ({ n: startRow + index })),
	rowIds: Array.from({ length: size }, (_, index) => `id${startRow + index}`),
	nextCursor: next, previousCursor: previous, queryId, elapsedMs: 5, countMode: "none",
});

let calls;
let requests;
let idle;
function setUp({ pageSize = 3 } = {}) {
	calls = fakeActions({ globalRowNumber: () => 0, renderFormattingToolbar: () => {}, updateLocationHistoryControls: () => {}, renderVirtualRows: () => {} });
	toasts.length = 0;
	requests = [];
	elements.toast = { classList: { add() {}, remove() {} }, set textContent(text) { toasts.push(text); } };
	Object.assign(elements, {
		loadingLabel: { textContent: "" }, loading: node(), connectedTableRefreshState: { textContent: "", className: "" },
		connectedTableName: { value: "" }, connectedTableSource: { textContent: "", title: "" },
		grid: Object.assign(node(), { scrollTop: 0, scrollHeight: 2000, clientHeight: 400, clientWidth: 1000, scrollLeft: 0, focus() {} }),
		body: Object.assign(node(), { querySelectorAll() { return this.children.filter((kid) => kid.classes.has("virtual-loading-row")); }, querySelector: () => null }),
		head: Object.assign(node(), { querySelector: () => null }),
		selectionSummary: { textContent: "" }, reference: { value: "" }, formula: { value: "", classList: { toggle() {} } },
		rowCount: { textContent: "", title: "" }, pagination: node(), visibleRows: { textContent: "" }, previous: { disabled: false }, next: { disabled: false },
	});
	globalThis.document.createElement = () => { const item = node(); nodeList.push(item); return item; };
	globalThis.document.createDocumentFragment = () => node();
	idle = [];
	globalThis.window.requestIdleCallback = (run) => { idle.push(run); run(); };
	globalThis.requestAnimationFrame = () => 0;
	globalThis.cancelAnimationFrame = () => {};
	state.source = "DB.S.T";
	state.pageSize = pageSize;
	state.sort = "";
	state.direction = "asc";
	state.thenBy = [];
	state.search = "";
	state.filters = [];
	state.calculatedColumns = [];
	state.page = null;
	state.pageIndex = 1;
	state.cursor = "";
	state.cursorHistory = new Map([[1, ""]]);
	state.pageSegments = [];
	state.pageRowNumbers = [];
	state.pageCache = new Map();
	state.prefetches = new Map();
	state.prefetchControllers = new Set();
	state.prefetchGeneration = 0;
	state.requestEpoch = 0;
	state.requestController = null;
	state.edgeNavigationPending = false;
	state.exactCount = null;
	state.layoutReady = false;
	state.columnLayout = { order: [], hidden: [], pinned: [], widths: {} };
	state.availableColumns = [];
	state.connectedTableError = "";
	state.pivotResult = null;
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualColumnWindow = { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	state.worksheets = [{ id: "w1", objects: [{ type: "connectedTable", id: "t1", name: "Orders" }], activeObjectId: "t1" }];
	state.activeWorksheetId = "w1";
	state.lastGridScrollTop = 0;
}

// The warehouse: pages by cursor "c2" -> rows 4-6, etc.
function serve(pages) {
	querySessionClient.page = async (query, cursor, signal, epoch) => {
		requests.push({ query, cursor, signal, epoch });
		if (!(cursor in pages)) throw new Error(`no page for cursor "${cursor}"`);
		const page = pages[cursor];
		if (page instanceof Error) throw page;
		return page;
	};
	querySessionClient.pageAtRow = async (query, row, signal, epoch) => { requests.push({ row, epoch }); return pages.atRow; };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const named = (name) => calls.filter((call) => call[0] === name);

test("a snapshot of the query copies the live settings", () => {
	setUp();
	state.sort = "n";
	state.direction = "desc";
	state.search = "x";
	state.filters = [{ column: "n", operator: "gt", value: "1" }];
	state.calculatedColumns = [{ key: "__calculated__a", name: "A", expression: "=1", type: "number", extra: "no" }];
	const snapshot = load.createQuerySnapshot();
	assert.deepEqual(snapshot, {
		source: "DB.S.T", pageSize: 3, sort: "n", direction: "desc", thenBy: [], search: "x", searchColumns: [], filters: [{ column: "n", operator: "gt", value: "1" }], columns: [],
		calculatedColumns: [{ key: "__calculated__a", name: "A", expression: "=1", type: "number" }],
	});
	state.filters[0].value = "changed";
	assert.equal(snapshot.filters[0].value, "1", "the snapshot is independent of later edits");
});

test("a sheet showing a pivot reads its unseen rows without sorting the table", () => {
	setUp();
	state.sort = "n";
	state.direction = "desc";
	state.thenBy = [{ column: "m", direction: "asc" }];
	state.pivot = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "n" }] };
	const snapshot = load.createQuerySnapshot();
	assert.equal(snapshot.sort, "");
	assert.equal(snapshot.direction, "asc");
	assert.deepEqual(snapshot.thenBy, []);
	state.pivot = { rows: [], columns: [], measures: [] };
	assert.equal(load.createQuerySnapshot().sort, "n", "without a pivot the rows are read in the sheet's order");
});

test("the snapshot asks only for the visible columns once the layout is known", () => {
	setUp();
	state.layoutReady = true;
	state.columnLayout = { order: ["a", "b", "c"], hidden: ["b"], pinned: [], widths: {} };
	assert.deepEqual(load.createQuerySnapshot().columns, ["a", "c"]);
});

test("a request context carries the epoch, caches and a snapshot", () => {
	setUp();
	state.requestEpoch = 7;
	const context = load.createRequestContext();
	assert.equal(context.epoch, 7);
	assert.equal(context.cache, state.pageCache);
	assert.equal(context.prefetches, state.prefetches);
	assert.equal(context.query.source, "DB.S.T");
});

test("cursors are remembered by page", () => {
	setUp();
	load.rememberCursor(4, "c4");
	assert.equal(load.cursorForPage(4), "c4");
	assert.equal(load.cursorForPage(5), undefined);
});

test("loading the first page fills the state and draws it", async () => {
	setUp();
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3) });
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(state.page.rows.length, 3);
	assert.deepEqual(state.pageRowNumbers, [1, 2, 3]);
	assert.equal(state.pageIndex, 1);
	assert.equal(state.cursor, "");
	assert.equal(state.pageSegments.length, 1);
	assert.deepEqual({ ...state.selection }, { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	assert.equal(named("render").length, 1);
	assert.equal(elements.grid.scrollTop, 1);
	assert.equal(state.lastGridScrollTop, 1);
	assert.equal(state.connectedTableError, "");
	assert.deepEqual(state.availableColumns.map((column) => column.key), ["n"]);
	assert.equal(state.layoutReady, true);
	const table = state.worksheets[0].objects[0];
	assert.equal(table.lastQueryId, "q");
	assert.equal(table.lastElapsedMS, 5);
	assert.ok(table.lastRefreshedAt);
	assert.ok(named("persistWorkbook").length >= 1);
	assert.equal(elements.loading.classes.has("hidden"), true, "the loading indicator is gone");
	assert.equal(elements.grid.attributes["aria-busy"], "false");
});

test("the next pages are fetched ahead of time, up to the prefetch depth", async () => {
	setUp();
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3, { next: "c4" }), c4: makePage(10, 3) });
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	await settle();
	assert.deepEqual(requests.map((request) => request.cursor), ["", "c2", "c3"], "two pages are prefetched, not three");
	assert.equal(state.pageCache.size, 3);
});

test("a later page number numbers its rows from the page size", async () => {
	setUp();
	serve({ c2: makePage(4, 3) });
	await load.loadPage("c2", { pageIndex: 2 });
	assert.deepEqual(state.pageRowNumbers, [4, 5, 6]);
	assert.equal(state.pageIndex, 2);
	assert.equal(state.cursor, "c2");
});

test("loading with a fresh history replaces the cursor map", async () => {
	setUp();
	state.cursorHistory = new Map([[1, ""], [2, "old"]]);
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1, history: new Map([[1, ""]]) });
	assert.equal(state.cursorHistory.size, 1);
	await load.loadPage("", { pageIndex: 1, history: [""] });
	assert.deepEqual([...state.cursorHistory], [[1, ""]]);
});

test("a page already cached is shown without asking the warehouse", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1 });
	await load.loadPage("", { pageIndex: 1, force: true }); // the layout is known now, so the query asks for its columns
	const before = requests.length;
	state.page = null;
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(requests.length, before);
	assert.equal(state.page.rows.length, 3);
	const table = state.worksheets[0].objects[0];
	table.lastQueryId = "kept";
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(table.lastQueryId, "kept", "a cache hit does not claim a new refresh");
});

test("forcing a load skips the cache", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1 });
	const before = requests.filter((request) => request.cursor === "").length;
	await load.loadPage("", { pageIndex: 1, force: true });
	assert.equal(requests.filter((request) => request.cursor === "").length, before + 1);
});

test("a failed load shows the message and records the error", async () => {
	setUp();
	serve({ "": new Error("Warehouse unavailable") });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual(toasts, ["Warehouse unavailable"]);
	assert.equal(state.connectedTableError, "Warehouse unavailable");
	assert.equal(state.page, null);
	assert.equal(elements.loading.classes.has("hidden"), true);
});

test("an aborted load says nothing", async () => {
	setUp();
	const abort = new Error("aborted");
	abort.name = "AbortError";
	serve({ "": abort });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual(toasts, []);
	assert.equal(state.connectedTableError, "");
});

test("a result that arrives after the request was cancelled is dropped", async () => {
	setUp();
	let release;
	querySessionClient.page = () => new Promise((resolve) => { release = () => resolve(makePage(1, 3)); });
	const pending = load.loadPage("", { pageIndex: 1 });
	load.invalidateAsyncRequests();
	release();
	await pending;
	assert.equal(state.page, null);
	assert.equal(named("render").length, 0);
});

test("starting a new load cancels the one in flight", async () => {
	setUp();
	const signals = [];
	querySessionClient.page = (query, cursor, signal) => { signals.push(signal); return new Promise(() => {}); };
	load.loadPage("", { pageIndex: 1 });
	load.loadPage("c2", { pageIndex: 2 });
	await settle();
	assert.equal(signals[0].aborted, true);
	assert.equal(signals[1].aborted, false);
});

test("a changed table schema resets the saved layout and reloads once", async () => {
	setUp();
	state.layoutReady = true;
	state.columnLayout = { order: ["gone"], hidden: [], pinned: [], widths: {} };
	let attempts = 0;
	querySessionClient.page = async () => {
		attempts += 1;
		if (attempts === 1) throw new Error("unknown projected column: gone");
		return makePage(1, 3);
	};
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	assert.equal(attempts >= 2, true);
	assert.deepEqual(toasts, []);
	assert.equal(state.page.rows.length, 3);
	// ...but a second failure of the same kind is reported rather than looping.
	setUp();
	state.layoutReady = true;
	querySessionClient.page = async () => { throw new Error("unknown projected column: gone"); };
	await load.loadPage("", { pageIndex: 1, projectionFallback: true });
	assert.deepEqual(toasts, ["unknown projected column: gone"]);
});

test("a source that is exactly counted starts the count", async () => {
	setUp();
	const urls = [];
	globalThis.fetch = async (url) => { urls.push(String(url)); return { ok: true, json: async () => ({ rows: 42, elapsedMs: 1 }) }; };
	serve({ "": { ...makePage(1, 3), countMode: "exact" } });
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	assert.ok(urls.some((url) => url.includes("/api/v1/count")), "the exact count is requested");
	state.exactCount = 42;
	urls.length = 0;
	state.pageCache = new Map();
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	assert.equal(urls.some((url) => url.includes("/api/v1/count")), false, "a known count is not fetched again");
});

test("an edge load shows a spinner row at the edge until the page arrives", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	nodeList.length = 0;
	const pending = load.loadPage("", { pageIndex: 1, edge: "next" });
	const row = nodeList.find((item) => item.className.includes("virtual-loading-row"));
	assert.ok(row, "a loading row is added");
	assert.ok(row.className.includes("virtual-loading-next"));
	assert.equal(elements.body.children.at(-1), row);
	await pending;
});

test("resetting the paging forgets the results and loads the first page again", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	state.pivotResult = {};
	state.querySession = { id: "s" };
	state.locationBack = ["A1"];
	state.locationForward = ["B2"];
	state.pageCache = new Map([["k", makePage(1, 3)]]);
	state.prefetches = new Map([["k", Promise.resolve()]]);
	const generation = state.prefetchGeneration;
	const epoch = state.requestEpoch;
	load.resetPaging("Sorting…", { clearCache: true });
	assert.equal(state.pivotResult, null);
	assert.equal(state.querySession, null);
	assert.deepEqual([state.locationBack, state.locationForward], [[], []]);
	assert.equal(state.prefetchGeneration, generation + 1);
	assert.equal(state.requestEpoch, epoch + 1);
	assert.equal(state.pageCache.size, 0);
	assert.equal(state.prefetches.size, 0);
	assert.equal(named("updateLocationHistoryControls").length, 1);
	assert.ok(named("persistWorkbook").length >= 1);
	assert.equal(elements.loadingLabel.textContent, "Sorting…");
	await settle();
	assert.equal(state.page.rows.length, 3);
});

test("a sort keeps the grid scrolled across, so the sorted column stays in view", async () => {
	setUp();
	// Six columns 200px wide: D (600-800) is in view when scrolled 300px across.
	const wide = () => {
		const page = makePage(1, 3);
		const columns = ["a", "b", "c", "d", "e", "f"].map((key) => ({ key, label: key.toUpperCase(), type: "number", width: 200 }));
		return { ...page, columns, availableColumns: columns, rows: page.rows.map((row) => Object.fromEntries(columns.map((column) => [column.key, row.n]))) };
	};
	serve({ "": wide() });
	state.page = wide();
	state.pageRowNumbers = [1, 2, 3];
	elements.grid.scrollWidth = 1400;
	// The whole column picked from its header, as its menu does before Sort.
	state.selection = { mode: "columns", anchorRow: 2, anchorColumn: 3, focusRow: 0, focusColumn: 3 };
	elements.grid.scrollLeft = 300;
	load.resetPaging("Sorting…");
	await settle();
	assert.equal(elements.grid.scrollLeft, 300);
	// The active cell stays in sight: A1 active brings column A back.
	state.selection = { mode: "cell", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	elements.grid.scrollLeft = 300;
	load.resetPaging("Filtering…");
	await settle();
	assert.equal(elements.grid.scrollLeft, 0);
	// A fresh read of the table, with no cell to keep, starts at column A.
	elements.grid.scrollLeft = 300;
	await load.loadPage("", { pageIndex: 1, force: true });
	assert.equal(elements.grid.scrollLeft, 0);
});

test("resetting without clearing keeps the page cache", () => {
	setUp();
	serve({ "": makePage(1, 3) });
	state.pageCache = new Map([["k", makePage(1, 3)]]);
	load.resetPaging("Reloading…");
	assert.equal(state.pageCache.size, 1);
});

test("cancelling everything bumps the epoch and aborts what is running", () => {
	setUp();
	const aborted = [];
	const controller = (name) => ({ abort: () => aborted.push(name) });
	state.requestController = controller("request");
	state.countController = controller("count");
	state.pivotController = controller("pivot");
	state.distinctValueController = controller("distinct");
	const prefetch = controller("prefetch");
	state.prefetchControllers = new Set([prefetch]);
	state.countPollTimer = setTimeout(() => {}, 100000);
	state.edgeNavigationPending = true;
	state.virtualRenderFrame = 9;
	let cancelledFrame = 0;
	globalThis.cancelAnimationFrame = (frame) => { cancelledFrame = frame; };
	load.invalidateAsyncRequests();
	assert.deepEqual(aborted.sort(), ["count", "distinct", "pivot", "prefetch", "request"]);
	assert.equal(state.requestEpoch, 1);
	assert.equal(state.countPollTimer, 0);
	assert.equal(state.edgeNavigationPending, false);
	assert.equal(state.prefetchControllers.size, 0);
	assert.equal(state.virtualRenderFrame, 0);
	assert.equal(cancelledFrame, 9);
});

test("the loading indicator shows and hides, naming what is happening", () => {
	setUp();
	load.setLoading(true, "Querying…");
	assert.equal(elements.loadingLabel.textContent, "Querying…");
	assert.equal(elements.loading.classes.has("hidden"), false);
	assert.equal(elements.grid.attributes["aria-busy"], "true");
	assert.equal(elements.connectedTableRefreshState.textContent, "Querying…");
	assert.equal(elements.connectedTableRefreshState.className, "querying");
	load.setLoading(false);
	assert.equal(elements.loading.classes.has("hidden"), true);
	assert.equal(elements.grid.attributes["aria-busy"], "false");
	assert.equal(elements.connectedTableRefreshState.textContent, "Not queried yet", "the header goes back to its resting text");
	load.setLoading(true);
	assert.equal(elements.loadingLabel.textContent, "Querying warehouse…");
});

test("the row number follows the loaded rows, then the page size", () => {
	setUp();
	state.pageRowNumbers = [101, 102];
	assert.equal(load.globalRowNumber(1), 102);
	state.pageIndex = 3;
	assert.equal(load.globalRowNumber(5), 2 * 3 + 5 + 1);
});

test("the first visible row follows the scroll position", () => {
	setUp();
	state.page = makePage(1, 50);
	elements.grid.scrollTop = 38 + 43 * 10;
	assert.equal(load.visibleRowIndex(), 10);
	state.page = null;
	assert.equal(load.visibleRowIndex(), 0);
});

test("scrolling updates which page the viewport is on", () => {
	setUp();
	state.page = makePage(1, 12);
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	state.pageSegments = [0, 1, 2, 3].map((index) => ({ cursor: `c${index}`, pageIndex: index + 1, page: makePage(index * 3 + 1, 3) }));
	elements.grid.scrollTop = 38 + 43 * 7;
	load.updateVisiblePageFromViewport();
	assert.equal(state.pageIndex, 3);
	assert.equal(state.cursor, "c2");
	state.page = null;
	state.pageIndex = 9;
	load.updateVisiblePageFromViewport();
	assert.equal(state.pageIndex, 9, "nothing loaded, nothing to track");
});

test("jumping to a loaded page scrolls to where it starts", () => {
	setUp();
	state.page = makePage(1, 9);
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	state.pageSegments = [0, 1, 2].map((index) => ({ cursor: `c${index}`, pageIndex: index + 1, page: makePage(index * 3 + 1, 3) }));
	assert.equal(load.scrollToLoadedPage(2), true);
	assert.equal(elements.grid.scrollTop, 38 + 3 * 43);
	assert.equal(state.lastGridScrollTop, elements.grid.scrollTop);
	assert.equal(load.scrollToLoadedPage(1), true);
	assert.equal(elements.grid.scrollTop, 38, "the first page is not exactly at the top so the grid can still scroll up");
	assert.equal(load.scrollToLoadedPage(7), false);
});

function loaded(pages) {
	setUp();
	serve(pages);
	return load.loadPage("", { pageIndex: 1 }).then(settle);
}

test("rolling forward appends the next page and keeps the scroll place", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3) });
	elements.grid.scrollTop = 200;
	assert.equal(await load.loadRollingPage("next"), true);
	assert.equal(state.page.rows.length, 6);
	assert.deepEqual(state.pageRowNumbers, [1, 2, 3, 4, 5, 6]);
	assert.equal(state.pageSegments.length, 2);
	assert.equal(state.cursorHistory.get(2), "c2");
	assert.equal(state.page.nextCursor, "c3");
	assert.equal(state.edgeNavigationPending, false);
	assert.equal(elements.grid.attributes["aria-busy"], "false");
	assert.equal(named("render").length >= 2, true);
});

test("rolling past the limit drops the oldest page and moves the selection with the rows", async () => {
	const pages = { "": makePage(1, 3, { next: "c2" }) };
	for (let index = 2; index <= rollingPageLimit + 1; index += 1) pages[`c${index}`] = makePage((index - 1) * 3 + 1, 3, { next: `c${index + 1}` });
	await loaded(pages);
	for (let index = 0; index < rollingPageLimit - 1; index += 1) assert.equal(await load.loadRollingPage("next"), true);
	assert.equal(state.pageSegments.length, rollingPageLimit);
	state.selection = { mode: "cells", anchorRow: 4, anchorColumn: 0, focusRow: 4, focusColumn: 0 };
	assert.equal(await load.loadRollingPage("next"), true);
	assert.equal(state.pageSegments.length, rollingPageLimit);
	assert.equal(state.pageSegments[0].pageIndex, 2, "the first page was evicted");
	assert.equal(state.page.rows.length, rollingPageLimit * 3);
	assert.equal(state.pageRowNumbers[0], 4);
	assert.equal(state.selection.anchorRow, 1, "the selection still points at the same row");
});

test("rolling back loads the page before the first one", async () => {
	setUp();
	serve({ c2: makePage(4, 3, { next: "c3", previous: "" }), "": makePage(1, 3, { next: "c2" }), c3: makePage(7, 3) });
	await load.loadPage("c2", { pageIndex: 2, history: new Map([[2, "c2"]]) });
	state.cursorHistory.set(1, "");
	elements.grid.scrollTop = 50;
	assert.equal(await load.loadRollingPage("previous"), true);
	assert.equal(state.pageSegments[0].pageIndex, 1);
	assert.deepEqual(state.pageRowNumbers.slice(0, 3), [1, 2, 3]);
	assert.ok(elements.grid.scrollTop > 50, "the scroll position moves down by the added rows");
});

test("there is nothing to roll to at the ends or while another roll runs", async () => {
	await loaded({ "": makePage(1, 3) });
	assert.equal(await load.loadRollingPage("next"), undefined, "no next cursor");
	assert.equal(await load.loadRollingPage("previous"), undefined, "already on page 1");
	state.pageSegments = [];
	assert.equal(await load.loadRollingPage("next"), undefined, "no segments");
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.edgeNavigationPending = true;
	assert.equal(await load.loadRollingPage("next"), undefined, "a roll is already running");
	state.edgeNavigationPending = false;
	state.page = null;
	assert.equal(await load.loadRollingPage("next"), undefined, "no page");
});

test("a failed roll reports the error and lets the user try again", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: new Error("Timed out") });
	assert.equal(await load.loadRollingPage("next"), false);
	assert.deepEqual(toasts, ["Timed out"]);
	assert.equal(state.edgeNavigationPending, false);
	assert.equal(state.page.rows.length, 3);
});

test("a roll that was cancelled changes nothing", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.pageCache = new Map();
	let release;
	querySessionClient.page = () => new Promise((resolve) => { release = () => resolve(makePage(4, 3)); });
	const roll = load.loadRollingPage("next");
	load.invalidateAsyncRequests();
	release();
	assert.ok(!(await roll));
	assert.equal(state.page.rows.length, 3);
});

test("after a roll the grid checks whether it is resting at an edge and rolls on", async () => {
	setUp();
	const frames = [];
	globalThis.requestAnimationFrame = (run) => { frames.push(run); return 1; };
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3) });
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	await load.loadRollingPage("next");
	assert.equal(frames.length, 1);
	// The viewport is within 96px of the bottom: the next page is requested.
	elements.grid.scrollTop = 1900;
	elements.grid.scrollHeight = 2300;
	elements.grid.clientHeight = 400;
	frames[0]();
	await settle();
	assert.equal(state.pageSegments.length, 3);
});

test("at the top edge of a later page the grid rolls back", async () => {
	setUp();
	const frames = [];
	globalThis.requestAnimationFrame = (run) => { frames.push(run); return 1; };
	serve({ c2: makePage(4, 3, { next: "c3", previous: "" }), "": makePage(1, 3, { next: "c2" }), c3: makePage(7, 3) });
	await load.loadPage("c2", { pageIndex: 2, history: new Map([[2, "c2"], [1, ""]]) });
	await settle();
	await load.loadRollingPage("next");
	elements.grid.scrollTop = 10;
	elements.grid.scrollHeight = 5000;
	frames.at(-1)();
	await settle();
	assert.equal(state.pageSegments[0].pageIndex, 1);
});

test("a viewport in the middle of the rows does not roll", async () => {
	setUp();
	const frames = [];
	globalThis.requestAnimationFrame = (run) => { frames.push(run); return 1; };
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3) });
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	await load.loadRollingPage("next");
	const segments = state.pageSegments.length;
	elements.grid.scrollTop = 500;
	elements.grid.scrollHeight = 3000;
	frames[0]();
	await settle();
	assert.equal(state.pageSegments.length, segments);
});

test("a page found by row number is read through the session", async () => {
	setUp();
	serve({ atRow: makePage(500, 3) });
	const context = load.createRequestContext();
	const page = await load.getPageAtRow(500, new AbortController().signal, context);
	assert.equal(page.rows[0].n, 500);
});

test("composing the rolling page joins the loaded segments", () => {
	setUp();
	state.page = makePage(1, 3);
	state.pageSegments = [{ cursor: "", pageIndex: 1, page: makePage(1, 3, { next: "c2" }) }, { cursor: "c2", pageIndex: 2, page: makePage(4, 3, { next: "c3" }) }];
	const composed = load.composeRollingPage(makePage(4, 3, { next: "c3" }));
	assert.equal(composed.rows.length, 6);
	assert.deepEqual(state.pageRowNumbers, [1, 2, 3, 4, 5, 6]);
	assert.equal(composed.nextCursor, "c3");
});

test("remembering a page keeps only the most recent ones", () => {
	setUp();
	const cache = new Map();
	for (let index = 0; index < 15; index += 1) load.rememberPage(cache, `k${index}`, makePage(1, 1));
	assert.equal(cache.size, 10);
	assert.equal(cache.has("k0"), false);
	assert.equal(cache.has("k14"), true);
});

// ---- Behaviour the first pass left unpinned ----
const { pageCacheKey } = await import("./paging.js");
const hang = () => { const request = {}; request.promise = new Promise((resolve, reject) => { request.resolve = resolve; request.reject = reject; }); return request; };
const edgeRows = () => elements.body.children.filter((row) => row.classes.has("virtual-loading-row"));

test("a Map history is used as given and a list history starts from its first cursor", async () => {
	setUp();
	serve({ "": makePage(1, 3), x: makePage(1, 3) });
	const history = new Map([[1, ""], [2, "c2"]]);
	await load.loadPage("", { pageIndex: 1, history });
	assert.equal(state.cursorHistory, history);
	await load.loadPage("x", { pageIndex: 1, history: ["x"] });
	assert.deepEqual([...state.cursorHistory], [[1, "x"]]);
});

test("forcing a load asks the warehouse even when the page is cached", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1 });
	await load.loadPage("", { pageIndex: 1 });
	const before = requests.length;
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(requests.length, before, "cached");
	await load.loadPage("", { pageIndex: 1, force: true });
	assert.equal(requests.length, before + 1, "forced");
});

test("a successful load clears an earlier error and resets what the page showed", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	state.connectedTableError = "old";
	state.pivotResult = {};
	state.selection = { mode: "cells", anchorRow: 2, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	state.edgeNavigationPending = true;
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(state.connectedTableError, "");
	assert.equal(state.pivotResult, null);
	assert.equal(state.selection.focusRow, 0);
	assert.equal(state.edgeNavigationPending, false);
});

test("the loading indicator is on while a page is fetched and not for a cached page", async () => {
	setUp();
	const request = hang();
	querySessionClient.page = () => request.promise;
	const pending = load.loadPage("", { pageIndex: 2, message: "Fetching…" });
	assert.equal(elements.loading.classes.has("hidden"), false);
	assert.equal(elements.loadingLabel.textContent, "Fetching…");
	request.resolve(makePage(4, 3));
	await pending;
	assert.equal(elements.loading.classes.has("hidden"), true);
	setUp();
	const slow = hang();
	querySessionClient.page = () => slow.promise;
	const named2 = load.loadPage("", { pageIndex: 2 });
	assert.equal(elements.loadingLabel.textContent, "Loading page 2…", "the default message names the page");
	slow.resolve(makePage(4, 3));
	await named2;
});

test("a result that arrives after the epoch moved on is dropped and not cached", async () => {
	setUp();
	const request = hang();
	querySessionClient.page = () => request.promise;
	const pending = load.loadPage("", { pageIndex: 1 });
	state.requestEpoch += 1;
	request.resolve(makePage(1, 3));
	await pending;
	assert.equal(state.page, null);
	assert.equal(state.pageCache.size, 0);
});

test("the session is asked with the current epoch and the row asked for", async () => {
	setUp();
	state.requestEpoch = 4;
	serve({ "": makePage(1, 3), atRow: makePage(500, 3) });
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(requests[0].epoch, 4);
	await load.getPageAtRow(500, new AbortController().signal, load.createRequestContext());
	assert.deepEqual(requests.at(-1), { row: 500, epoch: 4 });
});

test("a page's columns come from what the source reports, plus calculated ones, laid out by the saved layout", async () => {
	setUp();
	state.calculatedColumns = [{ key: "__calculated__x", name: "X", expression: "=1", type: "number", id: "1" }];
	state.columnLayout = { order: ["b", "a"], hidden: [], pinned: [], widths: {} };
	const page = makePage(1, 3);
	page.columns = [{ key: "a", label: "A", type: "text", width: 90 }, { key: "b", label: "B", type: "text", width: 90 }];
	page.availableColumns = [{ key: "a", label: "A", type: "text" }, { key: "b", label: "B", type: "text" }, { key: "gone", label: "Gone", calculated: true }];
	serve({ "": page });
	await load.loadPage("", { pageIndex: 1 });
	const keys = state.availableColumns.map((column) => column.key);
	assert.deepEqual(keys.slice(0, 2), ["a", "b"]);
	assert.equal(keys.includes("gone"), false, "calculated columns the page reports are replaced by the worksheet's own");
	assert.equal(keys.includes("__calculated__x"), true);
	assert.deepEqual(state.page.columns.map((column) => column.key).slice(0, 2), ["b", "a"], "the layout orders the columns");
	// Without availableColumns the page's own columns are the source columns.
	setUp();
	const bare = makePage(1, 3);
	bare.availableColumns = [];
	serve({ "": bare });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual(state.availableColumns.map((column) => column.key), ["n"]);
});

test("the page is cached under its query", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1 });
	assert.ok(state.pageCache.size >= 1);
});

test("the end of a page can be shown first and a cell focused", async () => {
	setUp();
	elements.grid.scrollHeight = 5000;
	elements.grid.clientHeight = 400;
	const page = makePage(1, 3);
	page.columns.push({ key: "m", label: "M", type: "number", width: 100 });
	page.availableColumns.push({ key: "m", label: "M", type: "number" });
	serve({ "": page });
	await load.loadPage("", { pageIndex: 1, scrollPosition: "end", focusColumn: 1, focusRow: "end" });
	assert.equal(elements.grid.scrollTop, 5000 - 400 - 2);
	assert.equal(state.lastGridScrollTop, 5000 - 400 - 2);
	assert.deepEqual({ r: state.selection.focusRow, c: state.selection.focusColumn }, { r: 2, c: 1 });
	await load.loadPage("", { pageIndex: 1, focusColumn: 1 });
	assert.deepEqual({ r: state.selection.focusRow, c: state.selection.focusColumn }, { r: 0, c: 1 });
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(state.selection.focusColumn, 0);
});

test("a loaded page draws its rows and tracks where the viewport is", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	state.pageIndex = 9;
	await load.loadPage("", { pageIndex: 1 });
	assert.ok(elements.body.children.length > 0, "the rows are drawn");
	assert.equal(elements.visibleRows.textContent === "", false, "the status line is refreshed");
});

test("an asynchronous count is requested once, and not when it is already known", async () => {
	setUp();
	const calls2 = [];
	globalThis.fetch = async (url, options = {}) => { calls2.push([String(url), options.method || "GET"]); return { ok: true, json: async () => ({ state: "queued" }) }; };
	serve({ "": { ...makePage(1, 3), countMode: "async" } });
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	assert.ok(calls2.some(([url, method]) => url.includes("/api/v1/counts") && method === "POST"));
	state.exactCount = 9;
	calls2.length = 0;
	state.pageCache = new Map();
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	assert.equal(calls2.length, 0);
});

test("a schema error is only recovered from when a layout was in use, and only for that error", async () => {
	setUp();
	state.layoutReady = false;
	serve({ "": new Error("unknown projected column: x") });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual(toasts, ["unknown projected column: x"], "no layout, no retry");
	setUp();
	state.layoutReady = true;
	serve({ "": new Error("something else") });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual(toasts, ["something else"]);
	assert.equal(requests.length, 1, "other errors are not retried");
});

test("recovering from a schema change forgets the saved layout", async () => {
	setUp();
	state.layoutReady = true;
	state.columnLayout = { order: ["n", "gone"], hidden: ["n"], pinned: ["n"], widths: { n: 500 } };
	let attempts = 0;
	querySessionClient.page = async () => { attempts += 1; if (attempts === 1) throw new Error("unknown projected column: gone"); return makePage(1, 3); };
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	assert.deepEqual(state.columnLayout.hidden, []);
	assert.deepEqual(state.columnLayout.pinned, []);
	assert.deepEqual(state.columnLayout.widths, {});
});

test("columns are only requested once the layout is known, and calculated columns bring their sources", () => {
	setUp();
	state.columnLayout = { order: ["a", "__calculated__x"], hidden: [], pinned: [], widths: {} };
	state.calculatedColumns = [{ key: "__calculated__x", name: "X", expression: "=b", type: "number", dependencies: ["b"] }];
	state.layoutReady = false;
	assert.deepEqual(load.createQuerySnapshot().columns, []);
	state.layoutReady = true;
	assert.deepEqual(load.createQuerySnapshot().columns, ["a", "__calculated__x", "b"]);
	state.page = { supportsWarehouseFormulas: true };
	assert.deepEqual(load.createQuerySnapshot().columns, ["a", "__calculated__x"], "the warehouse computes it itself");
});

test("a page that is being prefetched is awaited rather than requested again", async () => {
	setUp();
	const prefetch = hang();
	state.prefetches.set(pageCacheKey("c2", load.createQuerySnapshot()), prefetch.promise);
	serve({ c2: makePage(4, 3) });
	const pending = load.loadPage("c2", { pageIndex: 2 });
	prefetch.resolve(makePage(4, 3));
	await pending;
	assert.equal(requests.length, 0);
	assert.equal(state.page.rows[0].n, 4);
});

function idleOnly() {
	// Hold prefetching back until the test lets it run.
	globalThis.window.requestIdleCallback = (run) => { idle.push(run); };
}

test("prefetching does nothing for a result that has no next page", async () => {
	setUp();
	idleOnly();
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1 });
	assert.equal(idle.length, 0);
});

test("prefetching is dropped when the request or generation changed in the meantime", async () => {
	setUp();
	idleOnly();
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	await load.loadPage("", { pageIndex: 1 });
	state.prefetchGeneration += 1;
	idle[0]();
	await settle();
	assert.deepEqual(requests.map((request) => request.cursor), [""], "a new generation stops it");
	setUp();
	idleOnly();
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	await load.loadPage("", { pageIndex: 1 });
	state.requestEpoch += 1;
	idle[0]();
	await settle();
	assert.deepEqual(requests.map((request) => request.cursor), [""], "a new epoch stops it");
});

test("prefetching continues from pages that are already cached and does not fetch them again", async () => {
	setUp();
	idleOnly();
	serve({ "": makePage(1, 3, { next: "c2" }), c3: makePage(7, 3) });
	const loadTimeQuery = load.createQuerySnapshot();
	await load.loadPage("", { pageIndex: 1 });
	state.pageCache.set(pageCacheKey("c2", loadTimeQuery), makePage(4, 3, { next: "c3" }));
	idle[0]();
	await settle();
	assert.deepEqual(requests.map((request) => request.cursor), ["", "c3"]);
});

test("a prefetch in flight is tracked and shared, then forgotten when done", async () => {
	setUp();
	idleOnly();
	const request = hang();
	querySessionClient.page = (query, cursor) => { requests.push({ cursor }); return cursor === "" ? Promise.resolve(makePage(1, 3, { next: "c2" })) : request.promise; };
	const loadTimeQuery = load.createQuerySnapshot();
	await load.loadPage("", { pageIndex: 1 });
	idle[0]();
	await settle();
	const key = pageCacheKey("c2", loadTimeQuery);
	assert.equal(state.prefetches.has(key), true, "other loads can wait on it");
	assert.equal(state.prefetchControllers.size, 1, "it can be cancelled");
	const before = requests.length;
	state.layoutReady = false;
	state.columnLayout = { order: [], hidden: [], pinned: [], widths: {} };
	const second = load.loadPage("c2", { pageIndex: 2 });
	await settle();
	assert.equal(requests.length, before, "a second request joins the first");
	request.resolve(makePage(4, 3));
	await second;
	await settle();
	assert.equal(state.prefetches.size, 0);
	assert.equal(state.prefetchControllers.size, 0);
});

test("a failed prefetch is forgotten quietly", async () => {
	setUp();
	idleOnly();
	serve({ "": makePage(1, 3, { next: "c2" }), c2: new Error("boom") });
	await load.loadPage("", { pageIndex: 1 });
	idle[0]();
	await settle();
	assert.deepEqual(toasts, []);
	assert.equal(state.prefetches.size, 0);
	assert.equal(state.prefetchControllers.size, 0);
});

test("without idle callbacks prefetching waits a moment instead", async () => {
	setUp();
	delete globalThis.window.requestIdleCallback;
	const timers = [];
	const realSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = (run, delay) => { timers.push(delay); return realSetTimeout(run, 0); };
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	await load.loadPage("", { pageIndex: 1 });
	globalThis.setTimeout = realSetTimeout;
	assert.ok(timers.includes(350));
});

function hold(cursors) {
	const held = {};
	querySessionClient.page = (query, cursor, signal) => {
		requests.push({ cursor, signal });
		if (cursors[cursor] instanceof Promise) return cursors[cursor];
		return Promise.resolve(cursors[cursor]);
	};
	return held;
}

test("a roll in progress is marked, shows a spinner and can be cancelled", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.pageCache = new Map();
	const request = hang();
	hold({ c2: request.promise });
	const roll = load.loadRollingPage("next");
	assert.equal(state.edgeNavigationPending, true);
	assert.equal(edgeRows().length, 1);
	assert.ok(state.requestController);
	load.invalidateAsyncRequests();
	assert.equal(requests.at(-1).signal.aborted, true);
	request.resolve(makePage(4, 3));
	await roll;
});

test("a roll to a cached page needs no spinner and no request", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.pageCache = new Map([[pageCacheKey("c2", load.createQuerySnapshot()), makePage(4, 3)]]);
	state.prefetches = new Map();
	const before = requests.length;
	await load.loadRollingPage("next");
	assert.equal(requests.length, before);
	assert.equal(edgeRows().length, 0);
});

test("a roll whose epoch moved on is dropped", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.pageCache = new Map();
	const request = hang();
	hold({ c2: request.promise });
	const roll = load.loadRollingPage("next");
	state.requestEpoch += 1;
	request.resolve(makePage(4, 3));
	await roll;
	assert.equal(state.page.rows.length, 3);
});

test("each roll asks for the page after the last loaded one", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3) });
	await load.loadRollingPage("next");
	state.pageCache = new Map();
	state.prefetches = new Map();
	requests.length = 0;
	await load.loadRollingPage("next");
	assert.deepEqual(requests.map((request) => request.cursor), ["c3"]);
});

test("rolling back uses the remembered cursor when the page has no previous cursor", async () => {
	setUp();
	serve({ c2: makePage(4, 3, { next: "c3" }), "": makePage(1, 3, { next: "c2" }) });
	await load.loadPage("c2", { pageIndex: 2, history: new Map([[2, "c2"], [1, ""]]) });
	state.pageCache = new Map();
	state.prefetches = new Map();
	requests.length = 0;
	assert.equal(state.page.previousCursor, undefined);
	assert.equal(await load.loadRollingPage("previous"), true);
	assert.equal(state.pageSegments[0].pageIndex, 1);
	assert.equal(requests[0].cursor, "");
});

test("rolling back from the first page or without a known cursor does nothing", async () => {
	setUp();
	serve({ "": makePage(1, 3, { next: "c2", previous: "" }) });
	await load.loadPage("", { pageIndex: 1 });
	requests.length = 0;
	assert.equal(await load.loadRollingPage("previous"), undefined);
	setUp();
	serve({ c5: makePage(13, 3, { next: "c6" }) });
	await load.loadPage("c5", { pageIndex: 5, history: new Map([[5, "c5"]]) });
	requests.length = 0;
	assert.equal(await load.loadRollingPage("previous"), undefined, "the cursor for page 4 is unknown");
	assert.equal(requests.length, 0);
});

test("a rolled page is merged with its columns and the cursor to the one before", () => {
	setUp();
	state.page = makePage(4, 3);
	state.page.columns = [{ key: "kept" }];
	state.cursorHistory = new Map([[1, "c1"]]);
	state.pageSegments = [{ cursor: "c2", pageIndex: 2, page: makePage(4, 3, { next: "c3" }) }];
	const composed = load.composeRollingPage(makePage(4, 3, { next: "c3" }));
	assert.deepEqual(composed.columns, [{ key: "kept" }]);
	assert.equal(composed.previousCursor, "c1");
});

test("a finished roll leaves the grid, the selection and the caches in step", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3) });
	state.formulaValueCache.set("x", 1);
	state.pageIndex = 9;
	state.lastGridScrollTop = -1;
	elements.grid.scrollTop = 0;
	idle.length = 0;
	elements.connectedTableRefreshState.textContent = "";
	await load.loadRollingPage("next");
	assert.equal(state.formulaValueCache.size, 0);
	assert.equal(elements.grid.scrollTop, 1);
	assert.equal(state.lastGridScrollTop, 1);
	assert.equal(state.pageIndex, 1, "the visible page is worked out again");
	assert.ok(elements.body.children.length > 0, "the rows are drawn");
	assert.ok(idle.length >= 1, "the next page is prefetched");
	assert.equal(state.requestController, null);
	assert.ok(elements.connectedTableRefreshState.textContent.startsWith("Refreshed"), "the header shows the refresh");
});

test("a roll works with no connected table to update", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.worksheets = [];
	assert.equal(await load.loadRollingPage("next"), true);
});

test("a roll that was aborted is not reported, and a failed one clears its spinner", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: Object.assign(new Error("aborted"), { name: "AbortError" }) });
	state.pageCache = new Map();
	await load.loadRollingPage("next");
	assert.deepEqual(toasts, []);
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: new Error("nope") });
	state.pageCache = new Map();
	await load.loadRollingPage("next");
	assert.deepEqual(toasts, ["nope"]);
	assert.equal(edgeRows().length, 0);
	assert.equal(elements.grid.attributes["aria-busy"], "false");
	assert.equal(state.requestController, null);
});

test("a roll does not clear the controller of a newer request", async () => {
	await loaded({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3) });
	state.pageCache = new Map();
	const request = hang();
	hold({ c2: request.promise });
	const roll = load.loadRollingPage("next");
	const other = new AbortController();
	state.requestController = other;
	request.resolve(makePage(4, 3));
	await roll;
	assert.equal(state.requestController, other);
});

test("resting within reach of the bottom rolls on, further away does not", async () => {
	setUp();
	const frames = [];
	globalThis.requestAnimationFrame = (run) => { frames.push(run); return 1; };
	serve({ "": makePage(1, 3, { next: "c2" }), c2: makePage(4, 3, { next: "c3" }), c3: makePage(7, 3, { next: "c4" }), c4: makePage(10, 3) });
	await load.loadPage("", { pageIndex: 1 });
	await settle();
	await load.loadRollingPage("next");
	const segments = state.pageSegments.length;
	elements.grid.scrollTop = 600;
	elements.grid.scrollHeight = 1050; // 50px left: within the 96px reach
	frames.at(-1)();
	await settle();
	assert.equal(state.pageSegments.length, segments + 1);
});

test("cancelling stops a pending suggestion lookup", async () => {
	setUp();
	let fired = false;
	state.distinctValueTimer = setTimeout(() => { fired = true; }, 20);
	load.invalidateAsyncRequests();
	await new Promise((resolve) => setTimeout(resolve, 40));
	assert.equal(fired, false);
});

test("an edge spinner is one row spanning the grid, with an icon and the message, at the right end", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	nodeList.length = 0;
	elements.body.children = [node()];
	const request = hang();
	querySessionClient.page = () => request.promise;
	const first = load.loadPage("", { pageIndex: 1, edge: "previous", message: "Going up…" });
	const second = load.loadPage("", { pageIndex: 1, edge: "previous", message: "Going up…" });
	assert.equal(edgeRows().length, 1, "spinners do not pile up");
	const row = edgeRows()[0];
	assert.equal(elements.body.children[0], row, "a previous-edge spinner is first");
	const cell = row.children[0];
	assert.equal(cell.colSpan, 2);
	assert.equal(cell.children[0].className, "loading-spinner");
	assert.equal(cell.children[1].textContent, "Going up…");
	assert.equal(elements.grid.attributes["aria-busy"], "true");
	assert.equal(elements.connectedTableRefreshState.textContent, "Going up…");
	assert.equal(elements.connectedTableRefreshState.className, "querying");
	request.resolve(makePage(1, 3));
	await Promise.all([first, second]);
	assert.equal(edgeRows().length, 0, "the spinner is removed afterwards");
	const bottom = load.loadPage("", { pageIndex: 1, edge: "next", force: true });
	assert.equal(elements.body.children.at(-1), edgeRows()[0], "a next-edge spinner is last");
	state.page = { columns: [1, 2, 3, 4] };
	await bottom;
});

test("resetting the paging starts from a fresh cursor history", async () => {
	setUp();
	serve({ "": makePage(1, 3) });
	state.cursorHistory = new Map([[1, ""], [2, "x"]]);
	load.resetPaging("Again");
	await settle();
	assert.equal(state.cursorHistory.size, 1);
});

test("the first visible row ignores the header, which stays put while rows scroll under it", () => {
	setUp();
	state.page = makePage(1, 50);
	elements.grid.scrollTop = 43 * 10 - 1;
	assert.equal(load.visibleRowIndex(), 9);
	elements.grid.scrollTop = 43 * 10;
	assert.equal(load.visibleRowIndex(), 10);
});

test("jumping to a loaded page redraws the rows and works out the visible page", () => {
	setUp();
	state.page = makePage(1, 9);
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	state.pageSegments = [0, 1, 2].map((index) => ({ cursor: `c${index}`, pageIndex: index + 1, page: makePage(index * 3 + 1, 3) }));
	state.pageIndex = 9;
	elements.body.children = [];
	state.page.columns = makePage(1, 1).columns;
	load.scrollToLoadedPage(3);
	assert.equal(state.pageIndex, 3);
	assert.ok(elements.body.children.length > 0);
});

test("columns the page leaves out are still offered when the source reports them", async () => {
	setUp();
	const page = makePage(1, 3);
	page.availableColumns = [{ key: "n", label: "N", type: "number" }, { key: "hidden", label: "Hidden", type: "text" }];
	serve({ "": page });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual(state.availableColumns.map((column) => column.key), ["n", "hidden"]);
});

test("a snapshot carries the chosen search columns as a copy", () => {
	setUp();
	state.searchColumns = ["a", "b"];
	const snapshot = load.createQuerySnapshot();
	assert.deepEqual(snapshot.searchColumns, ["a", "b"]);
	state.searchColumns.push("c");
	assert.deepEqual(snapshot.searchColumns, ["a", "b"], "later changes do not reach a snapshot already taken");
	state.searchColumns = [];
});

// scale (round 30): returning to a pivot after its data sheet's filter changed lost its place.
test("the rows read behind a pivot on screen do not move it, and one shown again goes to where it was left", async (t) => {
	setUp();
	const before = { pivot: state.pivot, pivotResult: state.pivotResult, pivotReturn: state.pivotReturn };
	t.after(() => Object.assign(state, before));
	Object.assign(state, { pivot: { rows: ["n"], columns: [], measures: [{ function: "count", column: "" }] }, pivotResult: { leaf: { rows: [] } }, pivotReturn: null });
	Object.assign(elements.grid, { scrollTop: 5000, scrollLeft: 600 });
	serve({ "": makePage(1, 3) });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual([elements.grid.scrollTop, elements.grid.scrollLeft], [5000, 600]);
	Object.assign(state, { pivotResult: { leaf: { rows: [] } }, pivotReturn: { top: 1200, left: 300 } });
	await load.loadPage("", { pageIndex: 1 });
	assert.deepEqual([elements.grid.scrollTop, elements.grid.scrollLeft, state.pivotReturn], [1200, 300, null]);
});

// scale (round 31): adding a calculated column at row 900,100,001 went back to row 1.
test("a column just added shows on the row the person was on", async (t) => {
	setUp();
	const wide = () => {
		const page = makePage(1, 3);
		const columns = ["n", "double"].map((key) => ({ key, label: key, type: "number", width: 100 }));
		return { ...page, columns, availableColumns: columns, rows: page.rows.map((row) => ({ n: row.n, double: row.n * 2 })) };
	};
	serve({ "": wide() });
	const { registerActions } = await import("./actions.js");
	t.after(() => registerActions({ goToReference: async () => {} }));
	const went = [];
	registerActions({ goToReference: async (reference) => { went.push(reference); } });
	state.page = wide();
	state.pageRowNumbers = [900100001, 900100002, 900100003];
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	load.resetPaging("Adding double…", { focusColumnKey: "double" });
	await settle();
	assert.deepEqual(went, ["B900100002"]);
	state.page = wide();
	state.pageRowNumbers = [1, 2, 3];
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	load.resetPaging("Adding double…", { focusColumnKey: "double" });
	await settle();
	assert.deepEqual([went.length, state.selection.focusRow, state.selection.focusColumn], [1, 1, 1], "a row on the first page needs no jump");
});
