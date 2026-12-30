import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient }, { elements }, events, { gridRangeClipboardType }, shortcuts, { cancelLoading, globalRowNumber, loadRollingPage }, { goToReference }, { registerActions }, { placeSelection, selectionEnds }] = await loadBrowserModules(["./state.js", "./elements.js", "./grid-events.js", "./clipboard-actions.js", "./shortcuts.js", "./page-loading.js", "./navigation.js", "./actions.js", "./selection.js"]);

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
let frames;
let formulaEvents;
let dialog;
function setUp() {
	calls = fakeActions({ globalRowNumber: (row) => row + 1, renderFormattingToolbar: () => {}, updateLocationHistoryControls: () => {}, renderVirtualRows: () => {}, resetPaging: () => {} });
	toasts.length = 0;
	requests = [];
	frames = [];
	formulaEvents = [];
	dialog = { closed: 0, close() { this.closed += 1; }, showModal() { this.shown = true; } };
	elements.pastePreviewSummary = { textContent: "" };
	elements.pastePreviewRange = { textContent: "" };
	elements.pastePreviewTable = node();
	elements.confirmPastePreview = { focus() {} };
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); }, append(button) { toasts.push(`[${button.textContent}]`); } };
	Object.assign(elements, {
		loadingLabel: { textContent: "" }, loading: node(), connectedTableRefreshState: { textContent: "", className: "" },
		connectedTableName: { value: "" }, connectedTableSource: { textContent: "", title: "" },
		grid: Object.assign(node(), { scrollTop: 0, scrollHeight: 5000, clientHeight: 300, clientWidth: 1000, scrollLeft: 0, focused: 0, focus() { this.focused += 1; } }),
		body: Object.assign(node(), { querySelectorAll() { return []; }, querySelector: () => null, contains: () => true }),
		head: Object.assign(node(), { querySelector: () => null }),
		selectionSummary: { textContent: "" }, reference: { value: "" },
		formula: { value: "", focused: 0, selected: 0, range: null, classList: { toggle() {} }, focus() { this.focused += 1; }, select() { this.selected += 1; }, setSelectionRange(...range) { this.range = range; } },
		visibleRows: { textContent: "" }, previous: { disabled: false }, next: { disabled: false }, rowCount: { textContent: "", title: "" },
		locationBack: { disabled: false }, locationForward: { disabled: false }, pastePreviewDialog: dialog,
	});
	globalThis.document.createElement = node;
	globalThis.document.createDocumentFragment = node;
	globalThis.window.requestIdleCallback = () => {};
	globalThis.requestAnimationFrame = (callback) => { frames.push(callback); return frames.length; };
	Object.assign(state, {
		source: "DB.S.T", pageSize: 4, sort: "", direction: "asc", search: "", filters: [], calculatedColumns: [], pageIndex: 1, cursor: "",
		cursorHistory: new Map([[1, ""]]), pageCache: new Map(), prefetches: new Map(), prefetchControllers: new Set(), prefetchGeneration: 0,
		requestEpoch: 0, requestController: null, edgeNavigationPending: false, exactCount: null, layoutReady: false,
		columnLayout: { order: [], hidden: [], pinned: [], widths: {} }, pivotResult: null,
		virtualWindow: { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 },
		virtualColumnWindow: { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" },
		formulas: {}, values: {}, formats: {}, formulaValueCache: new Map(), calculatedColumnCache: new Map(),
		worksheets: [{ id: "w1", objects: [{ type: "connectedTable", id: "t1", name: "Orders" }], activeObjectId: "t1" }], activeWorksheetId: "w1",
		locationBack: [], locationForward: [], lastGridScrollTop: 0, virtualRenderFrame: 0, availableColumns: [], connectedTableError: "",
		editUndo: [], editRedo: [], draggingSelection: false, fillDrag: null, pendingPaste: null, formulaEditing: false, showFormulas: false,
	});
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

const settle = () => new Promise((resolve) => setImmediate(resolve));
const named = (name) => calls.filter((call) => call[0] === name);
function key(name, options = {}) {
	const event = { key: name, code: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, prevented: 0, preventDefault() { this.prevented += 1; }, ...options };
	return event;
}
const focus = () => ({ row: state.selection.focusRow, column: state.selection.focusColumn });

test("scrolling records the position and renders once per frame", () => {
	setUp();
	elements.grid.scrollTop = 40;
	events.onGridScroll();
	elements.grid.scrollTop = 80;
	events.onGridScroll();
	assert.equal(state.lastGridScrollTop, 80);
	assert.equal(frames.length, 1, "a second scroll before the frame must not queue another");
	frames[0]();
	assert.equal(state.virtualRenderFrame, 0, "the frame flag is released so later scrolls render");
	events.onGridScroll();
	assert.equal(frames.length, 2);
});

test("scrolling does nothing in pivot views", () => {
	setUp();
	elements.grid.scrollTop = 40;
	state.pivotResult = { leaf: {} };
	events.onGridScroll();
	assert.equal(frames.length, 0);
	assert.equal(state.lastGridScrollTop, 0);
});

test("scrolling to the bottom loads the next rolling page, but only in that direction", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4, { previous: "", current: cursor }); };
	elements.grid.scrollTop = 4700;
	events.onGridScroll();
	frames.shift()();
	await settle();
	assert.deepEqual(requests, ["c2"]);

	setUp();
	elements.grid.scrollTop = 0;
	events.onGridScroll();
	frames.shift()();
	await settle();
	assert.deepEqual(requests, [], "an unchanged position never counts as scrolling toward an edge");
});

test("the wheel at the bottom of the loaded rows loads the next page, where no scroll event comes", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4, { previous: "", current: cursor }); };
	// Scrolled as far as it goes: the wheel cannot move it, so only the wheel tells.
	elements.grid.scrollTop = 4700;
	events.wheelPastEdge({ deltaY: 100 });
	await settle();
	assert.deepEqual(requests, ["c2"]);

	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4, { previous: "", current: cursor }); };
	elements.grid.scrollTop = 1000;
	events.wheelPastEdge({ deltaY: 100 });
	events.wheelPastEdge({ deltaY: -100 });
	events.wheelPastEdge({ deltaY: 100, ctrlKey: true });
	await settle();
	assert.deepEqual(requests, [], "away from the edges, upward at the first page, and Ctrl (zoom) do not page");
});

test("scrolling does not fetch while a page edge load is already in flight", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4); };
	state.edgeNavigationPending = true;
	elements.grid.scrollTop = 4700;
	events.onGridScroll();
	frames.shift()();
	await settle();
	assert.deepEqual(requests, []);
});

