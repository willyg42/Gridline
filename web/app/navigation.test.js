import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient, setVirtualRowHeight, setVirtualHeaderHeight }, { elements }, nav] = await loadBrowserModules(["./state.js", "./elements.js", "./navigation.js"]);
// Formulas other tests left waiting are no work of these.
const [{ setFormulaWork }] = await loadBrowserModules(["./page-loading.js"]);
// These tests work out scroll positions from a 43 px row, whatever the app's default density is.
setVirtualRowHeight(43);
setVirtualHeaderHeight(38);

const toasts = [];
function node() {
	const item = { children: [], attributes: {}, dataset: {}, style: {}, title: "", textContent: "", classes: new Set(), addEventListener() {}, replaceChildren(...kids) { item.children = kids; },
		classList: { toggle(name, on) { on ? item.classes.add(name) : item.classes.delete(name); }, add: (...names) => names.forEach((name) => item.classes.add(name)), remove: (...names) => names.forEach((name) => item.classes.delete(name)), contains: (name) => item.classes.has(name) },
		append(...kids) { kids.forEach((kid) => { kid.parent = item; }); item.children.push(...kids); }, prepend(...kids) { item.children.unshift(...kids); },
		setAttribute(name, value) { item.attributes[name] = value; }, remove() { if (item.parent) item.parent.children = item.parent.children.filter((kid) => kid !== item); } };
	Object.defineProperty(item, "className", { get: () => [...item.classes].join(" "), set: (value) => { item.classes = new Set(String(value).split(/\s+/).filter(Boolean)); } });
	return item;
}

const makePage = (startRow, size, { next = "", previous, current } = {}) => ({
	columns: [{ key: "a", label: "A", type: "number", width: 100 }, { key: "b", label: "B", type: "number", width: 100 }, { key: "c", label: "C", type: "number", width: 100 }],
	availableColumns: [{ key: "a", label: "A", type: "number" }, { key: "b", label: "B", type: "number" }, { key: "c", label: "C", type: "number" }],
	rows: Array.from({ length: size }, (_, index) => ({ a: startRow + index, b: 0, c: 0 })),
	rowIds: Array.from({ length: size }, (_, index) => `id${startRow + index}`),
	nextCursor: next, previousCursor: previous, currentCursor: current, startRow, queryId: "q", elapsedMs: 5, countMode: "none",
});

let calls;
let requests;
let focused;
function setUp({ pageSize = 4 } = {}) {
	setFormulaWork(null);
	calls = fakeActions({ globalRowNumber: (row) => row + 1, renderFormattingToolbar: () => {}, updateLocationHistoryControls: () => {}, renderVirtualRows: () => {}, resetPaging: () => {} });
	toasts.length = 0;
	requests = [];
	focused = 0;
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); } };
	Object.assign(elements, {
		loadingLabel: { textContent: "" }, loading: node(), connectedTableRefreshState: { textContent: "", className: "" },
		connectedTableName: { value: "" }, connectedTableSource: { textContent: "", title: "" },
		grid: Object.assign(node(), { scrollTop: 0, scrollHeight: 5000, clientHeight: 300, clientWidth: 1000, scrollLeft: 0, focus() { focused += 1; } }),
		body: Object.assign(node(), { querySelectorAll() { return []; }, querySelector: () => null }),
		head: Object.assign(node(), { querySelector: () => null }),
		selectionSummary: { textContent: "" }, reference: { value: "" }, formula: { value: "", classList: { toggle() {} } },
		visibleRows: { textContent: "" }, previous: { disabled: false }, next: { disabled: false }, rowCount: { textContent: "", title: "" },
		locationBack: { disabled: false }, locationForward: { disabled: false },
		goToDialog: { open: false, opened: 0, showModal() { this.opened += 1; this.open = true; } },
		goToInput: { value: "", focused: 0, selected: 0, focus() { this.focused += 1; }, select() { this.selected += 1; } },
		goToHint: { textContent: "", classList: { remove() {}, add() {}, contains: () => false } },
	});
	globalThis.document.createElement = node;
	globalThis.document.createDocumentFragment = node;
	globalThis.window.requestIdleCallback = () => {};
	globalThis.requestAnimationFrame = () => 0;
	state.source = "DB.S.T";
	state.pageSize = pageSize;
	state.sort = "";
	state.direction = "asc";
	state.search = "";
	state.filters = [];
	state.calculatedColumns = [];
	state.pageIndex = 1;
	state.cursor = "";
	state.cursorHistory = new Map([[1, ""]]);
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
	state.pivotResult = null;
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualColumnWindow = { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	state.worksheets = [{ id: "w1", objects: [{ type: "connectedTable", id: "t1", name: "Orders" }], activeObjectId: "t1" }];
	state.activeWorksheetId = "w1";
	state.locationBack = [];
	state.locationForward = [];
	state.lastGridScrollTop = 0;
	state.availableColumns = [];
	state.connectedTableError = "";
	// Page 1 (rows 1-4) is loaded.
	showPage(makePage(1, 4, { next: "c2" }), 1, "");
}

