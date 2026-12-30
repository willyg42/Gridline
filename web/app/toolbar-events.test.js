import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient }, { elements }, events, shortcuts, fileMenu] = await loadBrowserModules(["./state.js", "./elements.js", "./toolbar-events.js", "./shortcuts.js", "./file-menu.js"]);

const toasts = [];
let calls;
let focused;
let classes;
let panelLog;
let loadMessages;
let assistant;
function field(value = "") {
	return { value, focused: 0, selected: 0, blurred: 0, hidden: false, textContent: "", focus() { this.focused += 1; }, select() { this.selected += 1; }, blur() { this.blurred += 1; }, classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), toggle() {} }, setAttribute(name, value) { this.attributes = { ...this.attributes, [name]: value }; } };
}

function setUp() {
	calls = fakeActions({ globalRowNumber: (row) => row + 1, updateLocationHistoryControls: () => {} });
	loadMessages = [];
	querySessionClient.page = () => new Promise(() => {});
	assistant = { hidden: false, replaceChildren() {}, append() {} };
	toasts.length = 0;
	focused = 0;
	classes = new Set();
	panelLog = [];
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); } };
	const panel = (name) => ({ hidden: true, name, contains: (node) => node === globalThis.document.activeElement && node?.insidePanel === name });
	Object.assign(elements, {
		search: field(), reference: field(), pageSize: field("50"), connectedTableName: field(), connectedTableFrame: Object.assign(field(), { classList: { add: (name) => classes.add(`frame:${name}`), remove() {}, toggle() {} } }),
		goToDialog: { closed: 0, close() { this.closed += 1; } }, goToInput: field(), goToHint: field(),
		formula: field(), 
		grid: Object.assign(field(), { focus() { focused += 1; } }),
		filterPanel: panel("filter"), columnsPanel: panel("columns"),
		filterButton: { focus() { panelLog.push("focus:filter"); }, classList: { add() {}, remove() { panelLog.push("filter"); }, toggle() {} } },
		columnsButton: { classList: { add() {}, remove() { panelLog.push("columns"); }, toggle() {} }, setAttribute() {} },
		selectionSummary: { textContent: "" },
		loadingLabel: { set textContent(text) { loadMessages.push(text); } }, loading: { classList: { toggle() {} } },
		connectedTableRefreshState: { textContent: "", className: "" },
	});
	elements.cellFormulaAssistant = assistant;
	elements.grid.setAttribute = () => {};
	Object.assign(state, {
		search: "", pageSize: 50, formulaEditing: false, page: null, source: "DB.S.T", pivotResult: null,
		worksheets: [{ id: "w1", objects: [{ type: "connectedTable", id: "t1", name: "Orders" }], activeObjectId: "t1" }], activeWorksheetId: "w1",
		selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 },
		pageSegments: [], pageRowNumbers: [], locationBack: [], locationForward: [], filters: [], calculatedColumns: [], sort: "", direction: "asc",
		pageIndex: 1, cursor: "", cursorHistory: new Map([[1, ""]]), pageCache: new Map(), prefetches: new Map(), prefetchControllers: new Set(), prefetchGeneration: 0,
		virtualColumnWindow: { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" }, virtualWindow: { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 },
		requestEpoch: 0, requestController: null, columnLayout: { order: [], hidden: [], pinned: [], widths: {} }, exactCount: null, querySession: null,
	});
}
const named = (name) => calls.filter((call) => call[0] === name);
const settle = () => new Promise((resolve) => setImmediate(resolve));
const key = (name, options = {}) => ({ key: name, ctrlKey: false, metaKey: false, prevented: 0, preventDefault() { this.prevented += 1; }, ...options });
const originalToasts = (list) => list.slice();

test("typing in search waits for a pause, then restarts paging with the trimmed text", () => {
	setUp();
	mock.timers.enable({ apis: ["setTimeout"] });
	try {
		elements.search.value = "  ac";
		events.onSearchInput();
		mock.timers.tick(200);
		elements.search.value = "  acme ";
		events.onSearchInput();
		mock.timers.tick(299);
		assert.deepEqual(loadMessages, [], "typing again restarts the wait");
		mock.timers.tick(1);
		assert.equal(state.search, "acme");
		assert.deepEqual(loadMessages, ["Searching for “acme”…"]);
		elements.search.value = "   ";
		events.onSearchInput();
		mock.timers.tick(300);
		assert.equal(loadMessages.at(-1), "Clearing search…");
		assert.equal(state.search, "");
	} finally {
		mock.timers.reset();
	}
});

