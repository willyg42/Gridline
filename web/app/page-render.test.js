import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, { render, renderRowCount }] = await loadBrowserModules(["./state.js", "./elements.js", "./page-render.js"]);

function node() {
	const item = { children: [], attributes: {}, dataset: {}, style: {}, title: "", textContent: "", classes: new Set(), addEventListener() {}, replaceChildren(...kids) { item.children = kids; },
		classList: { toggle(name, on) { on ? item.classes.add(name) : item.classes.delete(name); }, add: (...names) => names.forEach((name) => item.classes.add(name)), remove: (...names) => names.forEach((name) => item.classes.delete(name)), contains: (name) => item.classes.has(name) },
		append(...kids) { kids.forEach((kid) => { kid.parent = item; }); item.children.push(...kids); }, prepend(...kids) { item.children.unshift(...kids); },
		setAttribute(name, value) { item.attributes[name] = value; }, remove() {}, querySelector: () => null, querySelectorAll: () => [] };
	Object.defineProperty(item, "className", { get: () => [...item.classes].join(" "), set: (value) => { item.classes = new Set(String(value).split(/\s+/).filter(Boolean)); } });
	return item;
}

const columns = [{ key: "a", label: "A", type: "number", width: 100 }, { key: "b", label: "B", type: "text", width: 100 }];
const makePage = (overrides = {}) => ({
	columns, availableColumns: columns, rows: [{ a: 1, b: "x" }, { a: 2, b: "y" }], rowIds: ["1", "2"], nextCursor: "", startRow: 1,
	queryId: "q-1", elapsedMs: 12, warehouse: "WH", countMode: "none", approximateRows: 0, source: { database: "DB", schema: "S", table: "T" }, ...overrides,
});

globalThis.Option = function Option(label, value) { return { label, value, textContent: label }; };

function setUp() {
	fakeActions({ globalRowNumber: (row) => row + 1, renderFormattingToolbar: () => {} });
	// Other test files share this module and leave their own stand-ins behind.
	for (const name of Object.keys(elements)) elements[name] = Object.assign(node(), { value: "" });
	for (const name of ["sourceLocation", "sourceTable", "groupBanner", "pivotBanner", "dataGrid", "queryTime", "queryId", "warehouse", "activeColumnCount", "previous", "next", "visibleRows", "selectionSummary", "formattingStatus", "rowCount", "columnsPanel"]) {
		elements[name] = node();
	}
	elements.columnsPanel.hidden = true;
	elements.alignmentButtons = [];
	elements.filterOperator = Object.assign(node(), { options: [], value: "" });
	Object.assign(elements, {
		grid: Object.assign(node(), { scrollTop: 0, scrollHeight: 5000, clientHeight: 300, clientWidth: 1000, scrollLeft: 0, focus() {} }),
		body: Object.assign(node(), { querySelectorAll: () => [], querySelector: () => null }), head: Object.assign(node(), { querySelector: () => null }),
		reference: { value: "" }, formula: { value: "", classList: { toggle() {} } },
	});
	globalThis.document.createElement = node;
	globalThis.document.createDocumentFragment = node;
	globalThis.window.requestIdleCallback = () => {};
	globalThis.requestAnimationFrame = () => 0;
	Object.assign(state, {
		source: "DB.S.T", pageSize: 4, sort: "", direction: "asc", search: "", filters: [], calculatedColumns: [], pageIndex: 1, cursor: "", cursorHistory: new Map([[1, ""]]),
		exactCount: null, countState: "idle", groupResult: null, pivotResult: null, formulaValueCache: new Map([["x", 1]]),
		virtualWindow: { start: 5, end: 5, topSpacer: 1, bottomSpacer: 1 }, virtualColumnWindow: null, formulas: {}, values: {}, formats: {},
		columnLayout: { order: [], hidden: [], pinned: [], widths: {} }, availableColumns: columns, calculatedColumns: [],
		worksheets: [{ id: "w1", objects: [{ type: "connectedTable", id: "t1", name: "Orders" }], activeObjectId: "t1" }], activeWorksheetId: "w1",
		selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 }, pageSegments: [], pageRowNumbers: [1, 2],
		connectedTableError: "", lastGridScrollTop: 0, charts: [], pivot: { rows: [], columns: [], measures: [], filters: [] },
	});
	state.page = makePage();
	state.pageSegments = [{ cursor: "", pageIndex: 1, page: state.page }];
}

