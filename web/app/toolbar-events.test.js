import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient }, { elements }, events] = await loadBrowserModules(["./state.js", "./elements.js", "./toolbar-events.js"]);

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
	elements.toast = { classList: { add() {}, remove() {} }, set textContent(text) { toasts.push(text); } };
	const panel = (name) => ({ hidden: true, name });
	Object.assign(elements, {
		search: field(), reference: field(), pageSize: field("50"), connectedTableName: field(), connectedTableFrame: Object.assign(field(), { classList: { add: (name) => classes.add(`frame:${name}`), remove() {}, toggle() {} } }),
		goToDialog: { closed: 0, close() { this.closed += 1; } }, goToInput: field(), goToHint: field(),
		formula: field(), 
		grid: Object.assign(field(), { focus() { focused += 1; } }),
		filterPanel: panel("filter"), columnsPanel: panel("columns"), groupPanel: panel("group"),
		filterButton: { classList: { add() {}, remove() { panelLog.push("filter"); }, toggle() {} } },
		columnsButton: { classList: { add() {}, remove() { panelLog.push("columns"); }, toggle() {} } },
		groupButton: { classList: { add() {}, remove() {}, toggle() { panelLog.push("group"); } } },
		selectionSummary: { textContent: "" },
		loadingLabel: { set textContent(text) { loadMessages.push(text); } }, loading: { classList: { toggle() {} } },
		connectedTableRefreshState: { textContent: "", className: "" },
	});
	elements.cellFormulaAssistant = assistant;
	elements.grid.setAttribute = () => {};
	Object.assign(state, {
		search: "", pageSize: 50, formulaEditing: false, page: null, source: "DB.S.T", groupResult: null, pivotResult: null, groupDraft: null,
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
});

test("the Go To dialog closes after a reference is accepted", async () => {
	setUp();
	elements.goToInput.value = "A1";
	classes.add("error");
	await events.onGoToSubmit({ preventDefault() {} });
	assert.equal(elements.goToDialog.closed, 1, "with no page loaded the jump is a no-op that still closes");
	assert.equal(classes.has("error"), false, "a previous error is cleared on submit");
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
	assert.equal(elements.connectedTableName.blurred, 1);
	assert.equal(elements.connectedTableName.value, "Draft");
	events.onConnectedTableNameKeydown(key("Escape"));
	assert.equal(elements.connectedTableName.value, "Orders");
	assert.equal(elements.connectedTableName.blurred, 2);
	events.onConnectedTableNameKeydown(key("a"));
	assert.equal(elements.connectedTableName.blurred, 2);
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
	assert.equal(focused, 1);

	state.formulaEditing = true;
	const escape = key("Escape");
	events.onFormulaKeydown(escape);
	assert.equal(escape.prevented, 1);
	assert.equal(state.formulaEditing, false);
	assert.equal(focused, 2);

	const other = key("a");
	events.onFormulaKeydown(other);
	assert.equal(other.prevented, 0);
	assert.equal(focused, 2);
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
	elements.groupPanel.hidden = false;
	events.onDocumentKeydown(key("Escape"));
	assert.deepEqual([elements.filterPanel.hidden, elements.columnsPanel.hidden, elements.groupPanel.hidden], [true, true, true]);
	assert.deepEqual(panelLog, ["filter", "columns", "group"]);
	panelLog.length = 0;
	events.onDocumentKeydown(key("Escape"));
	assert.deepEqual(panelLog, [], "closed panels are left alone");
	elements.columnsPanel.hidden = false;
	events.onDocumentKeydown(key("a"));
	assert.equal(elements.columnsPanel.hidden, false);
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
	for (const name of ["search", "previous", "next", "locationBack", "locationForward", "reference", "goToForm", "cancelGoTo", "pageSize", "refresh", "connectedTableName", "configureConnectedTable", "connectedTableFrame", "numberFormat", "decreaseDecimals", "increaseDecimals", "clearFormatting", "formula"]) {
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
	assert.deepEqual(documentBound, [["keydown", events.onDocumentKeydown]]);

	bound.get("refresh:click")();
	assert.equal(loadMessages.at(-1), "Refreshing query result…");
	let columnsClicks = 0;
	elements.columnsButton.click = () => { columnsClicks += 1; };
	bound.get("configureConnectedTable:click")();
	assert.equal(columnsClicks, 1);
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

test("renaming the connected table writes the workbook to storage", () => {
	setUp();
	const saved = [];
	globalThis.localStorage = { getItem: () => null, setItem: (k, v) => saved.push(v), removeItem() {} };
	elements.connectedTableName.value = "Renamed";
	events.onConnectedTableRename();
	assert.equal(saved.length, 1);
	assert.match(saved[0], /Renamed/);
});

test("the toolbar buttons apply formats, step history and refresh the query", () => {
	setUp();
	const bound = new Map();
	const listen = (name) => (type, handler) => bound.set(`${name}:${type}`, handler);
	for (const name of ["search", "previous", "next", "locationBack", "locationForward", "reference", "goToForm", "cancelGoTo", "pageSize", "refresh", "connectedTableName", "configureConnectedTable", "connectedTableFrame", "numberFormat", "decreaseDecimals", "increaseDecimals", "clearFormatting", "formula"]) {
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