test("changing the page size reloads with that many rows", () => {
	setUp();
	elements.pageSize.value = "1000";
	events.onPageSizeChange();
	assert.equal(state.pageSize, 1000);
	assert.deepEqual(loadMessages, ["Loading 1,000 rows…"]);
});

test("Enter in the reference box reports a bad reference and keeps the cursor there", async () => {
	setUp();
	state.page = { rows: [{}], columns: [{}, {}] };
	elements.reference.value = "not a cell";
	const enter = key("Enter");
	await events.onReferenceKeydown(enter);
	assert.equal(enter.prevented, 1);
	assert.ok(toasts[0].length > 0);
	assert.equal(elements.reference.focused, 1);
	assert.equal(elements.reference.selected, 1);
	assert.equal(focused, 0);
});

test("Enter on a page-less worksheet is quietly ignored", async () => {
	setUp();
	elements.reference.value = "B2";
	await events.onReferenceKeydown(key("Enter"));
	assert.deepEqual(toasts, []);
	assert.equal(elements.reference.focused, 0);
});

test("Escape in the reference box restores the selection's reference and returns to the grid", async () => {
	setUp();
	state.page = { rows: [{}, {}], columns: [{}, {}] };
	state.pageRowNumbers = [1, 2];
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
	elements.reference.value = "garbage";
	const escape = key("Escape");
	await events.onReferenceKeydown(escape);
	assert.equal(elements.reference.value, "B2");
	assert.equal(focused, 1);
	const other = key("a");
	await events.onReferenceKeydown(other);
	assert.equal(other.prevented, 0);
	assert.equal(elements.reference.value, "B2");
});

test("the Go To dialog shows its error and stays open when the reference is rejected", async () => {
	setUp();
	state.page = { rows: [{}], columns: [{}] };
	elements.goToInput.value = "zzz";
	classes.add("error");
	const submit = { prevented: 0, preventDefault() { this.prevented += 1; } };
	await events.onGoToSubmit(submit);
	assert.equal(submit.prevented, 1);
	assert.ok(elements.goToHint.textContent.length > 0);
	assert.equal(classes.has("error"), true);
	assert.equal(elements.goToDialog.closed, 0);
	assert.equal(elements.goToInput.focused, 1);
	assert.equal(elements.goToInput.selected, 1);
	assert.equal(elements.goToInput.ariaInvalid, "true", "the field is marked wrong for assistive tools");
});

test("the Go To dialog closes after a reference is accepted", async () => {
	setUp();
	elements.goToInput.value = "A1";
	classes.add("error");
	await events.onGoToSubmit({ preventDefault() {} });
	assert.equal(elements.goToDialog.closed, 1, "with no page loaded the jump is a no-op that still closes");
	// supply (round 30): from the Pivot panel, focus went back to Update.
	assert.equal(focused, 1, "the grid has the keyboard, wherever Go to was opened from");
	assert.equal(classes.has("error"), false, "a previous error is cleared on submit");
	assert.equal(elements.goToInput.ariaInvalid, "false", "and the field is no longer marked wrong");
});

test("renaming the connected table saves the trimmed name", () => {
	setUp();
	elements.connectedTableName.value = "  Big orders ";
	events.onConnectedTableRename();
	assert.equal(state.worksheets[0].objects[0].name, "Big orders");
	assert.deepEqual(toasts, ["Renamed connected table to Big orders"]);
});

test("a blank name restores the previous one", () => {
	setUp();
	elements.connectedTableName.value = "   ";
	events.onConnectedTableRename();
	assert.equal(elements.connectedTableName.value, "Orders");
	assert.equal(state.worksheets[0].objects[0].name, "Orders");
	assert.deepEqual(toasts, []);
});