test("the row count shows the exact total once it is known", () => {
	setUp();
	state.exactCount = 1234567;
	renderRowCount();
	assert.equal(elements.rowCount.textContent, "1,234,567");
	assert.equal(elements.rowCount.title, "1,234,567 exact rows");
});

test("an exact count that is still running reads Counting", () => {
	setUp();
	state.page.countMode = "exact";
	renderRowCount();
	assert.equal(elements.rowCount.textContent, "Counting…");
});

test("a background count shows its progress and failure", () => {
	setUp();
	state.page.countMode = "async";
	for (const [countState, text] of [["queued", "Queued…"], ["failed", "Unavailable"], ["running", "Counting…"], ["idle", "Counting…"]]) {
		state.countState = countState;
		renderRowCount();
		assert.equal(elements.rowCount.textContent, text, countState);
		assert.equal(elements.rowCount.title, countState === "failed" ? "The background exact count failed and can be retried shortly" : "The full source table is being counted in the background");
	}
});

test("an estimate is abbreviated, and a disabled count says how to enable it", () => {
	setUp();
	state.page.approximateRows = 2_500_000;
	renderRowCount();
	assert.equal(elements.rowCount.textContent, "2.5M");
	assert.equal(elements.rowCount.title, "2,500,000 estimated rows in the full source table");
	state.page.approximateRows = 0;
	renderRowCount();
	assert.equal(elements.rowCount.textContent, "Unavailable");
	assert.match(elements.rowCount.title, /SNOWFLAKE_COUNT_MODE=exact/);
});

test("detail rows fill the source labels, query stats and grid dimensions", () => {
	setUp();
	render();
	assert.equal(elements.sourceLocation.textContent, "DB / S");
	assert.equal(elements.sourceTable.textContent, "T");
	assert.equal(elements.sourceTable.title, "DB.S.T");
	assert.equal(elements.queryTime.textContent, "12 ms");
	assert.equal(elements.queryId.textContent, "Query q-1");
	assert.equal(elements.warehouse.textContent, "WH");
	assert.equal(elements.dataGrid.attributes["aria-rowcount"], "3");
	assert.equal(elements.dataGrid.attributes["aria-colcount"], "3");
	assert.equal(elements.groupBanner.hidden, true);
	assert.equal(elements.pivotBanner.hidden, true);
	assert.equal(elements.rowCount.textContent, "Unavailable");
	assert.equal(state.formulaValueCache.size, 0, "stale formula results are dropped");
	assert.notEqual(state.virtualWindow.start, 5, "the virtual window restarts from the top");
});

test("a source with no database, schema or table falls back to placeholders", () => {
	setUp();
	state.page = makePage({ source: undefined });
	render();
	assert.equal(elements.sourceLocation.textContent, "DATABASE / SCHEMA");
	assert.equal(elements.sourceTable.textContent, "TABLE");
	assert.equal(elements.sourceTable.title, "");
	state.page = makePage({ source: { table: "ONLY" } });
	render();
	assert.equal(elements.sourceLocation.textContent, "DATABASE / SCHEMA");
	assert.equal(elements.sourceTable.title, "ONLY");
});

test("the columns panel is refreshed with the page only while it is open", () => {
	setUp();
	let reads = 0;
	elements.columnSearch = { get value() { reads += 1; return ""; } };
	elements.columnList = node();
	render();
	assert.equal(reads, 0);
	elements.columnsPanel.hidden = false;
	render();
	assert.equal(reads, 1);
});

test("a grouped result replaces the detail stats and disables formatting", () => {
	setUp();
	state.groupResult = { rows: [{}, {}, {}], elapsedMs: 40, queryId: "g-1", warehouse: "GW", truncated: false, dimensions: [], measures: [], columns: [] };
	try { render(); } catch (error) { assert.fail(`render failed: ${error.stack}`); }
	assert.equal(elements.groupBanner.hidden, false);
	assert.equal(elements.pivotBanner.hidden, true);
	assert.equal(elements.queryTime.textContent, "40 ms");
	assert.equal(elements.queryId.textContent, "Query g-1");
	assert.equal(elements.warehouse.textContent, "GW");
	assert.equal(elements.activeColumnCount.textContent, "3 grouped results");
	assert.equal(elements.previous.disabled, true);
	assert.equal(elements.next.disabled, true);
	assert.equal(elements.visibleRows.textContent, "3 leaf groups");
	assert.equal(elements.selectionSummary.textContent, "Grouped view · expand or collapse rows");
	assert.equal(elements.formattingStatus.textContent, "Formatting is available in detail rows");
});