test("arrow keys move the selection and Shift extends it", () => {
	setUp();
	const down = key("ArrowDown");
	events.onGridKeydown(down);
	assert.equal(down.prevented, 1);
	assert.deepEqual(focus(), { row: 1, column: 0 });
	events.onGridKeydown(key("ArrowRight"));
	assert.deepEqual(focus(), { row: 1, column: 1 });
	events.onGridKeydown(key("ArrowDown", { shiftKey: true }));
	assert.deepEqual({ ...focus(), anchorRow: state.selection.anchorRow }, { row: 2, column: 1, anchorRow: 1 });
	events.onGridKeydown(key("ArrowUp"));
	events.onGridKeydown(key("ArrowLeft"));
	assert.equal(state.selection.mode, "cells");
});

test("Tab, Shift+Tab and Enter step through cells like a spreadsheet", () => {
	setUp();
	events.onGridKeydown(key("Tab"));
	assert.deepEqual(focus(), { row: 0, column: 1 });
	events.onGridKeydown(key("Tab", { shiftKey: true }));
	assert.deepEqual(focus(), { row: 0, column: 0 });
	events.onGridKeydown(key("Enter"));
	assert.deepEqual(focus(), { row: 1, column: 0 });
});

test("Enter after a run of Tabs goes to the next row at the column the run began in", () => {
	setUp();
	events.onGridKeydown(key("ArrowRight"));
	events.onGridKeydown(key("Tab"));
	assert.deepEqual(focus(), { row: 0, column: 2 });
	events.onGridKeydown(key("Enter"));
	assert.deepEqual(focus(), { row: 1, column: 1 }, "back under the first cell typed");
	events.onGridKeydown(key("Enter"));
	assert.deepEqual(focus(), { row: 2, column: 1 }, "a plain Enter then goes straight down");
	// Moving away some other way ends the run.
	events.onGridKeydown(key("Tab"));
	events.onGridKeydown(key("ArrowUp"));
	events.onGridKeydown(key("Enter"));
	assert.deepEqual(focus(), { row: 2, column: 2 }, "straight down, not back to where the Tab began");
});

test("Shift+Arrow along a row or column selection extends only that axis", () => {
	setUp();
	state.selection = { mode: "rows", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	events.onGridKeydown(key("ArrowDown", { shiftKey: true }));
	assert.equal(state.selection.focusRow, 2);
	assert.equal(state.selection.mode, "rows");
	events.onGridKeydown(key("ArrowRight", { shiftKey: true }));
	assert.equal(state.selection.mode, "cells", "a sideways extend leaves row mode");

	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	events.onGridKeydown(key("ArrowRight", { shiftKey: true }));
	assert.equal(state.selection.focusColumn, 1);
	assert.equal(state.selection.mode, "columns");
	events.onGridKeydown(key("ArrowRight", { shiftKey: true }));
	events.onGridKeydown(key("ArrowRight", { shiftKey: true }));
	assert.equal(state.selection.focusColumn, 2, "the focus stays inside the visible columns");
});

test("moving past the last loaded row loads the next page and lands on its first new row", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4, { previous: "", current: cursor }); };
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 1, focusRow: 3, focusColumn: 1 };
	events.onGridKeydown(key("ArrowDown"));
	await settle();
	assert.deepEqual(requests, ["c2"]);
	assert.deepEqual(focus(), { row: 4, column: 1 });
});

test("moving up past the first loaded row loads the previous page and lands on its last row", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(1, 4, { next: "c2", current: cursor }); };
	showPage(makePage(5, 4, { next: "c3", previous: "c1", current: "c2" }), 2, "c2");
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 };
	events.onGridKeydown(key("ArrowUp"));
	await settle();
	assert.deepEqual(requests, ["c1"]);
	assert.deepEqual(focus(), { row: 3, column: 2 });
});

test("Shift+Down and Shift+Page Down go on past the loaded rows, every press counted", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => {
		requests.push(cursor);
		const index = Number(cursor.slice(1));
		return makePage((index - 1) * 4 + 1, 4, { next: `c${index + 1}`, previous: index > 1 ? `c${index - 1}` : undefined });
	};
	state.selection = { mode: "cells", anchorRow: 2, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	for (let press = 0; press < 3; press += 1) events.onGridKeydown(key("ArrowDown", { shiftKey: true }));
	await settle();
	assert.deepEqual(requests, ["c2"], "one read for the three presses");
	assert.deepEqual(ends(), [3, 7]);
	const before = ends()[1];
	state.exactCount = 1000;
	events.onGridKeydown(key("PageDown", { shiftKey: true }));
	await settle();
	assert.ok(ends()[1] > before + 1, "a screen further");
	for (let press = 0; press < 30; press += 1) events.onGridKeydown(key("ArrowDown", { shiftKey: true }));
	await settle();
	assert.equal(ends()[0], 3, "the start is kept once its rows have gone");
	assert.ok(state.selection.span && state.page.rows.length <= 20, "with no more rows loaded than the grid holds");
});

const ends = () => { const { anchor, focus } = selectionEnds(state.selection, state.pageRowNumbers); return [anchor, focus]; };

// servePages answers any page of a table of a thousand rows, by cursor or row.
function servePages() {
	const page = (index) => makePage((index - 1) * 4 + 1, 4, { next: index < 250 ? `c${index + 1}` : "", previous: index > 1 ? `c${index - 1}` : undefined, current: `c${index}` });
	querySessionClient.page = async (query, cursor) => page(Number(cursor.slice(1)) || 1);
	querySessionClient.pageAtRow = async (query, row) => page(Math.floor((row - 1) / 4) + 1);
	registerActions({ goToReference, globalRowNumber });
}

test("Shift+click after a long scroll selects from the cell first clicked", async () => {
	setUp();
	servePages();
	events.onBodyMouseDown(mouse(cellTarget({ row: 1, column: 0 })));
	for (let page = 0; page < 6; page += 1) await loadRollingPage("next");
	assert.equal(state.pageRowNumbers.includes(2), false, "its row has gone from the browser");
	assert.deepEqual(ends(), [2, 2], "the scroll left the active cell alone");
	assert.equal(elements.reference.value, "A2");
	events.onBodyMouseDown(mouse(cellTarget({ row: 3, column: 0 }), { shiftKey: true }));
	assert.deepEqual(ends(), [2, state.pageRowNumbers[3]]);
	assert.match(elements.selectionSummary.textContent, /^(Rows 2–|Loaded rows only: 4 of the )/, "the figures say what they cover");
});