test("renaming with no connected table does nothing", () => {
	setUp();
	state.worksheets = [{ id: "w1", objects: [], activeObjectId: "" }];
	elements.connectedTableName.value = "x";
	events.onConnectedTableRename();
	assert.deepEqual(toasts, []);
});

test("Enter commits the name box and Escape reverts it", () => {
	setUp();
	elements.connectedTableName.value = "Draft";
	const enter = key("Enter");
	events.onConnectedTableNameKeydown(enter);
	assert.equal(enter.prevented, 1);
	assert.equal(focused, 1, "the grid takes the keyboard, not the page");
	assert.equal(elements.connectedTableName.value, "Draft");
	events.onConnectedTableNameKeydown(key("Escape"));
	assert.equal(elements.connectedTableName.value, "Orders");
	assert.equal(focused, 2);
	events.onConnectedTableNameKeydown(key("a"));
	assert.equal(focused, 2);
	state.worksheets = [{ id: "w1", objects: [], activeObjectId: "" }];
	events.onConnectedTableNameKeydown(key("Escape"));
	assert.equal(elements.connectedTableName.value, "");
});

test("pressing the connected table frame marks it selected", () => {
	setUp();
	events.onConnectedTableFrameMouseDown();
	assert.equal(classes.has("frame:selected"), true);
	assert.deepEqual(elements.connectedTableFrame.attributes, { "aria-selected": "true" });
});

test("typing in the formula bar marks it as editing", () => {
	setUp();
	events.onFormulaInput();
	assert.equal(state.formulaEditing, true);
});

test("Enter commits the formula and returns to the grid; Escape cancels editing", () => {
	setUp();
	state.page = { rows: [{}], columns: [{ key: "a" }] };
	state.formulaEditing = true;
	elements.formula.value = "";
	const enter = key("Enter");
	events.onFormulaKeydown(enter);
	assert.equal(enter.prevented, 1);
	assert.equal(state.formulaEditing, false, "the commit ends editing");
	assert.ok(focused >= 1);

	const beforeEscape = focused;
	state.formulaEditing = true;
	const escape = key("Escape");
	events.onFormulaKeydown(escape);
	assert.equal(escape.prevented, 1);
	assert.equal(state.formulaEditing, false);
	assert.equal(focused, beforeEscape + 1);

	const other = key("a");
	events.onFormulaKeydown(other);
	assert.equal(other.prevented, 0);
	assert.equal(focused, beforeEscape + 1);
});

test("Enter and Tab finish editing and move on, as they do on the grid", () => {
	for (const [press, row, column] of [[key("Enter"), 2, 1], [key("Enter", { shiftKey: true }), 0, 1], [key("Tab"), 1, 2], [key("Tab", { shiftKey: true }), 1, 0]]) {
		setUp();
		state.page = { rows: [{}, {}, {}], columns: [{ key: "a" }, { key: "b" }, { key: "c" }] };
		state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
		state.formulaEditing = true;
		elements.formula.value = "";
		events.onFormulaKeydown(press);
		assert.equal(press.prevented, 1);
		assert.deepEqual([state.selection.focusRow, state.selection.focusColumn], [row, column], `${press.shiftKey ? "Shift+" : ""}${press.key}`);
	}
	setUp();
	state.page = { rows: [{}, {}], columns: [{ key: "a" }] };
	state.formulaEditing = true;
	elements.formula.value = "=SUM(";
	events.onFormulaKeydown(key("Enter"));
	assert.equal(state.selection.focusRow, 0, "a rejected formula keeps the cell selected");
	assert.equal(named("showToast").length, 1);
});

test("leaving the formula bar hides suggestions and commits a pending edit", () => {
	setUp();
	state.page = { rows: [{}], columns: [{ key: "a" }] };
	state.formulaEditing = true;
	events.onFormulaBlur();
	assert.equal(assistant.hidden, true);
	assert.equal(state.formulaEditing, false);
	assistant.hidden = false;
	events.onFormulaBlur();
	assert.equal(assistant.hidden, true);
	events.onFormulaFocus();
});