function showPage(page, pageIndex, cursor) {
	state.page = page;
	state.availableColumns = page.availableColumns;
	state.pageIndex = pageIndex;
	state.cursor = cursor;
	state.pageSegments = [{ cursor, pageIndex, page }];
	state.pageRowNumbers = page.rows.map((_, index) => (pageIndex - 1) * state.pageSize + index + 1);
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
}

const named = (name) => calls.filter((call) => call[0] === name);
const settle = () => new Promise((resolve) => setImmediate(resolve));
// The warehouse: `atRow` answers a jump, `pages` answers cursor requests.
function serve({ atRow, pages = {} }) {
	querySessionClient.pageAtRow = async (query, row, signal, epoch) => { requests.push({ row, epoch }); if (atRow instanceof Error) throw atRow; return typeof atRow === "function" ? atRow(row) : atRow; };
	querySessionClient.page = async (query, cursor) => { requests.push({ cursor }); if (pages[cursor] instanceof Error) throw pages[cursor]; return pages[cursor]; };
}

test("the back and forward buttons are enabled only when there is somewhere to go", () => {
	setUp();
	nav.updateLocationHistoryControls();
	assert.deepEqual([elements.locationBack.disabled, elements.locationForward.disabled], [true, true]);
	state.locationBack = ["A1"];
	nav.updateLocationHistoryControls();
	assert.deepEqual([elements.locationBack.disabled, elements.locationForward.disabled], [false, true]);
	state.locationForward = ["B2"];
	nav.updateLocationHistoryControls();
	assert.deepEqual([elements.locationBack.disabled, elements.locationForward.disabled], [false, false]);
});

test("the Go to dialog needs rows, opens on the current cell and reuses an open dialog", () => {
	setUp();
	state.page.rows = [];
	nav.showGoToDialog();
	assert.deepEqual(toasts, ["Open a worksheet before using Go To"]);
	assert.equal(elements.goToDialog.opened, 0);
	state.page.rows = makePage(1, 4).rows;
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	nav.showGoToDialog();
	assert.equal(elements.goToDialog.opened, 1);
	assert.equal(elements.goToInput.value, "C2");
	assert.equal(elements.goToHint.textContent, "Deep rows may take longer on large keyless sources.");
	assert.equal(elements.goToInput.focused, 1);
	assert.equal(elements.goToInput.selected, 1);
	nav.showGoToDialog();
	assert.equal(elements.goToDialog.opened, 1, "an open dialog is not opened twice");
	assert.equal(elements.goToInput.focused, 2);
	assert.equal(elements.goToInput.selected, 2);
});

test("going to a loaded cell selects it, scrolls there and remembers where we were", async () => {
	setUp();
	assert.equal(await nav.goToReference("B3"), true);
	assert.deepEqual({ ...state.selection }, { mode: "cells", anchorRow: 2, anchorColumn: 1, focusRow: 2, focusColumn: 1 });
	assert.equal(elements.grid.scrollTop, Math.max(0, 38 + 2 * 43 - 300 / 3));
	assert.equal(state.lastGridScrollTop, elements.grid.scrollTop);
	assert.equal(focused, 1);
	assert.deepEqual(state.locationBack, ["A1"]);
	assert.deepEqual(state.locationForward, []);
	assert.equal(elements.locationBack.disabled, false, "the back button is enabled");
	assert.equal(requests.length, 0, "nothing is fetched for a loaded cell");
});