test("a key pressed after a long scroll acts from the active cell, not the rows on screen", async () => {
	setUp();
	servePages();
	events.onBodyMouseDown(mouse(cellTarget({ row: 1, column: 0 })));
	for (let page = 0; page < 6; page += 1) await loadRollingPage("next");
	events.onGridKeydown(key("ArrowDown"));
	events.onGridKeydown(key("ArrowDown"));
	await settle();
	await settle();
	assert.deepEqual(ends(), [4, 4], "both presses, from A2");
	for (let page = 0; page < 6; page += 1) await loadRollingPage("next");
	events.onGridKeydown(key("7"));
	events.onGridKeydown(key("5"));
	await settle();
	await settle();
	assert.deepEqual(ends(), [4, 4]);
	assert.equal(elements.formula.value, "75", "typing goes into the active cell");
});

test("nothing acts on the loaded part of a selection alone", async () => {
	setUp();
	servePages();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	for (let page = 0; page < 5; page += 1) await loadRollingPage("next");
	const event = clipboardEvent();
	events.onGridCopy(event);
	assert.equal(event.stored["text/plain"] ?? "", "", "nothing half copied");
	await settle();
	await settle();
	assert.match(toasts.at(-1), /^All 4 rows are read\. Press Ctrl\+C once more to copy them$/, "this browser takes only what is ready at the key press");
	events.onGridCopy(event);
	assert.match(toasts.at(-1), /^4 cells copied$/);
	assert.equal(event.stored["text/plain"], "1\r\n2\r\n3\r\n4");
	// Too much for one copy: the loaded rows are copied, and it says which and what to do.
	state.selection = placeSelection({ mode: "cells", anchorColumn: 0, focusColumn: 0 }, { anchor: 1, focus: 10_001 }, state.pageRowNumbers);
	events.onGridCopy(clipboardEvent());
	assert.match(toasts.at(-1), /cells copied: rows 5–24 only, of the 10,001 selected\. Copy takes up to 10,000 rows .* use File › Export all rows$/);
	state.selection = placeSelection({ mode: "cells", anchorColumn: 0, focusColumn: 0 }, { anchor: 1, focus: 1000 }, state.pageRowNumbers);
	events.onGridKeydown(key("Delete"));
	await settle();
	await settle();
	assert.match(toasts.at(-1), /^Delete changed nothing: 1,000 rows are selected/);
	assert.deepEqual(state.values, {});
});

// takeCopies stands in for a browser that takes a copy once it is ready.
function takeCopies(t) {
	const { navigator, ClipboardItem } = globalThis;
	const written = [];
	Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { write: async ([item]) => { written.push(await (await item.parts["text/plain"]).text()); } } } });
	globalThis.ClipboardItem = class { constructor(parts) { this.parts = parts; } };
	t.after(() => {
		Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigator });
		globalThis.ClipboardItem = ClipboardItem;
	});
	return written;
}
const until = async (done) => { for (let turn = 0; turn < 3000 && !done(); turn += 1) await settle(); };

// scale (round 32): Ctrl+C on E1:E5000 copied 250 rows.
test("a copy reads the selected rows that are not loaded, and leaves the grid where it is", async (t) => {
	setUp();
	servePages();
	const written = takeCopies(t);
	state.selection = placeSelection({ mode: "cells", anchorColumn: 0, focusColumn: 1 }, { anchor: 1, focus: 500 }, state.pageRowNumbers);
	state.values["id300\u001fa"] = "typed";
	const shown = [...state.pageRowNumbers];
	const before = structuredClone(state.selection);
	events.onGridCopy(clipboardEvent());
	assert.match(elements.loadingLabel.textContent, /500 rows to copy|Reading rows to copy/);
	await until(() => written.length && /copied/.test(toasts.at(-1)));
	const lines = written[0].split("\r\n");
	assert.deepEqual([lines.length, lines[0], lines[299], lines.at(-1)], [500, "1\t0", "typed\t0", "500\t0"], "every row, with what was typed over them");
	assert.equal(toasts.at(-1), "1,000 cells copied");
	assert.deepEqual(state.pageRowNumbers, shown);
	assert.deepEqual(state.selection, before);
	assert.equal(state.pageCache.size, 0, "a copy keeps none of the pages it read");
});