test("Escape closes whichever side panels are open", () => {
	setUp();
	elements.filterPanel.hidden = false;
	elements.columnsPanel.hidden = false;
	events.onDocumentKeydown(key("Escape"));
	assert.deepEqual([elements.filterPanel.hidden, elements.columnsPanel.hidden], [true, true]);
	assert.deepEqual(panelLog, ["filter", "columns"]);
	panelLog.length = 0;
	events.onDocumentKeydown(key("Escape"));
	assert.deepEqual(panelLog, [], "closed panels are left alone");
	elements.columnsPanel.hidden = false;
	events.onDocumentKeydown(key("a"));
	assert.equal(elements.columnsPanel.hidden, false);
});

// a11y (round 27): Escape on a closed dropdown left the panel open.
test("Escape on a dropdown closes its open list first, then the panel", () => {
	setUp();
	const select = { tagName: "SELECT", open: true, matches(selector) { return selector === ":open" && this.open; }, closest: () => null };
	elements.filterPanel.hidden = false;
	events.onDocumentKeydown(key("Escape", { target: select }));
	assert.equal(elements.filterPanel.hidden, false, "the list had it");
	select.open = false;
	events.onDocumentKeydown(key("Escape", { target: select }));
	assert.equal(elements.filterPanel.hidden, true);
	select.matches = () => { throw new Error("unknown pseudo-class"); };
	elements.filterPanel.hidden = false;
	events.onDocumentKeydown(key("Escape", { target: select }));
	assert.equal(elements.filterPanel.hidden, false, "a browser that cannot say keeps the panel");
	elements.filterPanel.hidden = true;
});

test("renaming the connected table is one undo step", () => {
	setUp();
	state.editUndo = [];
	elements.connectedTableName.value = "Sales";
	events.onConnectedTableRename();
	assert.deepEqual(state.editUndo, [{ label: "Rename table", domain: "tableName", previous: "Orders", next: "Sales" }]);
	events.restoreTableName("Orders");
	assert.equal(elements.connectedTableName.value, "Orders");
	events.onConnectedTableRename();
	assert.equal(state.editUndo.length, 1, "the same name is no change");
	state.editUndo = [];
});

// a11y (round 25): Escape in the pivot panel sent the keyboard to the grid.
test("Escape inside the pivot panel goes back to the Pivot button", (t) => {
	setUp();
	const previous = globalThis.document.activeElement;
	const field = { insidePanel: "pivot" };
	const moved = [];
	const { querySelector, querySelectorAll } = globalThis.document;
	globalThis.document.activeElement = field;
	// No dialog is open over the page.
	Object.assign(globalThis.document, { querySelector: () => null, querySelectorAll: () => [] });
	t.after(() => {
		Object.assign(globalThis.document, { querySelector, querySelectorAll });
		globalThis.document.activeElement = previous;
		delete elements.pivotPanel;
		delete elements.pivotButton;
	});
	elements.pivotPanel = { hidden: false, contains: (node) => node === field };
	elements.pivotButton = { focus: () => moved.push("pivot button") };
	events.onDocumentKeydown(key("Escape"));
	assert.deepEqual(moved, ["pivot button"]);
	assert.equal(focused, 0, "not the grid");
	// first-time (round 26): after Update, Escape went to the Pivot button, so
	// Ctrl+End did nothing. With a pivot built and shown, it goes to the pivot.
	const banner = elements.pivotBanner;
	const result = state.pivotResult;
	t.after(() => { elements.pivotBanner = banner; state.pivotResult = result; });
	elements.pivotBanner = { hidden: false };
	state.pivotResult = { leaf: { rows: [] } };
	moved.length = 0;
	events.onDocumentKeydown(key("Escape"));
	assert.deepEqual(moved, [], "not the Pivot button");
	assert.equal(focused, 1, "the grid, where Ctrl+End then works");
});

test("Escape inside a side panel returns focus to the button that opened it", () => {
	setUp();
	const previous = globalThis.document.activeElement;
	const field = { insidePanel: "filter" };
	globalThis.document.activeElement = field;
	try {
		elements.filterPanel.hidden = false;
		events.onDocumentKeydown(key("Escape"));
		assert.deepEqual(panelLog, ["filter", "focus:filter"]);
		panelLog.length = 0;
		globalThis.document.activeElement = { insidePanel: "" };
		elements.filterPanel.hidden = false;
		events.onDocumentKeydown(key("Escape"));
		assert.deepEqual(panelLog, ["filter"], "focus elsewhere is left where it was");
	} finally {
		globalThis.document.activeElement = previous;
	}
});