test("going to a range selects it, and a row number keeps the current column", async () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 };
	await nav.goToReference("A2:B4");
	assert.deepEqual({ r0: state.selection.anchorRow, c0: state.selection.anchorColumn, r1: state.selection.focusRow, c1: state.selection.focusColumn }, { r0: 1, c0: 0, r1: 3, c1: 1 });
	await nav.goToReference("3");
	assert.deepEqual({ r0: state.selection.anchorRow, c0: state.selection.anchorColumn, r1: state.selection.focusRow, c1: state.selection.focusColumn }, { r0: 2, c0: 1, r1: 2, c1: 1 }, "a bare row number keeps the focused column");
});

test("history grows with each move, is cleared forward, skips repeats and can be switched off", async () => {
	setUp();
	state.locationForward = ["Z9"];
	await nav.goToReference("B2");
	assert.equal(state.locationBack.length, 1);
	assert.deepEqual(state.locationForward, []);
	const before = state.locationBack.length;
	await nav.goToReference("B2");
	assert.equal(state.locationBack.length, before, "going where we already are is not a new location");
	await nav.goToReference("C3", { recordHistory: false });
	assert.equal(state.locationBack.length, before);
	state.locationBack = Array.from({ length: 50 }, (_, index) => `R${index}`);
	await nav.goToReference("A4");
	assert.equal(state.locationBack.length, 50, "the history keeps at most 50 places");
	assert.equal(state.locationBack[0], "R1");
});

test("going somewhere that does not exist says why", async () => {
	setUp();
	await assert.rejects(nav.goToReference("D2"), /visible columns/);
	state.exactCount = 10;
	await assert.rejects(nav.goToReference("A11"), /This table has 10 rows/);
	state.exactCount = null;
	await assert.rejects(nav.goToReference("not a cell"));
	state.page = null;
	assert.equal(await nav.goToReference("A1"), false);
	setUp();
	state.source = "";
	assert.equal(await nav.goToReference("A1"), false);
});

test("a row beyond what is loaded is fetched, becoming the new loaded window", async () => {
	setUp();
	serve({ atRow: makePage(9, 4, { next: "c4", previous: "c2", current: "c3" }) });
	state.requestEpoch = 3;
	assert.equal(await nav.goToReference("B10"), true);
	assert.deepEqual(requests[0], { row: 10, epoch: 4 }, "a jump cancels earlier work first, so the epoch moves on");
	assert.equal(state.page.rows[0].a, 9);
	assert.equal(state.pageIndex, 3);
	assert.equal(state.cursor, "c3");
	assert.deepEqual([...state.cursorHistory], [[3, "c3"], [2, "c2"]]);
	assert.deepEqual(state.pageRowNumbers, [9, 10, 11, 12]);
	assert.equal(state.pageSegments.length, 1);
	assert.deepEqual({ r: state.selection.focusRow, c: state.selection.focusColumn }, { r: 1, c: 1 });
	assert.equal(state.requestController, null);
	assert.equal(elements.loading.classes.has("hidden"), true);
	assert.ok(named("render").length >= 1);
	const table = state.worksheets[0].objects[0];
	assert.equal(table.lastQueryId, "q");
	assert.equal(table.lastElapsedMS, 5);
	assert.ok(table.lastRefreshedAt);
});

test("the page number is worked out from the row when the server does not say", async () => {
	setUp();
	const page = makePage(0, 4);
	delete page.startRow;
	delete page.currentCursor;
	page.rows = makePage(9, 4).rows;
	page.rowIds = makePage(9, 4).rowIds;
	serve({ atRow: page });
	await nav.goToReference("A10");
	assert.equal(state.pageIndex, 3);
	assert.equal(state.cursor, "");
	assert.deepEqual(state.pageRowNumbers, [9, 10, 11, 12]);
});

test("a jump to the first page does not remember a previous page", async () => {
	setUp();
	showPage(makePage(5, 4), 2, "c2");
	state.pageRowNumbers = [5, 6, 7, 8];
	serve({ atRow: makePage(1, 4, { next: "c2", previous: undefined, current: "" }) });
	await nav.goToReference("A1");
	assert.deepEqual([...state.cursorHistory], [[1, ""]]);
});