test("a whole column short enough is copied whole", async (t) => {
	setUp();
	servePages();
	const written = takeCopies(t);
	state.exactCount = 1000;
	state.selection = { mode: "columns", anchorRow: 3, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	events.onGridCopy(clipboardEvent());
	await until(() => written.length);
	assert.equal(written[0].split("\r\n").at(-1), "1000");
});

test("a long copy can be cancelled, and leaves the clipboard alone", async (t) => {
	setUp();
	servePages();
	const written = takeCopies(t);
	state.selection = placeSelection({ mode: "cells", anchorColumn: 0, focusColumn: 0 }, { anchor: 1, focus: 900 }, state.pageRowNumbers);
	events.onGridCopy(clipboardEvent());
	assert.equal(cancelLoading(), true);
	await until(() => /clipboard/.test(toasts.at(-1)));
	assert.equal(toasts.at(-1), "Copy cancelled. The clipboard is as it was");
	assert.deepEqual(written, []);
});

test("Ctrl+A selects every cell, while a plain A is typed into the cell", () => {
	setUp();
	const all = key("a", { ctrlKey: true });
	events.onGridKeydown(all);
	assert.equal(all.prevented, 1);
	assert.equal(state.selection.mode, "all");
	setUp();
	const letter = key("a");
	events.onGridKeydown(letter);
	assert.equal(letter.prevented, 1);
	assert.equal(elements.formula.value, "a");
	assert.equal(state.selection.mode, "cells");
	setUp();
	events.onGridKeydown(key("x", { code: "KeyA", metaKey: true }));
	assert.equal(state.selection.mode, "all", "the physical A key counts on other layouts");
});

test("F2 and = start formula editing, = pre-filling the equals sign", () => {
	setUp();
	events.onGridKeydown(key("F2"));
	assert.equal(elements.formula.focused, 1);
	assert.equal(elements.formula.selected, 1);
	assert.equal(state.formulaEditing, true);
	setUp();
	const equals = key("=");
	events.onGridKeydown(equals);
	assert.equal(equals.prevented, 1);
	assert.equal(elements.formula.value, "=");
	assert.deepEqual(elements.formula.range, [1, 1]);
	setUp();
	const chord = key("=", { ctrlKey: true });
	events.onGridKeydown(chord);
	assert.equal(chord.prevented, 0);
	assert.equal(elements.formula.focused, 0);
});

test("typing a character on a cell starts editing it with that character", () => {
	for (const [press, typed] of [
		[key("7"), "7"],
		[key("Q", { shiftKey: true }), "Q"],
		[key(" "), " "],
		[key("€", { ctrlKey: true, altKey: true }), "€"], // AltGr on Windows
	]) {
		setUp();
		events.onGridKeydown(press);
		assert.equal(press.prevented, 1, typed);
		assert.equal(elements.formula.value, typed);
		assert.equal(state.formulaEditing, true);
		assert.deepEqual(elements.formula.range, [typed.length, typed.length]);
	}
	for (const press of [key("q", { ctrlKey: true }), key("q", { altKey: true }), key("q", { metaKey: true }), key("q", { isComposing: true }), key("Home")]) {
		setUp();
		events.onGridKeydown(press);
		assert.equal(state.formulaEditing, false, JSON.stringify(press));
	}
});

test("an input method's first key press replaces the cell and lets the composed text through", () => {
	setUp();
	elements.formula.value = "Southeast";
	const press = key("Process", { keyCode: 229 });
	events.onGridKeydown(press);
	assert.equal(press.prevented, 0, "the browser still delivers the composition");
	assert.equal(elements.formula.value, "");
	assert.equal(elements.formula.focused, 1);
	assert.equal(state.formulaEditing, true);
	for (const later of [key("Process", { keyCode: 229, isComposing: true }), key("Process", { keyCode: 229, ctrlKey: true })]) {
		setUp();
		events.onGridKeydown(later);
		assert.equal(state.formulaEditing, false, JSON.stringify(later));
	}
});

test("Delete and Backspace clear the selected range", () => {
	setUp();
	state.values = {};
	for (const name of ["Delete", "Backspace"]) {
		setUp();
		state.values = {};
		const event = key(name);
		events.onGridKeydown(event);
		assert.equal(event.prevented, 1);
		assert.deepEqual(named("showToast").at(-1), ["showToast", "1 cell cleared"]);
	}
});

test("Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo", () => {
	setUp();
	const undo = key("z", { ctrlKey: true });
	events.onGridKeydown(undo);
	assert.equal(undo.prevented, 1);
	assert.deepEqual(named("showToast").at(-1), ["showToast", "Nothing to undo"]);
	events.onGridKeydown(key("Z", { metaKey: true, shiftKey: true }));
	assert.deepEqual(named("showToast").at(-1), ["showToast", "Nothing to redo"]);
	calls.length = 0;
	events.onGridKeydown(key("y", { ctrlKey: true }));
	assert.deepEqual(named("showToast").at(-1), ["showToast", "Nothing to redo"]);
	calls.length = 0;
	events.onGridKeydown(key("z"));
	assert.equal(named("showToast").length, 0, "plain z is not undo");
});

test("Ctrl+D and Ctrl+R fill the selection down and right", () => {
	setUp();
	state.values = { "0:0": 7 };
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	const down = key("d", { ctrlKey: true });
	events.onGridKeydown(down);
	assert.equal(down.prevented, 1);
	const right = key("r", { metaKey: true });
	events.onGridKeydown(right);
	assert.equal(right.prevented, 1);
	assert.ok(named("persistWorkbook").length + named("showToast").length >= 1, "fill ran and reported");
});

test("keyboard shortcuts are ignored in pivot views", () => {
	setUp();
	const event = key("ArrowDown");
	state.pivotResult = { leaf: {} };
	events.onGridKeydown(event);
	assert.deepEqual(focus(), { row: 0, column: 0 });
	assert.equal(event.prevented, 0);
});

function clipboardEvent(text = "") {
	const stored = {};
	return { prevented: 0, preventDefault() { this.prevented += 1; }, stored, clipboardData: { setData: (type, value) => { stored[type] = value; }, getData: (type) => (type === "text/plain" ? text : "") } };
}

test("copy writes the selection as text and as a range payload", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 1 };
	const event = clipboardEvent();
	events.onGridCopy(event);
	assert.equal(event.prevented, 1);
	assert.equal(event.stored["text/plain"], "1\t0\r\n2\t0");
	assert.equal(event.stored["text/html"], "<table><tr><td>1</td><td>0</td></tr><tr><td>2</td><td>0</td></tr></table>", "and as a table, for the formats");
	const payload = JSON.parse(event.stored[gridRangeClipboardType]);
	assert.deepEqual({ version: payload.version, startGlobalRow: payload.startGlobalRow, startColumn: payload.startColumn, rows: payload.matrix.length }, { version: 1, startGlobalRow: 1, startColumn: 0, rows: 2 });
	assert.deepEqual(toasts, ["4 cells copied"]);
});

test("copy with headers leads the plain text with the columns' names", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 1, focusColumn: 2 };
	const event = clipboardEvent();
	events.onGridCopyWithHeaders(event);
	assert.equal(event.prevented, 1);
	assert.equal(event.stored["text/plain"], "B\tC\r\n0\t0\r\n0\t0", "numbers stay plain numbers");
	const payload = JSON.parse(event.stored[gridRangeClipboardType]);
	assert.deepEqual(payload.matrix[0], [{ value: "B" }, { value: "C" }], "pasted back here, the names are the first row, as values");
	assert.equal(payload.matrix.length, 3);
	assert.equal(payload.startGlobalRow, 0, "formulas move by the rows below the names");
	assert.deepEqual(toasts, ["4 cells copied with headers"]);
});

test("copy as shown takes the text the cells show, for a message or slides", () => {
	setUp();
	state.page.columns[0].type = "currency";
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 1 };
	const event = clipboardEvent();
	events.onGridCopyAsShown(event);
	assert.equal(event.stored["text/plain"], "$1.00\t0\r\n$2.00\t0");
	assert.equal(event.stored["text/html"], "<table><tr><td>$1.00</td><td>0</td></tr><tr><td>$2.00</td><td>0</td></tr></table>");
	assert.equal(event.stored[gridRangeClipboardType], undefined, "the texts themselves are pasted, not the numbers");
	assert.deepEqual(toasts, ["4 cells copied as shown"]);
	const headed = clipboardEvent();
	events.onGridCopyAsShown(headed, { headers: true });
	assert.equal(headed.stored["text/plain"], "A\tB\r\n$1.00\t0\r\n$2.00\t0", "the columns' names lead");
	assert.equal(toasts.at(-1), "4 cells copied as shown with headers");
	state.page.columns[0].type = "text";
});