test("Refresh goes back to the row that was selected, and stays at the top when that fails", async () => {
	setUp();
	state.page = { rows: [["a"]], columns: [{ key: "a" }] };
	state.pageRowNumbers = [2_500_000];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	let reference = "A2500000";
	const where = [];
	await events.onRefreshClick({ reset: async () => { reference = "A1"; }, current: () => reference, goTo: async (place) => { where.push(place); } });
	assert.deepEqual(where, ["A2500000"]);
	where.length = 0;
	reference = "A5";
	await events.onRefreshClick({ reset: async () => {}, current: () => reference, goTo: async (place) => { where.push(place); } });
	assert.deepEqual(where, [], "nothing to restore when the place did not change");
	reference = "B7";
	await events.onRefreshClick({ reset: async () => { reference = "A1"; }, current: () => reference, goTo: async () => { throw new Error("outside"); } });
	state.connectedTableError = "boom";
	reference = "B7";
	await events.onRefreshClick({ reset: async () => { reference = "A1"; }, current: () => reference, goTo: async (place) => where.push(place) });
	assert.deepEqual(where, [], "a failed refresh does not try to navigate");
	state.connectedTableError = "";
});

// a11y (round 29): Refresh data only repeated that the pivot was out of date.
test("Refresh updates a pivot that waits for it, but an automatic refresh leaves it waiting", async (t) => {
	setUp();
	const kept = state.pivot;
	t.after(() => { state.pivot = kept; state.pivotStatus = ""; });
	state.pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
	let updates = 0;
	const refresh = (automatic) => events.onRefreshClick({ automatic, reset: async () => { state.pivotStatus = "outdated"; }, updatePivot: async () => { updates += 1; state.pivotStatus = ""; } });
	await refresh(false);
	assert.equal(updates, 1);
	await refresh(true);
	assert.equal(updates, 1);
	await events.onRefreshClick({ reset: async () => { state.pivotStatus = ""; }, updatePivot: async () => { updates += 1; } });
	assert.equal(updates, 1, "one built again by the refresh itself is not built twice");
});

test("Ctrl+K focuses search and Ctrl+G opens Go To", () => {
	setUp();
	const search = key("K", { ctrlKey: true });
	events.onDocumentKeydown(search);
	assert.equal(search.prevented, 1);
	assert.equal(elements.search.focused, 1);
	const plain = key("k");
	events.onDocumentKeydown(plain);
	assert.equal(plain.prevented, 0);
	assert.equal(elements.search.focused, 1);
	const goTo = key("g", { metaKey: true });
	events.onDocumentKeydown(goTo);
	assert.equal(goTo.prevented, 1);
	assert.deepEqual(toasts, ["Open a worksheet before using Go To"]);
	assert.ok(originalToasts(toasts));
});