test("a jump explains deep rows may be slow, and an empty answer is an error", async () => {
	setUp();
	let label = "";
	querySessionClient.pageAtRow = async () => { label = elements.loadingLabel.textContent; return makePage(1_500_000, 4, { current: "c" }); };
	await nav.goToReference("A1500000");
	assert.match(label, /Locating row 1,500,000 in Snowflake… Deep jumps may take longer\./);
	setUp();
	querySessionClient.pageAtRow = async () => { label = elements.loadingLabel.textContent; return { ...makePage(9, 0) }; };
	await assert.rejects(nav.goToReference("A9"), /Row 9 is not available in this result/);
	assert.equal(label, "Locating row 9…");
	assert.equal(elements.loading.classes.has("hidden"), true, "the indicator is cleared after a failure");
	assert.equal(state.requestController, null);
});

test("a cancelled jump changes nothing and reports false", async () => {
	setUp();
	querySessionClient.pageAtRow = async () => { state.requestEpoch += 1; return makePage(9, 4, { current: "c3" }); };
	assert.equal(await nav.goToReference("A9"), false);
	assert.equal(state.pageIndex, 1);
	assert.equal(state.page.rows[0].a, 1);
});

test("a deep sorted jump says Snowflake is sorting, and Cancel stops it without an error", async () => {
	setUp();
	state.sort = "a";
	state.exactCount = 5_000_000;
	elements.goToDialog.open = true;
	let label = "";
	let hint = "";
	querySessionClient.pageAtRow = (query, row, signal) => new Promise((resolve, reject) => {
		label = elements.loadingLabel.textContent;
		hint = elements.goToHint.textContent;
		signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
	});
	const jump = nav.goToReference("A2500000");
	await settle();
	assert.match(label, /Sorting all 5,000,000 rows in Snowflake to reach row 2,500,000/);
	assert.match(hint, /Sorting all 5,000,000 rows/, "the open Go to box carries the message");
	nav.cancelJump();
	assert.equal(await jump, false);
	assert.equal(state.pageIndex, 1, "the grid stays where it was");
	assert.equal(elements.loading.classes.has("hidden"), true);
	assert.equal(state.requestController, null);
	nav.cancelJump();
	state.sort = "";
	state.exactCount = null;
	elements.goToDialog.open = false;
});

test("a range that runs past the fetched page loads the following pages", async () => {
	setUp();
	// A one-row view, so no page beyond the range is read for scrolling room.
	elements.grid.clientHeight = 43;
	serve({ atRow: makePage(9, 4, { next: "c4", current: "c3" }), pages: { c4: makePage(13, 4, { next: "c5" }) } });
	assert.equal(await nav.goToReference("A10:A14"), true);
	assert.equal(state.pageSegments.length, 2);
	assert.deepEqual({ a: state.selection.anchorRow, f: state.selection.focusRow }, { a: 1, f: 5 });
	assert.deepEqual(requests.map((request) => request.cursor ?? `row${request.row}`), ["row10", "c4"]);
});

test("a range past the end of the result stops at the last row and says so", async () => {
	setUp();
	serve({ atRow: makePage(9, 4, { current: "c3" }) });
	toasts.length = 0;
	assert.equal(await nav.goToReference("A10:A14"), true);
	assert.deepEqual({ a: state.selection.anchorRow, f: state.selection.focusRow }, { a: 1, f: 3 });
	assert.match(toasts.at(-1), /Row 14 is past the end of this result; showing row 12/);
});

test("a range whose last page cannot be read keeps every row it was asked for", async () => {
	setUp();
	serve({ atRow: makePage(9, 4, { next: "c4", current: "c3" }), pages: { c4: new Error("late") } });
	assert.equal(await nav.goToReference("A10:A14"), true);
	assert.deepEqual(state.selection.span, { from: 10, to: 14, anchor: 10, focus: 14 });
	assert.match(toasts.at(-1), /late/, "and says what went wrong");
});