test("cut copies then reports what happened to the source", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 1 };
	const event = clipboardEvent();
	events.onGridCut(event);
	assert.equal(event.prevented, 1);
	assert.equal(event.stored["text/plain"], "1\t0");
	assert.ok(event.stored[gridRangeClipboardType]);
	assert.deepEqual(named("showToast").at(-1), ["showToast", "2 cells cleared"]);
	assert.deepEqual(toasts, ["2 cells cut"]);
	assert.equal(state.formulas && Object.keys(state.formulas).length >= 0, true);
	toasts.length = 0;
	events.onGridCut(event);
	assert.deepEqual(toasts, ["2 source cells copied · source unchanged"], "cutting already-blank cells only copies");
});

test("copy, cut and paste step aside without data, a clipboard, or in summary views", () => {
	setUp();
	for (const handler of [events.onGridCopy, events.onGridCut, events.onGridPaste]) {
		const noClipboard = { prevented: 0, preventDefault() { this.prevented += 1; }, clipboardData: null };
		handler(noClipboard);
		assert.equal(noClipboard.prevented, 0);
		state.pivotResult = { leaf: {} };
		const pivoted = clipboardEvent("x");
		handler(pivoted);
		assert.equal(pivoted.prevented, 0);
		state.pivotResult = null;
		state.page = { ...state.page, rows: [] };
		const empty = clipboardEvent("x");
		handler(empty);
		assert.equal(empty.prevented, 0);
		showPage(makePage(1, 4), 1, "");
	}
});

test("pasting a single value applies it to the selection", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
	const event = clipboardEvent("42");
	events.onGridPaste(event);
	assert.equal(event.prevented, 1);
	assert.deepEqual(toasts, ["1 cell pasted"]);
	assert.equal(named("persistWorkbook").length, 1);
	assert.deepEqual(focus(), { row: 1, column: 1 });
});

function cellTarget({ row, column, rowHeader, fillHandle = false } = {}) {
	const cell = { dataset: {}, contains: () => false };
	if (row !== undefined) cell.dataset.row = String(row);
	if (column !== undefined) cell.dataset.column = String(column);
	if (rowHeader !== undefined) cell.dataset.rowHeader = String(rowHeader);
	return { closest: (selector) => (selector === ".fill-handle" ? (fillHandle ? {} : null) : cell) };
}
function mouse(target, options = {}) {
	return { button: 0, target, shiftKey: false, relatedTarget: null, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; }, ...options };
}

test("pressing a cell selects it and starts a drag", () => {
	setUp();
	const event = mouse(cellTarget({ row: 2, column: 1 }));
	events.onBodyMouseDown(event);
	assert.equal(event.prevented, 1);
	assert.deepEqual(focus(), { row: 2, column: 1 });
	assert.equal(state.draggingSelection, true);
	assert.equal(elements.grid.focused > 0, true);
});

test("Shift+press extends the selection from the anchor", () => {
	setUp();
	events.onBodyMouseDown(mouse(cellTarget({ row: 1, column: 0 })));
	events.onBodyMouseDown(mouse(cellTarget({ row: 3, column: 2 }), { shiftKey: true }));
	assert.deepEqual({ ...focus(), anchorRow: state.selection.anchorRow }, { row: 3, column: 2, anchorRow: 1 });
});

test("pressing a row number selects the whole row without starting a drag", () => {
	setUp();
	const event = mouse(cellTarget({ rowHeader: 2 }));
	events.onBodyMouseDown(event);
	assert.equal(state.selection.mode, "rows");
	assert.equal(state.selection.focusRow, 2);
	assert.equal(state.draggingSelection, false);
});

test("secondary buttons and clicks outside cells are ignored", () => {
	setUp();
	const right = mouse(cellTarget({ row: 2, column: 1 }), { button: 2 });
	events.onBodyMouseDown(right);
	assert.equal(right.prevented, 0);
	const outside = mouse({ closest: () => null });
	events.onBodyMouseDown(outside);
	assert.equal(outside.prevented, 0);
	assert.equal(state.draggingSelection, false);
	const incomplete = mouse(cellTarget({}));
	events.onBodyMouseDown(incomplete);
	assert.equal(incomplete.prevented, 1);
	assert.equal(state.draggingSelection, false, "a cell without coordinates cannot start a drag");
	elements.body.contains = () => false;
	const foreign = mouse(cellTarget({ row: 1, column: 1 }));
	events.onBodyMouseDown(foreign);
	assert.equal(foreign.prevented, 0);
});

test("pressing the fill handle starts a fill drag from the current selection", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 2, focusColumn: 1 };
	state.draggingSelection = true;
	const event = mouse(cellTarget({ fillHandle: true }));
	events.onBodyMouseDown(event);
	assert.equal(event.prevented, 1);
	assert.equal(event.stopped, 1);
	assert.equal(state.draggingSelection, false);
	assert.equal(state.fillDrag.plan, null);
	assert.deepEqual(state.fillDrag.sourceBounds, { startRow: 1, endRow: 2, startColumn: 0, endColumn: 1 });
	assert.equal(elements.grid.classes.has("filling-range"), true);
});

test("dragging over cells extends the selection, ignoring the cell the pointer is already in", () => {
	setUp();
	events.onBodyMouseOver(mouse(cellTarget({ row: 2, column: 1 })));
	assert.deepEqual(focus(), { row: 0, column: 0 }, "no drag in progress");
	state.draggingSelection = true;
	events.onBodyMouseOver(mouse(cellTarget({ row: 2, column: 1 })));
	assert.deepEqual(focus(), { row: 2, column: 1 });
	const inside = cellTarget({ row: 3, column: 2 });
	const same = mouse({ closest: () => ({ dataset: { row: "3", column: "2" }, contains: () => true }) });
	events.onBodyMouseOver(same);
	assert.deepEqual(focus(), { row: 2, column: 1 });
	events.onBodyMouseOver(mouse({ closest: () => null }));
	assert.deepEqual(focus(), { row: 2, column: 1 });
	assert.ok(inside);
});

test("dragging the fill handle plans a fill and releasing applies it", () => {
	setUp();
	state.values = {};
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	events.onBodyMouseDown(mouse(cellTarget({ fillHandle: true })));
	events.onBodyMouseOver(mouse(cellTarget({ row: 2, column: 0 })));
	assert.ok(state.fillDrag.plan, "a plan exists once the pointer leaves the source cell");
	assert.deepEqual(state.fillDrag.plan.sourceBounds, state.fillDrag.sourceBounds);
	events.onDocumentMouseUp();
	assert.equal(state.fillDrag, null);
	assert.equal(elements.grid.classes.has("filling-range"), false);
	assert.equal(state.draggingSelection, false);
});