test("registerToolbarEvents binds the page controls", () => {
	setUp();
	const bound = new Map();
	const listen = (name) => (type, handler) => bound.set(`${name}:${type}`, handler);
	for (const name of ["search", "previous", "next", "locationBack", "locationForward", "reference", "goToForm", "cancelGoTo", "pageSize", "refresh", "connectedTableName", "connectedTableFrame", "numberFormat", "decreaseDecimals", "increaseDecimals", "clearFormatting", "formula"]) {
		elements[name] = Object.assign(elements[name] || field(), { addEventListener: listen(name) });
	}
	const alignments = [{ dataset: { alignment: "left" }, addEventListener: listen("align-left") }, { dataset: { alignment: "right" }, addEventListener: listen("align-right") }];
	elements.alignmentButtons = alignments;
	const documentBound = [];
	globalThis.document.addEventListener = (type, handler) => documentBound.push([type, handler]);
	events.registerToolbarEvents();
	assert.equal(bound.get("search:input"), events.onSearchInput);
	assert.equal(bound.get("reference:keydown"), events.onReferenceKeydown);
	assert.equal(bound.get("goToForm:submit"), events.onGoToSubmit);
	assert.equal(bound.get("pageSize:change"), events.onPageSizeChange);
	assert.equal(bound.get("connectedTableName:change"), events.onConnectedTableRename);
	assert.equal(bound.get("connectedTableName:keydown"), events.onConnectedTableNameKeydown);
	assert.equal(bound.get("connectedTableFrame:mousedown"), events.onConnectedTableFrameMouseDown);
	assert.equal(bound.get("formula:input"), events.onFormulaInput);
	assert.equal(bound.get("formula:focus"), events.onFormulaFocus);
	assert.equal(bound.get("formula:keydown"), events.onFormulaKeydown);
	assert.equal(bound.get("formula:blur"), events.onFormulaBlur);
	assert.deepEqual(documentBound.map(([type]) => type), ["keydown", "keydown"], "the page's keys, and undo from anywhere");
	assert.equal(documentBound[0][1], events.onDocumentKeydown);

	bound.get("refresh:click")();
	assert.equal(loadMessages.at(-1), "Refreshing query result…");
	let closes = 0;
	elements.goToDialog.close = () => { closes += 1; };
	bound.get("cancelGoTo:click")();
	assert.equal(closes, 1);
	for (const name of ["previous", "next", "locationBack", "locationForward", "numberFormat", "decreaseDecimals", "increaseDecimals", "clearFormatting", "align-left", "align-right"]) {
		assert.equal(typeof bound.get(`${name}:${name === "numberFormat" ? "change" : "click"}`), "function", name);
	}
	// With no page loaded the buttons are harmless.
	bound.get("previous:click")();
	bound.get("next:click")();
	bound.get("numberFormat:change")();
	bound.get("align-left:click")();
	bound.get("clearFormatting:click")();
	bound.get("locationBack:click")();
	bound.get("locationForward:click")();
});

test("Ctrl+K works with the Meta key too, and plain G does not open Go To", () => {
	setUp();
	const meta = key("k", { metaKey: true });
	events.onDocumentKeydown(meta);
	assert.equal(meta.prevented, 1);
	const plain = key("g");
	events.onDocumentKeydown(plain);
	assert.equal(plain.prevented, 0);
	assert.deepEqual(toasts, []);
});

test("renaming the connected table writes the workbook to storage", async () => {
	setUp();
	const saved = [];
	globalThis.localStorage = { getItem: () => null, setItem: (k, v) => saved.push(v), removeItem() {} };
	elements.connectedTableName.value = "Renamed";
	events.onConnectedTableRename();
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(saved.length, 1);
	assert.match(saved[0], /Renamed/);
});

test("the toolbar buttons apply formats, step history and refresh the query", () => {
	setUp();
	const bound = new Map();
	const listen = (name) => (type, handler) => bound.set(`${name}:${type}`, handler);
	for (const name of ["search", "previous", "next", "locationBack", "locationForward", "reference", "goToForm", "cancelGoTo", "pageSize", "refresh", "connectedTableName", "connectedTableFrame", "numberFormat", "decreaseDecimals", "increaseDecimals", "clearFormatting", "formula"]) {
		elements[name] = Object.assign(elements[name] || field(), { addEventListener: listen(name) });
	}
	elements.alignmentButtons = [{ dataset: { alignment: "right" }, addEventListener: listen("align-right") }, { dataset: { alignment: "center" }, addEventListener: listen("align-center") }];
	globalThis.document.addEventListener = () => {};
	events.registerToolbarEvents();

	state.page = { rows: [{ a: 1 }], columns: [{ key: "a", type: "number" }] };
	state.pageRowNumbers = [1];
	state.formats = {};
	elements.numberFormat.value = "currency";
	bound.get("numberFormat:change")();
	assert.match(JSON.stringify(state.formats), /currency/);
	bound.get("align-center:click")();
	assert.match(JSON.stringify(state.formats), /center/);
	state.formats = {};
	bound.get("increaseDecimals:click")();
	const more = JSON.stringify(state.formats);
	state.formats = {};
	bound.get("decreaseDecimals:click")();
	assert.notEqual(JSON.stringify(state.formats), more, "increase and decrease differ");

	state.pageCache = new Map([["k", {}]]);
	bound.get("refresh:click")();
	assert.equal(state.pageCache.size, 0, "refresh drops cached pages");

	state.locationBack = ["A1"];
	state.locationForward = [];
	bound.get("locationBack:click")();
	assert.deepEqual(state.locationBack, []);
	assert.equal(state.locationForward.length, 1);
});