test("the back and forward buttons walk the history", async () => {
	setUp();
	await nav.goToReference("B3");
	await nav.goToReference("C4");
	assert.equal(state.locationBack.length, 2);
	await nav.navigateLocationHistory("back");
	assert.equal(state.selection.focusRow, 2, "back returns to B3");
	assert.equal(state.selection.focusColumn, 1);
	assert.equal(state.locationBack.length, 1);
	assert.equal(state.locationForward.length, 1);
	await nav.navigateLocationHistory("forward");
	assert.equal(state.selection.focusRow, 3);
	assert.equal(state.selection.focusColumn, 2);
	assert.equal(state.locationForward.length, 0);
	assert.equal(state.locationBack.length, 2, "going back or forward does not add entries");
});

test("history navigation with nowhere to go does nothing", async () => {
	setUp();
	await nav.navigateLocationHistory("back");
	await nav.navigateLocationHistory("forward");
	assert.deepEqual([state.locationBack, state.locationForward], [[], []]);
	assert.equal(state.selection.focusRow, 0);
});

test("a history step that fails is put back and reported", async () => {
	setUp();
	state.locationBack = ["D1"];
	await nav.navigateLocationHistory("back");
	assert.match(toasts[0], /visible columns/);
	assert.deepEqual(state.locationBack, ["D1"]);
	assert.deepEqual(state.locationForward, []);
	state.locationBack = [];
	state.locationForward = ["D1"];
	await nav.navigateLocationHistory("forward");
	assert.deepEqual(state.locationForward, ["D1"]);
	assert.deepEqual(state.locationBack, []);
});

test("the page buttons scroll to a loaded page and otherwise load it first", async () => {
	setUp();
	showPage(makePage(1, 4, { next: "c2" }), 1, "");
	serve({ pages: { c2: makePage(5, 4, { next: "c3" }) } });
	await nav.navigateToNextPage();
	assert.equal(state.pageSegments.length, 2, "the next page was loaded");
	assert.equal(state.pageIndex, 2, "and scrolled to");
	assert.ok(elements.grid.scrollTop >= 38 + 4 * 43);
	const requestsBefore = requests.length;
	await nav.navigateToPreviousPage();
	assert.equal(state.pageIndex, 1);
	assert.equal(requests.length, requestsBefore, "a page already loaded is not fetched again");
});

test("the page buttons do nothing at the ends or while loading", async () => {
	setUp();
	await nav.navigateToPreviousPage();
	assert.equal(requests.length, 0, "already on the first page");
	state.edgeNavigationPending = true;
	await nav.navigateToNextPage();
	await nav.navigateToPreviousPage();
	assert.equal(requests.length, 0);
	state.edgeNavigationPending = false;
	state.page = null;
	await nav.navigateToNextPage();
	await nav.navigateToPreviousPage();
	assert.equal(requests.length, 0);
});

test("the previous page button loads an earlier page that is no longer in the window", async () => {
	setUp();
	showPage(makePage(5, 4, { next: "c3", previous: "" }), 2, "c2");
	state.cursorHistory = new Map([[2, "c2"], [1, ""]]);
	serve({ pages: { "": makePage(1, 4, { next: "c2" }) } });
	await nav.navigateToPreviousPage();
	assert.equal(state.pageSegments[0].pageIndex, 1);
	assert.equal(state.pageIndex, 1);
});

// ---- Second pass ----
test("the last row of an exactly counted table can be visited, and a long range is selected from its start", async () => {
	setUp();
	state.exactCount = 4;
	assert.equal(await nav.goToReference("A4"), true);
	state.exactCount = null;
	assert.equal(await nav.goToReference("B1:C1000000"), true);
	assert.ok(state.page.rows.length <= 8, "the rows further down are not read");
	assert.equal(elements.reference.value, "B1:C1000000");
	assert.equal(elements.reference.title, "B1:C1000000", "the whole range is said on hover");
	assert.equal(state.selection.anchorRow, 0);
	assert.equal(elements.grid.scrollTop, 0, "the view stays on its first row");
	serve({ atRow: makePage(1, 4, { next: "c2" }), pages: { c2: makePage(5, 4) } });
	assert.equal(await nav.goToReference("A1:A6"), true, "six rows is within the limit");
});