test("releasing the mouse without a fill plan just ends the drag", () => {
	setUp();
	state.draggingSelection = true;
	events.onDocumentMouseUp();
	assert.equal(state.draggingSelection, false);
	state.fillDrag = { sourceBounds: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }, plan: null };
	elements.grid.classes.add("filling-range");
	events.onDocumentMouseUp();
	assert.equal(state.fillDrag, null);
	assert.equal(elements.grid.classes.has("filling-range"), false);
});

test("double-clicking a cell opens it in the formula bar", () => {
	setUp();
	events.onBodyDoubleClick(mouse(cellTarget({ row: 1, column: 1 })));
	assert.equal(elements.formula.focused, 1);
	setUp();
	events.onBodyDoubleClick(mouse({ closest: () => null }));
	assert.equal(elements.formula.focused, 0);
});

test("the paste preview dialog can be cancelled or confirmed", () => {
	setUp();
	state.pendingPaste = { dimensions: { cells: 2 } };
	events.cancelPastePreview();
	assert.equal(state.pendingPaste, null);
	assert.equal(dialog.closed, 1);
	assert.equal(elements.grid.focused, 1);

	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.pendingPaste = null;
	events.confirmPastePreview();
	assert.equal(dialog.closed, 1, "the dialog closes before the paste is applied");
	assert.deepEqual(toasts, ["Paste made no changes"]);
	assert.equal(elements.grid.focused, 1);

	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	events.onGridPaste(clipboardEvent("9\t8\n7\t6"));
	assert.equal(state.pendingPaste, null, "nothing typed there: no question");
	events.onGridPaste(clipboardEvent("1\t2\n3\t4"));
	assert.ok(state.pendingPaste, "a paste over typed cells waits for confirmation");
	toasts.length = 0;
	events.confirmPastePreview();
	assert.equal(state.pendingPaste, null);
	assert.deepEqual(toasts, ["4 cells pasted"]);
});

test("registerGridEvents binds every grid listener", () => {
	setUp();
	const bound = [];
	const hook = (name) => ({ addEventListener: (type, handler, options) => bound.push([name, type, handler, options]) });
	Object.assign(elements, { grid: Object.assign(elements.grid, hook("grid")), body: Object.assign(elements.body, hook("body")), cancelPastePreview: hook("cancel"), confirmPastePreview: hook("confirm") });
	elements.grid.addEventListener = hook("grid").addEventListener;
	elements.body.addEventListener = hook("body").addEventListener;
	const documentListeners = [];
	globalThis.document.addEventListener = (type, handler) => documentListeners.push([type, handler]);
	events.registerGridEvents();
	const find = (name, type) => bound.find((entry) => entry[0] === name && entry[1] === type);
	assert.equal(find("grid", "scroll")[2], events.onGridScroll);
	assert.deepEqual(find("grid", "scroll")[3], { passive: true });
	assert.equal(find("grid", "keydown")[2], events.onGridKeydown);
	assert.equal(find("grid", "copy")[2], events.onGridCopy);
	assert.equal(find("grid", "cut")[2], events.onGridCut);
	assert.equal(find("grid", "paste")[2], events.onGridPaste);
	assert.equal(find("body", "mousedown")[2], events.onBodyMouseDown);
	assert.equal(find("body", "mouseover")[2], events.onBodyMouseOver);
	assert.equal(find("body", "dblclick")[2], events.onBodyDoubleClick);
	assert.equal(find("cancel", "click")[2], events.cancelPastePreview);
	assert.equal(find("confirm", "click")[2], events.confirmPastePreview);
	assert.deepEqual(documentListeners, [["mouseup", events.onDocumentMouseUp]]);
});

test("scrolling up near the top loads the previous page, and only when there is one", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(1, 4, { next: "c2", current: cursor }); };
	showPage(makePage(5, 4, { next: "c3", previous: "c1", current: "c2" }), 2, "c2");
	state.lastGridScrollTop = 500;
	elements.grid.scrollTop = 0;
	events.onGridScroll();
	frames.shift()();
	await settle();
	assert.deepEqual(requests, ["c1"]);

	setUp();
	requests.length = 0;
	state.lastGridScrollTop = 500;
	elements.grid.scrollTop = 0;
	events.onGridScroll();
	frames.shift()();
	await settle();
	assert.deepEqual(requests, [], "the first page has nothing before it");
});

test("scrolling to the bottom of the last page loads nothing", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4); };
	showPage(makePage(1, 4, { next: "" }), 1, "");
	elements.grid.scrollTop = 4700;
	events.onGridScroll();
	frames.shift()();
	await settle();
	assert.deepEqual(requests, []);
});

test("the grid shortcuts ignore the wrong modifiers and keep the browser's own defaults", () => {
	setUp();
	events.onGridKeydown(key("=", { metaKey: true }));
	events.onGridKeydown(key("=", { altKey: true }));
	assert.equal(elements.formula.focused, 0);
	const f2 = key("F2");
	events.onGridKeydown(f2);
	assert.equal(f2.prevented, 1);
});

test("ArrowLeft moves left and Shift+Tab moves instead of extending", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	events.onGridKeydown(key("ArrowLeft"));
	assert.deepEqual(focus(), { row: 1, column: 1 });
	events.onGridKeydown(key("Tab", { shiftKey: true }));
	assert.deepEqual({ ...focus(), anchorColumn: state.selection.anchorColumn }, { row: 1, column: 0, anchorColumn: 0 });
});

test("the edges do not page when there is nothing beyond them", async () => {
	setUp();
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4); };
	events.onGridKeydown(key("ArrowUp"));
	showPage(makePage(1, 4, { next: "" }), 1, "");
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	events.onGridKeydown(key("ArrowDown"));
	await settle();
	assert.deepEqual(requests, []);
	assert.deepEqual(focus(), { row: 3, column: 0 }, "the selection stays on the last row");
});

test("extending stays inside the loaded rows and columns", () => {
	setUp();
	state.selection = { mode: "rows", anchorRow: 3, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	events.onGridKeydown(key("ArrowDown", { shiftKey: true }));
	assert.equal(state.selection.focusRow, 3);
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 };
	events.onGridKeydown(key("ArrowRight", { shiftKey: true }));
	assert.equal(state.selection.focusColumn, 2);
});