test("the search shortcut hint is Command on Apple platforms and Control elsewhere", () => {
	assert.equal(events.searchShortcutLabel("MacIntel"), "⌘ K");
	assert.equal(events.searchShortcutLabel("iPad"), "⌘ K");
	assert.equal(events.searchShortcutLabel("Win32"), "Ctrl K");
	assert.equal(events.searchShortcutLabel("Linux x86_64"), "Ctrl K");
	assert.equal(events.searchShortcutLabel(undefined), "Ctrl K");
});

// Every press the probes try: each plain key, Shift with the keys where Shift
// changes the meaning, and Ctrl and Ctrl+Shift with every letter, digit and symbol.
function candidateCombos() {
	const plain = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Enter", "Delete", "Backspace", "Escape", "Home", "End", "PageUp", "PageDown", "=", "?", "/", ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`), ..."abcdefghijklmnopqrstuvwxyz0123456789"];
	const shifted = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab", "Enter", "F6"].map((name) => `Shift+${name}`);
	const alt = ["Alt+F5"];
	const characters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", "/", "=", "-"];
	const functionKeys = Array.from({ length: 12 }, (_, index) => `Ctrl+F${index + 1}`);
	const pages = ["Ctrl+PageUp", "Ctrl+PageDown", "Ctrl+Shift+PageUp", "Ctrl+Shift+PageDown"];
	return [...plain, ...shifted, ...characters.map((name) => `Ctrl+${name}`), ...characters.map((name) => `Ctrl+Shift+${name}`), ...functionKeys, ...pages, ...alt];
}