test("a range that starts on a loaded row but ends beyond it fetches the rest", async () => {
	setUp();
	serve({ atRow: makePage(1, 4, { next: "c2" }), pages: { c2: makePage(5, 4) } });
	assert.equal(await nav.goToReference("A3:A6"), true);
	assert.deepEqual({ a: state.selection.anchorRow, f: state.selection.focusRow }, { a: 2, f: 5 });
});

test("a range that starts on the last row of its page keeps that row", async () => {
	setUp();
	const pages = {};
	for (let index = 3; index <= 8; index += 1) pages[`c${index}`] = makePage((index - 1) * 4 + 1, 4, { next: `c${index + 1}`, previous: `c${index - 1}` });
	pages.c1 = makePage(1, 4, { next: "c2" });
	serve({ atRow: makePage(5, 4, { next: "c3", previous: "c1", current: "c2" }), pages });
	// The grid rests at its top edge after a jump, which asks for the page before.
	const frames = [];
	globalThis.requestAnimationFrame = (callback) => { frames.push(callback); queueMicrotask(() => frames.splice(0).forEach((run) => run())); return 1; };
	assert.equal(await nav.goToReference("A8:A24"), true);
	globalThis.requestAnimationFrame = () => 0;
	assert.deepEqual([state.selection.anchorRow, state.selection.focusRow].map((row) => state.pageRowNumbers[row]), [8, 24]);
});

test("a jump is cancellable and shows the loading indicator while it waits", async () => {
	setUp();
	let during;
	querySessionClient.pageAtRow = async () => {
		during = { controller: state.requestController, hidden: elements.loading.classes.has("hidden") };
		return makePage(9, 4, { current: "c3" });
	};
	await nav.goToReference("A9");
	assert.ok(during.controller);
	assert.equal(during.hidden, false);
});

test("a jump leaves a newer request's controller alone", async () => {
	setUp();
	const other = new AbortController();
	querySessionClient.pageAtRow = async () => { state.requestController = other; return makePage(9, 4, { current: "c3" }); };
	await nav.goToReference("A9");
	assert.equal(state.requestController, other);
});

test("a jump brings the worksheet's calculated columns and saved layout", async () => {
	setUp();
	state.calculatedColumns = [{ key: "__calculated__x", name: "X", expression: "=1", type: "number", id: "1" }];
	state.columnLayout = { order: ["c", "b", "a"], hidden: [], pinned: [], widths: {} };
	state.layoutReady = false;
	serve({ atRow: makePage(9, 4, { current: "c3" }) });
	await nav.goToReference("A9");
	const keys = state.availableColumns.map((column) => column.key);
	assert.deepEqual(keys, ["a", "b", "c", "__calculated__x"]);
	assert.equal(state.layoutReady, true);
	assert.deepEqual(state.page.columns.map((column) => column.key).slice(0, 3), ["c", "b", "a"]);
});

test("without availableColumns the fetched page's own columns are used", async () => {
	setUp();
	const page = makePage(9, 4, { current: "c3" });
	page.availableColumns = [];
	serve({ atRow: page });
	await nav.goToReference("A9");
	assert.deepEqual(state.availableColumns.map((column) => column.key), ["a", "b", "c"]);
	state.availableColumns = [];
	const withCalculated = makePage(9, 4, { current: "c3" });
	withCalculated.availableColumns = [...withCalculated.availableColumns, { key: "calc", calculated: true }];
	serve({ atRow: withCalculated });
	await nav.goToReference("A9");
	assert.equal(state.availableColumns.some((column) => column.key === "calc"), false);
});

test("the page the server reports is trusted over the computed one", async () => {
	setUp();
	serve({ atRow: makePage(7, 4, { current: "c2" }) });
	await nav.goToReference("A10");
	assert.equal(state.pageIndex, 2);
	assert.deepEqual(state.pageRowNumbers, [7, 8, 9, 10]);
});

test("a missing previous cursor is not remembered and the first page remembers none", async () => {
	setUp();
	serve({ atRow: makePage(9, 4, { current: "c3" }) });
	await nav.goToReference("A9");
	assert.equal(state.cursorHistory.has(2), false);
	serve({ atRow: makePage(1, 4, { previous: "x", current: "" }) });
	state.pageRowNumbers = [];
	await nav.goToReference("A1");
	assert.deepEqual([...state.cursorHistory], [[1, ""]]);
});

