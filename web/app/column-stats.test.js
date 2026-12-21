import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { state }, stats] = await loadBrowserModules(["./elements.js", "./state.js", "./column-stats.js"]);

function node() {
	return {
		hidden: false, disabled: false, textContent: "", title: "", className: "", style: {}, children: [],
		append(...items) { this.children.push(...items); }, replaceChildren() { this.children = []; },
		addEventListener(type, handler) { (this.handlers ??= {})[type] = handler; },
	};
}

const requests = [];
let answer = null;

function setUp() {
	globalThis.document.createElement = () => node();
	for (const name of ["columnStatsButton", "columnStatsPanel", "columnStatsTitle", "columnStatsStatus", "columnStatsSummary", "columnStatsBars", "closeColumnStats", "refreshColumnStats", "controlTotal", "controlExpected", "controlResult", "controlTableButton", "controlTableTotal"]) elements[name] = node();
	elements.columnStatsPanel.hidden = true;
	requests.length = 0;
	answer = { kind: "text", rows: 30, blank: 0, distinct: 2, distinctApproximate: true, minimum: "East", maximum: "West", topValues: [{ value: "West", count: 20 }, { value: "East", count: 10 }], elapsedMs: 120 };
	globalThis.fetch = async (url, init) => {
		requests.push({ url, body: JSON.parse(init.body) });
		return { ok: true, json: async () => answer };
	};
	Object.assign(state, {
		source: "DB.S.T", search: "", filters: [], calculatedColumns: [], pivotResult: null,
		page: { columns: [{ key: "region", label: "Region", type: "text" }, { key: "status", label: "Status", type: "status" }], rows: [{}, {}] },
		selection: { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 0 },
	});
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the footer button appears only with one whole column selected", () => {
	setUp();
	stats.renderColumnStatsButton();
	assert.equal(elements.columnStatsButton.hidden, false);
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	stats.renderColumnStatsButton();
	assert.equal(elements.columnStatsButton.hidden, true);
});

test("opening the panel asks the server for the selected column and shows the answer", async () => {
	setUp();
	state.filters = [{ column: "status", operator: "equals", value: "Watch" }];
	stats.openColumnStats();
	assert.equal(elements.columnStatsPanel.hidden, false);
	assert.match(elements.columnStatsStatus.textContent, /Computing/);
	await settle();
	assert.equal(requests.length, 1);
	assert.equal(requests[0].url, "/api/v1/column-statistics");
	assert.deepEqual(requests[0].body.filters, state.filters);
	assert.equal(requests[0].body.column, "region");
	assert.equal(elements.columnStatsTitle.textContent, "Region");
	assert.match(elements.columnStatsStatus.textContent, /matching the search and filters · 120 ms/);
	assert.equal(elements.columnStatsSummary.children.length, 5);
	assert.equal(elements.columnStatsBars.children.length, 3, "a heading and two bars");
	stats.closeColumnStats();
});

test("a changed filter or column makes the numbers stale until computed again", async () => {
	setUp();
	stats.openColumnStats();
	await settle();
	state.filters = [{ column: "status", operator: "equals", value: "Watch" }];
	stats.renderColumnStatsPanel();
	assert.match(elements.columnStatsStatus.textContent, /changed/);
	assert.equal(elements.columnStatsSummary.children.length, 0, "old numbers are not shown");
	assert.equal(elements.refreshColumnStats.textContent, "Compute");
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
	stats.renderColumnStatsPanel();
	assert.equal(elements.columnStatsTitle.textContent, "Status");
	assert.match(elements.columnStatsStatus.textContent, /Not computed for this column/);
	assert.equal(requests.length, 1, "nothing is computed until asked");
	stats.closeColumnStats();
});

test("an error from the server is shown in the panel", async () => {
	setUp();
	globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: "Warehouse suspended" }) });
	stats.openColumnStats();
	await settle();
	assert.equal(elements.columnStatsStatus.textContent, "Warehouse suspended");
	stats.closeColumnStats();
});

test("switching to another source closes the panel", async () => {
	setUp();
	stats.openColumnStats();
	await settle();
	state.source = "DB.S.OTHER";
	stats.renderColumnStatsPanel();
	assert.equal(elements.columnStatsPanel.hidden, true);
});

function numberSetUp() {
	setUp();
	state.page.columns = [{ key: "net_sales", label: "Net sales", type: "currency" }];
	answer = { kind: "number", rows: 100, blank: 0, distinct: 90, distinctApproximate: false, minimum: "1", maximum: "9", sum: "1234567.43", average: "12345.6743", histogram: [{ low: 1, high: 9, count: 100 }], queryId: "q1", elapsedMs: 5 };
}

test("a number column can be checked against a typed figure, exactly", async () => {
	numberSetUp();
	stats.registerColumnStatsEvents();
	stats.openColumnStats();
	await settle();
	assert.equal(elements.controlTotal.hidden, false);
	assert.match(elements.controlResult.textContent, /Type a figure/);
	const type = (text) => { elements.controlExpected.value = text; elements.controlExpected.handlers.input(); };
	type("1,234,567.43");
	assert.equal(elements.controlResult.className, "match");
	assert.match(elements.controlResult.textContent, /Matches the sum of the table/);
	type("1234567.42");
	assert.equal(elements.controlResult.className, "differs");
	assert.match(elements.controlResult.textContent, /\+\$0\.01 from your figure/);
	type("1,300,000");
	assert.match(elements.controlResult.textContent, /The sum of the table is -\$65,432\.57 from your figure/);
	assert.equal(elements.controlResult.className, "differs");
	type("about a million");
	assert.equal(elements.controlResult.className, "invalid");
	assert.match(elements.controlResult.textContent, /as a number/);
	stats.closeColumnStats();
});

test("with filters on, the whole table can be totalled too and is compared as well", async () => {
	numberSetUp();
	state.page.columns = [{ key: "tips", label: "Tips", type: "currency" }];
	state.filters = [{ column: "region", operator: "equals", value: "West" }];
	stats.registerColumnStatsEvents();
	stats.openColumnStats();
	await settle();
	assert.equal(elements.controlTableButton.hidden, false);
	assert.match(elements.controlResult.textContent, /Type a figure/);
	answer = { ...answer, sum: "9999999.99" };
	elements.controlTableButton.handlers.click();
	await settle();
	await settle();
	assert.equal(requests.length, 2);
	assert.deepEqual(requests[1].body.filters, [], "the whole-table request has no filters");
	assert.equal(requests[1].body.search, "");
	assert.equal(elements.controlTableButton.hidden, true);
	assert.match(elements.controlTableTotal.textContent, /Whole table sum: \$9,999,999\.99/);
	elements.controlExpected.value = "9999999.99";
	elements.controlExpected.handlers.input();
	assert.match(elements.controlTableTotal.textContent, /Matches the whole-table sum/);
	assert.match(elements.controlResult.textContent, /sum of the matching rows is/);
	// A changed filter makes the whole-table figure stale again.
	state.filters = [];
	stats.closeColumnStats();
});

test("a text column has no control total", async () => {
	setUp();
	stats.openColumnStats();
	await settle();
	assert.equal(elements.controlTotal.hidden, true);
	stats.closeColumnStats();
});