function pressFor(combo) {
	const parts = combo.split("+");
	const name = parts.at(-1) || "+";
	const ctrlKey = parts.includes("Ctrl");
	const shiftKey = parts.includes("Shift") && parts.length > 1;
	const letter = /^[A-Za-z]$/.test(name);
	return {
		key: letter ? (shiftKey ? name.toUpperCase() : name.toLowerCase()) : name,
		code: letter ? `Key${name.toUpperCase()}` : name === "/" ? "Slash" : "",
		ctrlKey, shiftKey, metaKey: false, altKey: parts.includes("Alt"), target: null,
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

test("the shortcut sheet lists exactly the keys the page-wide handler acts on", () => {
	// Find opens only over loaded rows, so this run has some.
	const withRows = () => {
		setUp();
		state.page = { rows: [{ a: "x" }], columns: [{ key: "a" }] };
		Object.assign(elements, { findBar: { hidden: true, classList: { toggle() {} } }, findInput: field("x"), findStatus: field(), findPrevious: field(), findNext: field() });
	};
	const handled = handledCombos((press) => events.onDocumentKeydown(press), withRows);
	assert.deepEqual([...handled].sort(), [...shortcuts.combosFor("document")].sort());
});

test("the shortcut sheet lists exactly the File menu shortcuts", () => {
	const handled = handledCombos((press) => { if (fileMenu.fileShortcut(press)) press.preventDefault(); });
	assert.deepEqual([...handled].sort(), [...shortcuts.combosFor("file")].sort());
});

test("the shortcut sheet opens with ? and Ctrl+/, but ? typed into a field is a character", () => {
	const handled = handledCombos((press) => { if (shortcuts.isShortcutSheetKey(press)) press.preventDefault(); });
	assert.deepEqual([...handled].sort(), [...shortcuts.combosFor("sheet")].sort());
	const field = { closest: (selector) => (selector.includes("input") ? {} : null) };
	assert.equal(shortcuts.isShortcutSheetKey({ ...pressFor("?"), target: field }), false);
	assert.equal(shortcuts.isShortcutSheetKey({ ...pressFor("Ctrl+/"), target: field }), true, "Ctrl+/ works from a field too");
	assert.equal(shortcuts.isShortcutSheetKey({ ...pressFor("/"), metaKey: true }), true, "Command+/ on a Mac");
});

test("the shortcut sheet lists exactly the key that opens the command palette", async () => {
	const { isPaletteKey } = await import("./commands.js");
	const handled = handledCombos((press) => { if (isPaletteKey(press)) press.preventDefault(); });
	assert.deepEqual([...handled].sort(), [...shortcuts.combosFor("palette")].sort());
});

test("every listed shortcut has keys and a description, and probed ones name their presses", () => {
	for (const group of shortcuts.shortcutGroups) {
		for (const shortcut of group.shortcuts) {
			assert.ok(shortcut.keys.length && shortcut.label, JSON.stringify(shortcut));
			if (["grid", "document", "file", "sheet", "palette"].includes(shortcut.handler)) assert.ok(shortcut.combos?.length, shortcut.label);
		}
	}
	assert.equal(shortcuts.keyLabel("Ctrl", "MacIntel"), "⌘");
	assert.equal(shortcuts.keyLabel("Ctrl", "Win32"), "Ctrl");
});

test("F4 in the formula bar cycles the reference at the caret and keeps it selected", () => {
	setUp();
	elements.formula.value = "=SUM(B2:B5)";
	elements.formula.selectionStart = 6;
	elements.formula.setSelectionRange = function setSelectionRange(start, end) { this.range = [start, end]; };
	const press = key("F4");
	events.onFormulaKeydown(press);
	assert.equal(press.prevented, 1);
	assert.equal(elements.formula.value, "=SUM($B$2:B5)");
	assert.deepEqual(elements.formula.range, [5, 9]);
	elements.formula.selectionStart = 6;
	events.onFormulaKeydown(key("F4"));
	assert.equal(elements.formula.value, "=SUM(B$2:B5)");
	elements.formula.value = "=1+2";
	elements.formula.selectionStart = 2;
	const none = key("F4");
	events.onFormulaKeydown(none);
	assert.equal(none.prevented, 1, "F4 never reaches the browser");
	assert.equal(elements.formula.value, "=1+2");
});

test("Escape in the empty search box goes back to the grid; with text the box clears first", () => {
	setUp();
	let prevented = 0;
	elements.search.value = "R2029";
	events.onSearchKeydown({ key: "Escape", preventDefault() { prevented += 1; } });
	assert.equal(focused, 0, "the browser clears the text first");
	elements.search.value = "";
	events.onSearchKeydown({ key: "Escape", preventDefault() { prevented += 1; } });
	assert.equal(focused, 1);
	assert.equal(prevented, 1);
	events.onSearchKeydown({ key: "a", preventDefault() { prevented += 1; } });
	assert.equal(focused, 1);
});

test("a click in the name box keeps the whole reference selected, also after a refused entry left it selected", (t) => {
	const on = new Map();
	const box = { value: "A2000000000", selectionStart: 11, selectionEnd: 11, dataset: {}, addEventListener: (type, handler) => on.set(type, handler), select() { this.selectionStart = 0; this.selectionEnd = this.value.length; } };
	const before = globalThis.document.activeElement;
	t.after(() => { globalThis.document.activeElement = before; });
	events.registerNameBoxClicks(box);
	const click = () => {
		on.get("mousedown")();
		globalThis.document.activeElement = box;
		let prevented = false;
		// The browser puts the caret where the pointer is, unless stopped.
		on.get("mouseup")({ preventDefault: () => { prevented = true; } });
		if (!prevented) box.selectionStart = box.selectionEnd = 3;
	};
	globalThis.document.activeElement = null;
	box.select();
	click();
	assert.deepEqual([box.selectionStart, box.selectionEnd], [0, 11]);
	click();
	assert.deepEqual([box.selectionStart, box.selectionEnd], [0, 11], "focused already, with all of it selected");
	box.selectionStart = box.selectionEnd = 2;
	click();
	assert.equal(box.selectionStart, 3, "a caret being moved by hand stays movable");
});