test("a jump works without a connected table to update", async () => {
	setUp();
	state.worksheets = [];
	serve({ atRow: makePage(9, 4, { current: "c3" }) });
	assert.equal(await nav.goToReference("A9"), true);
});

test("a range of more pages than the grid holds is selected whole, from its first page alone", async () => {
	setUp();
	const pages = {};
	for (let index = 2; index <= 7; index += 1) pages[`c${index}`] = makePage((index - 1) * 4 + 1, 4, { next: `c${index + 1}` });
	serve({ atRow: makePage(1, 4, { next: "c2" }), pages });
	assert.equal(await nav.goToReference("A3:A22"), true);
	assert.ok(requests.filter((request) => request.cursor).length <= 1, "at most the page beside it");
	assert.deepEqual(state.selection.span, { from: 3, to: 22, anchor: 3, focus: 22 });
	assert.equal(elements.reference.value, "A3:A22");
});

test("going to the top does not scroll below zero, and the grid is repainted and tracked", async () => {
	setUp();
	elements.grid.scrollTop = 500;
	state.pageIndex = 9;
	await nav.goToReference("A1");
	assert.equal(elements.grid.scrollTop, 0);
	assert.equal(state.pageIndex, 1);
	assert.equal(elements.reference.value, "A1");
	await nav.goToReference("B3");
	assert.equal(elements.reference.value, "B3", "the reference box follows the selection");
});

test("the history keeps exactly fifty places and the buttons follow it", async () => {
	setUp();
	state.locationBack = Array.from({ length: 49 }, (_, index) => `R${index}`);
	elements.locationBack.disabled = true;
	await nav.goToReference("B3");
	assert.equal(state.locationBack.length, 50);
	assert.equal(elements.locationBack.disabled, false);
});

test("the history buttons update as steps are taken and when one fails", async () => {
	setUp();
	await nav.goToReference("B3");
	elements.locationForward.disabled = true;
	await nav.navigateLocationHistory("back");
	assert.equal(elements.locationForward.disabled, false, "forward is available after going back");
	elements.locationBack.disabled = false;
	state.locationBack = [];
	await nav.navigateLocationHistory("forward");
	assert.equal(elements.locationBack.disabled, false);
	setUp();
	state.locationBack = ["D1"];
	elements.locationBack.disabled = true;
	const seen = [];
	const original = elements.locationForward;
	elements.locationForward = { set disabled(value) { seen.push(value); }, get disabled() { return seen.at(-1); } };
	await nav.navigateLocationHistory("back");
	assert.deepEqual(seen, [false, true], "forward is enabled while stepping, then disabled again when the step fails");
	elements.locationForward = original;
	assert.equal(elements.locationBack.disabled, false, "back has its entry again");
});

test("the page buttons leave the grid alone when they should not act", async () => {
	setUp();
	showPage(makePage(5, 4, { next: "c3" }), 2, "c2");
	state.pageSegments = [{ cursor: "", pageIndex: 1, page: makePage(1, 4) }, { cursor: "c2", pageIndex: 2, page: state.page }];
	state.pageRowNumbers = [1, 2, 3, 4, 5, 6, 7, 8];
	elements.grid.scrollTop = 300;
	state.edgeNavigationPending = true;
	await nav.navigateToPreviousPage();
	assert.equal(elements.grid.scrollTop, 300, "previous waits for a running load");
	state.pageIndex = 1;
	await nav.navigateToNextPage();
	assert.equal(elements.grid.scrollTop, 300, "next waits for a running load");
	state.edgeNavigationPending = false;
	state.pageIndex = 2;
	const page = state.page;
	state.page = null;
	await nav.navigateToPreviousPage();
	assert.equal(elements.grid.scrollTop, 300, "previous needs a page");
	state.pageIndex = 1;
	await nav.navigateToNextPage();
	assert.equal(elements.grid.scrollTop, 300, "next needs a page");
	state.page = page;
});

test("a page that is already loaded is shown without asking for more", async () => {
	setUp();
	showPage(makePage(1, 4, { next: "c2" }), 1, "");
	serve({ pages: { c2: makePage(5, 4, { next: "c3" }), c3: makePage(9, 4) } });
	await nav.navigateToNextPage();
	await nav.navigateToPreviousPage();
	const before = requests.length;
	await nav.navigateToNextPage();
	assert.equal(requests.length, before);
	assert.equal(state.pageIndex, 2);
});