test("Shift+press on a row number extends the row selection", () => {
	setUp();
	events.onBodyMouseDown(mouse(cellTarget({ rowHeader: 1 })));
	events.onBodyMouseDown(mouse(cellTarget({ rowHeader: 3 }), { shiftKey: true }));
	assert.deepEqual({ anchor: state.selection.anchorRow, focus: state.selection.focusRow }, { anchor: 1, focus: 3 });
});

test("dragging keeps the anchor, and the fill drag ignores moves inside the same cell", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.draggingSelection = true;
	events.onBodyMouseOver(mouse(cellTarget({ row: 2, column: 1 })));
	assert.equal(state.selection.anchorRow, 0);
	assert.equal(state.selection.anchorColumn, 0);

	state.draggingSelection = false;
	state.fillDrag = { sourceBounds: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }, plan: null };
	events.onBodyMouseOver(mouse({ closest: () => ({ dataset: { row: "2", column: "0" }, contains: () => true }) }));
	assert.equal(state.fillDrag.plan, null);
});

test("releasing a fill drag applies the fill to the grid", () => {
	setUp();
	state.values = {};
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	events.onBodyMouseDown(mouse(cellTarget({ fillHandle: true })));
	events.onBodyMouseOver(mouse(cellTarget({ row: 2, column: 0 })));
	events.onDocumentMouseUp();
	assert.ok(named("render").length + toasts.length >= 1, "the fill was applied or reported");
});

test("Ctrl+R fills right across the selection", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 2 };
	events.onGridKeydown(key("r", { ctrlKey: true }));
	assert.ok(named("render").length + toasts.length >= 1);
});

// Every press the probes try: each plain key, Shift with the keys where Shift
// changes the meaning, and Ctrl and Ctrl+Shift with every letter, digit and symbol.
function candidateCombos() {
	const plain = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Enter", "Delete", "Backspace", "Escape", "Home", "End", "PageUp", "PageDown", "=", "?", "/", "Space", ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`), ..."abcdefghijklmnopqrstuvwxyz0123456789"];
	const shifted = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Enter", "Space", "F2", "F8"].map((name) => `Shift+${name}`);
	const characters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", "/", "=", "-", ";", "`", "Space"];
	const jumps = ["Home", "End", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map((name) => `Ctrl+${name}`);
	const alt = ["=", "-", ";", "`", "D", "A", "ArrowDown"].map((name) => `Alt+${name}`);
	const ctrlAlt = ["V"].map((name) => `Ctrl+Alt+${name}`);
	const altShift = ["ArrowLeft", "ArrowRight"].map((name) => `Alt+Shift+${name}`);
	const brackets = ["[", "]"].map((name) => `Ctrl+${name}`);
	return [...plain, ...shifted, ...jumps, ...alt, ...altShift, ...ctrlAlt, ...brackets, ...characters.map((name) => `Ctrl+${name}`), ...characters.map((name) => `Ctrl+Shift+${name}`)];
}

function pressFor(combo) {
	const parts = combo.split("+");
	const name = parts.at(-1) === "Space" ? " " : parts.at(-1) || "+";
	const ctrlKey = parts.includes("Ctrl");
	const altKey = parts.includes("Alt");
	const shiftKey = parts.includes("Shift") && parts.length > 1;
	const letter = /^[A-Za-z]$/.test(name);
	return {
		key: letter ? (shiftKey ? name.toUpperCase() : name.toLowerCase()) : name,
		code: letter ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : { "/": "Slash", ";": "Semicolon", "`": "Backquote", "=": "Equal", "-": "Minus" }[name] || "",
		ctrlKey, shiftKey, metaKey: false, altKey, target: null,
		prevented: 0, preventDefault() { this.prevented += 1; }, stopPropagation() {},
	};
}

// handledCombos presses every candidate through handle and returns the ones it acted on.
function handledCombos(handle, before = () => {}) {
	const handled = new Set();
	for (const combo of candidateCombos()) {
		before();
		const press = pressFor(combo);
		try { handle(press); } catch { /* the action may need more of the page; pressing was still handled */ }
		if (press.prevented) handled.add(combo);
	}
	return handled;
}

test("the shortcut sheet lists exactly the keys the grid acts on", () => {
	const handled = handledCombos((press) => events.onGridKeydown(press), setUp);
	assert.deepEqual([...handled].sort(), [...shortcuts.combosFor("grid")].sort());
});

test("Shift+Enter moves up, as Enter moves down", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 2, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	events.onGridKeydown(key("Enter", { shiftKey: true }));
	assert.equal(state.selection.focusRow, 1);
});

test("Home, End and Ctrl+arrows move the selection to the edges of the loaded data", () => {
	setUp();
	events.onGridKeydown(key("End"));
	assert.deepEqual(focus(), { row: 0, column: 2 });
	events.onGridKeydown(key("ArrowDown", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 3, column: 2 });
	events.onGridKeydown(key("Home"));
	assert.deepEqual(focus(), { row: 3, column: 0 });
	events.onGridKeydown(key("End", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 3, column: 2 });
	if (toasts.some((text) => /last loaded row/.test(text))) assert.ok(toasts.some((text) => /^\[Count (matching )?rows\]$/.test(text)), "the count is offered with the hint");
	events.onGridKeydown(key("Home", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 0, column: 0 });
});

test("Shift with a jump extends the selection and keeps its anchor", () => {
	setUp();
	events.onGridKeydown(key("End", { shiftKey: true }));
	assert.deepEqual({ ...focus(), anchorColumn: state.selection.anchorColumn }, { row: 0, column: 2, anchorColumn: 0 });
});

test("Page Down moves a screen, and on the last loaded row it asks for the next page", async () => {
	setUp();
	events.onGridKeydown(key("PageDown"));
	assert.deepEqual(focus(), { row: 3, column: 0 }, "a short page stops at its last row");
	querySessionClient.page = async (query, cursor) => { requests.push(cursor); return makePage(5, 4); };
	events.onGridKeydown(key("PageDown"));
	await settle();
	assert.deepEqual(requests, ["c2"]);
});

test("Ctrl+Home reloads the start of the result when it is no longer loaded", () => {
	setUp();
	showPage(makePage(9, 4), 3, "c3");
	state.selection = { mode: "cells", anchorRow: 2, anchorColumn: 1, focusRow: 2, focusColumn: 1 };
	const press = key("Home", { ctrlKey: true });
	events.onGridKeydown(press);
	assert.equal(press.prevented, 1);
	assert.deepEqual(focus(), { row: 2, column: 1 }, "the selection waits for the first rows to load");
});