test("a truncated group result says only the first 500 are shown", () => {
	setUp();
	state.groupResult = { rows: [{}], elapsedMs: 1, queryId: "g", warehouse: "W", truncated: true, dimensions: [], measures: [], columns: [] };
	render();
	assert.equal(elements.visibleRows.textContent, "1 leaf groups · first 500 shown");
});

const pivot = (extra = {}) => ({
	leaf: { rows: [{}, {}], columns: [], elapsedMs: 10, queryId: "p-1", warehouse: "PW", truncated: false, ...extra },
	rowTotals: { elapsedMs: 5 }, columnTotals: { elapsedMs: 7 }, grandTotal: { elapsedMs: 3 }, rowDimensions: [], columnDimensions: [], measures: [],
});

test("a pivot result totals the elapsed time across its queries", () => {
	setUp();
	state.pivotResult = pivot();
	render();
	assert.equal(elements.pivotBanner.hidden, false);
	assert.equal(elements.groupBanner.hidden, true);
	assert.equal(elements.queryTime.textContent, "25 ms");
	assert.equal(elements.queryId.textContent, "Query p-1");
	assert.equal(elements.warehouse.textContent, "PW");
	assert.equal(elements.activeColumnCount.textContent, "2 pivot cells");
	assert.equal(elements.visibleRows.textContent, "2 leaf cells");
	assert.equal(elements.selectionSummary.textContent, "Pivot table · double-click a value for detail rows");
	assert.equal(elements.previous.disabled, true);
	assert.equal(elements.next.disabled, true);
	assert.equal(elements.formattingStatus.textContent, "Formatting is available in detail rows");
});

test("a pivot with missing totals and a truncated leaf is summarised honestly", () => {
	setUp();
	state.pivotResult = { ...pivot({ truncated: true, elapsedMs: 9 }), rowTotals: null, columnTotals: undefined, grandTotal: {} };
	render();
	assert.equal(elements.queryTime.textContent, "9 ms");
	assert.equal(elements.visibleRows.textContent, "2 leaf cells · first 500 shown");
});

test("grouped results win over a stale pivot result", () => {
	setUp();
	state.groupResult = { rows: [], elapsedMs: 1, queryId: "g", warehouse: "W", truncated: false, dimensions: [], measures: [], columns: [] };
	state.pivotResult = pivot();
	render();
	assert.equal(elements.activeColumnCount.textContent, "0 grouped results");
});

test("grouped and pivot views turn the formatting toolbar off", () => {
	setUp();
	elements.numberFormat = { disabled: false };
	elements.alignmentButtons = [{ disabled: false }];
	for (const name of ["decreaseDecimals", "increaseDecimals", "clearFormatting"]) elements[name] = { disabled: false };
	state.groupResult = { rows: [], elapsedMs: 1, queryId: "g", warehouse: "W", truncated: false, dimensions: [], measures: [], columns: [] };
	render();
	assert.equal(elements.numberFormat.disabled, true);
	assert.equal(elements.alignmentButtons[0].disabled, true);
	elements.numberFormat.disabled = false;
	state.groupResult = null;
	state.pivotResult = pivot();
	render();
	assert.equal(elements.numberFormat.disabled, true);
});

test("the cell tools are hidden in grouped and pivot views and back in detail rows", () => {
	setUp();
	render();
	assert.equal(elements.connectedTableFrame.classes.has("summary-view"), false);
	state.groupResult = { rows: [], elapsedMs: 1, queryId: "g", warehouse: "W", truncated: false, dimensions: [], measures: [], columns: [] };
	render();
	assert.equal(elements.connectedTableFrame.classes.has("summary-view"), true);
	state.groupResult = null;
	state.pivotResult = pivot();
	render();
	assert.equal(elements.connectedTableFrame.classes.has("summary-view"), true);
	state.pivotResult = null;
	render();
	assert.equal(elements.connectedTableFrame.classes.has("summary-view"), false);
});