test("the earlier page is scrolled to once it has been loaded", async () => {
	setUp();
	showPage(makePage(5, 4, { next: "c3", previous: "" }), 2, "c2");
	state.cursorHistory = new Map([[2, "c2"], [1, ""]]);
	serve({ pages: { "": makePage(1, 4, { next: "c2" }) } });
	await nav.navigateToPreviousPage();
	assert.equal(elements.grid.scrollTop, 38, "the first row of the earlier page is at the top");
});

test("a jump picks the row count up again, because starting it stopped the count", async () => {
	setUp();
	const counted = [];
	globalThis.fetch = async (url, options) => { counted.push([String(url).split("?")[0], options.method]); return new Response(JSON.stringify({ status: "ready", rows: 400 }), { headers: { "Content-Type": "application/json" } }); };
	serve({ atRow: { ...makePage(9, 4, { next: "c4", current: "c3" }), countMode: "async" } });
	await nav.goToReference("A9");
	await settle();
	assert.deepEqual(counted, [["/api/v1/counts", "POST"]]);
});

test("a jump replaced by another leaves the newer one's loading status alone", async () => {
	setUp();
	const waiting = [];
	querySessionClient.pageAtRow = (query, row, signal) => new Promise((resolve, reject) => {
		waiting.push(resolve);
		signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
	});
	const first = nav.goToReference("A9");
	const second = nav.goToReference("A13");
	assert.equal(await first, false);
	await settle();
	assert.equal(elements.grid.attributes["aria-busy"], "true", "the second jump is still loading");
	waiting[1](makePage(13, 4, { current: "c4" }));
	assert.equal(await second, true);
	assert.equal(elements.grid.attributes["aria-busy"], "false");
});

test("a deep jump to a page's last row reads the next page, so the row is not left at the edge", async () => {
	setUp();
	// A seven-row view (300 px of 43 px rows) and the row last on its page.
	serve({ atRow: makePage(9, 4, { next: "c4", current: "c3" }), pages: { c4: makePage(13, 4, { next: "c5" }) } });
	assert.equal(await nav.goToReference("A12"), true);
	assert.deepEqual(requests.map((request) => request.cursor ?? `row${request.row}`), ["row12", "c4"]);
	assert.deepEqual(state.pageRowNumbers, [9, 10, 11, 12, 13, 14, 15, 16]);
	assert.equal(state.pageRowNumbers[state.selection.focusRow], 12);
});

test("a deep jump to a page's first row reads the page before it", async () => {
	setUp();
	serve({ atRow: makePage(9, 4, { current: "c3", previous: "c2" }), pages: { c2: makePage(5, 4, { next: "c3" }) } });
	assert.equal(await nav.goToReference("A9"), true);
	assert.deepEqual(requests.map((request) => request.cursor ?? `row${request.row}`), ["row9", "c2"]);
	assert.equal(state.pageRowNumbers[0], 5);
	assert.equal(state.pageRowNumbers[state.selection.focusRow], 9);
});

test("a jump can put its row at the top of the view", async () => {
	setUp();
	await nav.goToReference("A3", { align: "top" });
	assert.equal(elements.grid.scrollTop, 2 * 43);
});

test("a jump to a row that was not loaded is listed in Query history, once cancelled too", async () => {
	setUp();
	state.runHistory = new Map();
	querySessionClient.pageAtRow = async () => makePage(41, 4, { next: "n" });
	await nav.goToReference("A42");
	const [run] = state.runHistory.get("t1");
	assert.deepEqual([run.question, run.row, run.queryId, Boolean(run.cancelled)], ["Jump to row", 42, "q", false]);
	querySessionClient.pageAtRow = async () => {
		nav.cancelJump();
		throw Object.assign(new Error("stopped"), { name: "AbortError" });
	};
	await nav.goToReference("A82").catch(() => {});
	assert.deepEqual([state.runHistory.get("t1")[0].row, state.runHistory.get("t1")[0].cancelled], [82, true]);
});