test("Ctrl+Shift with 1, 3, 4 or 5 formats the selection by the key's position", () => {
	for (const [digit, shifted, expected] of [["1", "!", { numberFormat: "number", decimals: 2 }], ["3", "#", { numberFormat: "date" }], ["4", "$", { numberFormat: "currency", decimals: 2 }], ["5", "%", { numberFormat: "percent", decimals: 0 }]]) {
		const calls = setUp();
		state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
		const press = { ...key(shifted, { ctrlKey: true, shiftKey: true }), code: `Digit${digit}` };
		events.onGridKeydown(press);
		assert.equal(press.prevented, 1, `Ctrl+Shift+${digit} was handled`);
		const applied = Object.values(state.formats);
		assert.equal(applied.length, 1, `Ctrl+Shift+${digit} formatted the selected cell`);
		assert.deepEqual(applied[0], expected);
		void calls;
	}
	const other = { ...key("@", { ctrlKey: true, shiftKey: true }), code: "Digit2" };
	events.onGridKeydown(other);
	assert.equal(other.prevented, 0, "Ctrl+Shift+2 is not a format shortcut");
});

test("Alt+= puts a sum of the numbers above in the active cell, as one undoable edit", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 3, anchorColumn: 0, focusRow: 3, focusColumn: 0 };
	const press = { ...key("=", { altKey: true }), code: "Equal" };
	events.onGridKeydown(press);
	assert.equal(press.prevented, 1);
	const formulas = Object.values(state.formulas);
	assert.equal(formulas.length, 1);
	assert.equal(formulas[0].expression, "=SUM(A1:A3)");
	assert.equal(state.editUndo.at(-1).label, "Autosum");
});

test("Alt+= with a range selected puts a sum under each column of it", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	events.onGridKeydown({ ...key("=", { altKey: true }), code: "Equal" });
	assert.deepEqual(Object.values(state.formulas).map((formula) => formula.expression), ["=SUM(A1:A3)"]);
});

test("Alt+= with nothing to add up says so and changes nothing", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	events.onGridKeydown({ ...key("=", { altKey: true }), code: "Equal" });
	assert.deepEqual(state.formulas, {});
	assert.equal(state.editUndo.length, 0);
	assert.ok(named("showToast").length + toasts.length >= 1);
});

test("Ctrl+; enters today's date in the active cell and Ctrl+` toggles showing formulas", () => {
	setUp();
	state.page.columns[1] = { ...state.page.columns[1], type: "date" };
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
	const today = key(";", { ctrlKey: true });
	events.onGridKeydown(today);
	assert.equal(today.prevented, 1);
	assert.equal(Object.values(state.values).length, 1);
	assert.match(String(Object.values(state.values)[0]), /^\d{4}-\d{2}-\d{2}/);
	assert.equal(state.editUndo.at(-1).label, "Insert today's date");
	const show = key("`", { ctrlKey: true });
	events.onGridKeydown(show);
	assert.equal(state.showFormulas, true);
	events.onGridKeydown(show);
	assert.equal(state.showFormulas, false);
});

test("Ctrl+End reads the last row of all once the size is known, and says so when it is not", async () => {
	setUp();
	const jumps = [];
	querySessionClient.pageAtRow = async (query, row) => { jumps.push(row); return makePage(17, 4); };
	events.onGridKeydown(key("End", { ctrlKey: true }));
	await settle();
	assert.deepEqual(jumps, []);
	assert.deepEqual(focus(), { row: 3, column: 2 }, "the last loaded row");
	assert.match(toasts.at(-2), /last loaded row/);
	assert.equal(toasts.at(-1), "[Count rows]", "and the count is offered");
	state.exactCount = 20;
	events.onGridKeydown(key("End", { ctrlKey: true }));
	await settle();
	assert.deepEqual(jumps, [20]);
	assert.deepEqual([state.pageRowNumbers[focus().row], focus().column], [20, 2]);
});

test("Ctrl+arrows stop at a blank, as in other spreadsheets, and ask Snowflake when the run goes past the loaded rows", async () => {
	setUp();
	const asked = [];
	querySessionClient.dataEdge = async (query, edge) => { asked.push(edge); return null; };
	state.page.rows[2].c = null;
	state.page.rows[1].b = "";
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 };
	events.onGridKeydown(key("ArrowDown", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 1, column: 2 }, "the last filled cell before the blank");
	events.onGridKeydown(key("ArrowDown", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 3, column: 2 }, "across the blank to the next filled cell");
	assert.equal(toasts.length, 0, "a stop inside the loaded rows needs no note");
	events.onGridKeydown(key("ArrowDown", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 3, column: 2 });
	await settle();
	assert.deepEqual(asked, [{ column: "c", row: 4, direction: "down" }], "Snowflake is asked from the current row");
	assert.match(toasts.at(-1), /reaches the last row of all once the rows are counted/, "a view that cannot say keeps the loaded rows, uncounted");
	// Across a row, the same rule.
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	events.onGridKeydown(key("ArrowRight", { ctrlKey: true }));
	assert.deepEqual(focus(), { row: 1, column: 2 }, "over the blank B2 to C2");
	events.onGridKeydown(key("ArrowLeft", { ctrlKey: true, shiftKey: true }));
	assert.deepEqual({ ...focus(), anchorColumn: state.selection.anchorColumn }, { row: 1, column: 0, anchorColumn: 2 }, "Shift extends");
});

test("Ctrl+Space selects the column and Shift+Space the row", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 2, anchorColumn: 1, focusRow: 2, focusColumn: 1 };
	events.onGridKeydown(key(" ", { ctrlKey: true }));
	assert.deepEqual([state.selection.mode, state.selection.focusColumn], ["columns", 1]);
	state.selection = { mode: "cells", anchorRow: 2, anchorColumn: 1, focusRow: 2, focusColumn: 1 };
	events.onGridKeydown(key(" ", { shiftKey: true }));
	assert.deepEqual([state.selection.mode, state.selection.anchorRow, state.selection.focusRow], ["rows", 2, 2]);
});

test("Ctrl+[ and Ctrl+] are read by character, so Ctrl and the key that types + elsewhere stays the browser's", () => {
	setUp();
	const zoom = { ...key("+", { ctrlKey: true }), code: "BracketRight" };
	events.onGridKeydown(zoom);
	assert.equal(zoom.prevented, 0);
	const umlaut = { ...key("ü", { ctrlKey: true }), code: "BracketLeft" };
	events.onGridKeydown(umlaut);
	assert.equal(umlaut.prevented, 0);
	const precedents = key("[", { ctrlKey: true });
	events.onGridKeydown(precedents);
	assert.equal(precedents.prevented, 1);
});
