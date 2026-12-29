import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";
import { registerActions } from "./actions.js";

// A DOM node that remembers its listeners and children, so a drag and drop can
// be replayed against the real panel code.
class FakeNode {
	constructor() {
		this.listeners = {};
		this.children = [];
		this.dataset = {};
		this.style = {};
		this.value = "";
		this.hidden = false;
		this.disabled = false;
		this.textContent = "";
		this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
	}
	addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
	append(...nodes) { this.children.push(...nodes); }
	replaceChildren(...nodes) { this.children = nodes; }
	setAttribute() {}
	querySelector() { return null; }
	querySelectorAll() { return []; }
	// fire runs the listeners the way the browser does: on the node, then its parent.
	fire(type, parent = null) {
		let stopped = false;
		const event = { preventDefault() {}, stopPropagation() { stopped = true; } };
		for (const handler of this.listeners[type] || []) handler(event);
		if (!stopped && parent) for (const handler of parent.listeners[type] || []) handler(event);
	}
}

const [{ elements }, { state }, panel] = await loadBrowserModules(["./elements.js", "./state.js", "./pivot-panel.js"]);

const columns = ["Region", "Status", "Segment", "Year"].map((key) => ({ key, label: key }));

function setUp(draft) {
	fakeActions();
	globalThis.document.createElement = () => new FakeNode();
	globalThis.Option = FakeNode;
	for (const key of Object.keys(elements)) elements[key] = new FakeNode();
	elements.pivotRows.dataset.axis = "rows";
	elements.pivotColumns.dataset.axis = "columns";
	state.availableColumns = columns;
	state.pivotDraft = draft;
	state.pivotDraggedField = "";
	panel.registerPivotEvents();
	elements.pivotFieldSearch.fire("input");
}

const rowItems = () => elements.pivotRows.children;

test("the panel draws one draggable item per axis field", () => {
	setUp({ rows: ["Region", "Status"], columns: ["Year"], measures: [] });
	assert.equal(rowItems().length, 2);
	assert.equal(elements.pivotColumns.children.length, 1);
	assert.ok(rowItems().every((item) => item.draggable));
});

test("dropping a row field on another row field puts it at that position", () => {
	setUp({ rows: ["Region", "Status", "Segment"], columns: ["Year"], measures: [] });
	rowItems()[2].fire("dragstart");
	assert.equal(state.pivotDraggedField, "Segment");
	rowItems()[0].fire("drop", elements.pivotRows);
	assert.deepEqual(state.pivotDraft.rows, ["Segment", "Region", "Status"], "the axis zone's drop must not move it to the end");
});

test("dragging the first field onto the last moves it to the end", () => {
	setUp({ rows: ["Region", "Status", "Segment"], columns: ["Year"], measures: [] });
	rowItems()[0].fire("dragstart");
	rowItems()[2].fire("drop", elements.pivotRows);
	assert.deepEqual(state.pivotDraft.rows, ["Status", "Segment", "Region"]);
});

test("dropping on the empty part of an axis appends the field", () => {
	setUp({ rows: ["Region", "Status"], columns: ["Year"], measures: [] });
	state.pivotDraggedField = "Segment";
	elements.pivotRows.fire("drop");
	assert.deepEqual(state.pivotDraft.rows, ["Region", "Status", "Segment"]);
});

test("a field dropped on the other axis moves there", () => {
	setUp({ rows: ["Region", "Status"], columns: ["Year"], measures: [] });
	rowItems()[1].fire("dragstart");
	elements.pivotColumns.children[0].fire("drop", elements.pivotColumns);
	assert.deepEqual(state.pivotDraft.rows, ["Region"]);
	assert.deepEqual(state.pivotDraft.columns, ["Status", "Year"]);
});

test("a date by month of year dragged from the list to Columns adds its years beside it; dragged from Rows it moves", () => {
	const day = { key: "Day", label: "Day", type: "date" };
	const start = () => {
		setUp({ rows: ["Day@monthofyear"], columns: [], measures: [] });
		state.availableColumns = [...columns, day];
		elements.pivotFieldSearch.fire("input");
	};
	start();
	elements.pivotFields.children.find((field) => field.dataset.fieldKey === "Day").fire("dragstart");
	elements.pivotColumns.fire("drop");
	assert.deepEqual([state.pivotDraft.rows, state.pivotDraft.columns], [["Day@monthofyear"], ["Day@year"]]);
	start();
	rowItems()[0].fire("dragstart");
	elements.pivotColumns.fire("drop");
	assert.deepEqual([state.pivotDraft.rows, state.pivotDraft.columns], [[], ["Day@monthofyear"]]);
});

test("a drop that would break the field limit is refused with a message", () => {
	setUp({ rows: ["Region", "Status", "Segment", "Store"], columns: ["Year", "Month"], measures: [] });
	state.pivotDraggedField = "Extra";
	elements.pivotRows.fire("drop");
	assert.deepEqual(state.pivotDraft.rows, ["Region", "Status", "Segment", "Store"]);
	assert.match(elements.pivotHint.textContent, /at most four row fields/);
});

test("a field dropped on Values becomes a sum or a count, and moves out of its axis", () => {
	setUp({ rows: ["Region", "Status"], columns: [], measures: [] });
	state.availableColumns = [...columns, { key: "Sales", label: "Sales", type: "currency" }, { key: "Margin", label: "Margin", type: "number", calculated: true }];
	state.pivotDraggedField = "Sales";
	elements.pivotValuesZone.fire("drop");
	const picked = () => state.pivotDraft.measures.map((measure) => `${measure.function}:${measure.column}`);
	assert.deepEqual(picked(), ["sum:Sales"], "a number field is summed");
	rowItems()[1].fire("dragstart");
	elements.pivotValuesZone.fire("drop");
	assert.deepEqual(picked(), ["sum:Sales", "count:Status"], "anything else is counted");
	assert.deepEqual(state.pivotDraft.rows, ["Region"], "a row field dropped on Values leaves the rows");
	state.pivotDraggedField = "Sales";
	elements.pivotValuesZone.fire("drop");
	assert.deepEqual(picked(), ["sum:Sales", "count:Status", "sum:Sales"], "the same field can be a value twice, as a sum and as its % change");
	state.pivotDraft.measures.pop();
	state.pivotDraggedField = "Margin";
	elements.pivotValuesZone.fire("drop");
	assert.match(elements.pivotHint.textContent, /worked out in the browser/, "without warehouse formulas a calculated column cannot be summarized");
	state.page = { ...(state.page || {}), supportsWarehouseFormulas: true };
	elements.pivotValuesZone.fire("drop");
	assert.deepEqual(picked(), ["sum:Sales", "count:Status", "sum:Margin"], "with them, a calculated number column is summed like any other");
	state.page = { ...state.page, supportsWarehouseFormulas: false };
});

test("the remove button takes a field off its axis", () => {
	setUp({ rows: ["Region", "Status"], columns: ["Year"], measures: [] });
	const remove = rowItems()[0].children.find((child) => child.textContent === "×");
	remove.fire("click");
	assert.deepEqual(state.pivotDraft.rows, ["Status"]);
	assert.equal(rowItems().length, 1, "the panel is redrawn");
});

test("choosing Is one of tells the person to separate the values with commas", () => {
	setUp({ rows: ["Region"], columns: [], measures: [], filters: [] });
	elements.pivotFilterColumn.value = "Region";
	elements.pivotFilterOperator.value = "in_list";
	elements.pivotFilterOperator.fire("change");
	assert.equal(elements.pivotFilterValue.placeholder, "Value, value, …", "a list needs a visible example of its format");
	elements.pivotFilterOperator.value = "equals";
	elements.pivotFilterOperator.fire("change");
	assert.equal(elements.pivotFilterValue.placeholder, "Value");
});

test("a value shown twice asks the warehouse for its summary once", () => {
	const measures = [
		{ function: "sum", column: "Sales" },
		{ function: "sum", column: "Sales", showAs: "difference_percent_previous_column", name: "MoM %" },
		{ function: "count", column: "" },
		{ function: "sum", column: "Sales", when: { column: "Region", operator: "equals", value: "West" } },
	];
	const sent = panel.distinctAggregates(measures);
	assert.deepEqual(sent.map((measure) => measure.name || `${measure.function}:${measure.column}${measure.when ? ":West" : ""}`), ["sum:Sales", "count:", "sum:Sales:West"]);
	assert.deepEqual(panel.distinctAggregates([]), []);
});

// first-time (round 27): a filter filled in but not added was dropped by Update.
test("Update takes the filter typed in the form, or says what it is missing", () => {
	const typed = (operator, value = "") => {
		setUp({ rows: ["Region"], columns: [], measures: [{ function: "count", column: "" }], filters: [] });
		// The build itself, which reads the warehouse, is not part of this.
		registerActions({ setLoading() {} });
		globalThis.fetch = () => new Promise(() => {});
		state.availableColumns = [...columns, { key: "Day", label: "Day", type: "date" }];
		elements.pivotFilterColumn.value = "Day";
		elements.pivotFilterOperator.value = operator;
		elements.pivotFilterValue.value = value;
		elements.applyPivot.fire("click");
		return (state.pivotDraft?.filters || state.pivot?.filters || []).map((filter) => filter.operator);
	};
	assert.deepEqual(typed("equals"), [], "a form left alone adds nothing");
	assert.equal(elements.pivotFilterNote.textContent, "");
	assert.deepEqual(typed("last_n_months"), []);
	assert.equal(elements.pivotFilterNote.textContent, "Type how many months, from 1 to 120.");
	assert.deepEqual(typed("last_month"), ["last_month"]);
	assert.deepEqual(typed("last_n_months", "2"), ["last_n_months"]);
});

// scale (round 27): Return to this on a pivot left nothing to undo.
test("returning to an earlier pivot is one undo step that keeps the pivot and the rows' search", (t) => {
	setUp(null);
	const reloads = [];
	fakeActions({ resetPaging: (message, options) => reloads.push([message, options]), persistWorkbook: () => {}, render: () => {}, showToast: () => {} });
	const keys = ["pivot", "pivotResult", "search", "searchColumns", "filters", "editUndo", "editRedo", "worksheets", "queryBaseline", "thenBy", "availableColumns"];
	const before = Object.fromEntries(keys.map((key) => [key, state[key]]));
	t.after(() => Object.assign(state, before));
	const now = { rows: ["Region", "Status"], columns: [], measures: [{ column: "Year", function: "count" }] };
	const earlier = { rows: ["Region"], columns: [], measures: [{ column: "Year", function: "count" }] };
	Object.assign(state, { pivot: now, pivotResult: {}, search: "R2029", searchColumns: [], filters: [], thenBy: [], editUndo: [], editRedo: [], worksheets: [] });
	panel.returnToPivotView(earlier, { search: "", filters: [] });
	assert.deepEqual([state.pivot.rows, state.search, state.editUndo.length], [["Region"], "", 1]);
	assert.equal(reloads[0][1].recordHistory, false, "the search it changes is not a second step");
	panel.restorePivotView(state.editUndo[0].previous, "Undoing");
	assert.deepEqual([state.pivot, state.search], [now, "R2029"]);
});

// firstrun (round 33): the data sheet's filters are taken only when asked for.
test("a pivot built over its data sheet's filters is one undo step, and stays in view meanwhile", async (t) => {
	setUp(null);
	const reloads = [];
	fakeActions({ resetPaging: (message, options) => reloads.push([message, options]), persistWorkbook: () => {}, render: () => {}, showToast: () => {} });
	const keys = ["pivot", "pivotResult", "search", "searchColumns", "filters", "editUndo", "editRedo", "worksheets", "queryBaseline", "thenBy", "exactCount"];
	const before = Object.fromEntries(keys.map((key) => [key, state[key]]));
	t.after(() => Object.assign(state, before));
	const result = {};
	Object.assign(state, { pivot: { rows: ["Region"], columns: [], measures: [{ column: "Year", function: "count" }] }, pivotResult: result, search: "", searchColumns: [], filters: [], thenBy: [], editUndo: [], editRedo: [], worksheets: [], exactCount: 5000 });
	const west = [{ column: "Region", operator: "equals", value: "West" }];
	await panel.buildOverFilters(west, "Filter", "Building…");
	assert.deepEqual([state.filters, state.editUndo.length, state.editUndo[0].label, reloads[0][1].recordHistory], [west, 1, "Filter", false]);
	assert.equal(state.pivotResult, result);
	panel.restorePivotView(state.editUndo[0].previous, "Undoing");
	assert.deepEqual(state.filters, []);
});

// scale (round 29): with changes waiting, the banner's Update built the old pivot again.
test("the banner's Update applies what waits in the panel, open or closed", (t) => {
	const keys = ["pivot", "pivotResult", "pivotDraft", "pivotPendingDraft", "pivotStale", "activeWorksheetId"];
	const before = Object.fromEntries(keys.map((key) => [key, state[key]]));
	t.after(() => Object.assign(state, before));
	const count = { function: "count", column: "" };
	const applied = { rows: ["Region"], columns: [], measures: [count] };
	const update = (draft, panelHidden) => {
		setUp({ ...structuredClone(applied), ...draft });
		registerActions({ setLoading() {} });
		globalThis.fetch = () => new Promise(() => {});
		Object.assign(state, { pivot: structuredClone(applied), activeWorksheetId: "w", pivotStale: true, pivotPendingDraft: null });
		elements.pivotFilterOperator.value = "equals";
		elements.pivotPanel.hidden = panelHidden;
		if (panelHidden) Object.assign(state, { pivotPendingDraft: { sheetId: "w", draft: state.pivotDraft, pivot: JSON.stringify(state.pivot) }, pivotDraft: null });
		elements.pivotStaleButton.fire("click");
		return state.pivot.rows;
	};
	assert.deepEqual(update({ rows: ["Region", "Status"] }, false), ["Region", "Status"]);
	assert.deepEqual(update({ rows: ["Status"] }, true), ["Status"], "kept when the panel was closed");
	assert.equal(state.pivotPendingDraft, null, "and no longer waiting");
	assert.deepEqual(update({}, false), ["Region"], "nothing waits: the same pivot is read again");
});

// firstrun (round 30): the panel and then a dialog gave the same warning.
test("a large table's warning is left to the question Update asks, until it is agreed to", (t) => {
	const kept = { page: state.page, source: state.source, exactCount: state.exactCount, scanApproved: state.scanApproved, measures: state.availableColumns };
	t.after(() => Object.assign(state, { page: kept.page, source: kept.source, exactCount: kept.exactCount, scanApproved: kept.scanApproved, availableColumns: kept.measures }));
	const hint = (approved) => {
		setUp({ rows: ["Region"], columns: [], measures: [{ column: "Sales", function: "sum" }] });
		elements.scanDialog.showModal = () => {};
		Object.assign(state, { source: "DB.S.BIG", exactCount: 1_200_000_000, scanApproved: new Set(approved ? ["DB.S.BIG\u001f*"] : []) });
		elements.pivotFieldSearch.fire("input");
		return elements.pivotHint.textContent;
	};
	assert.equal(hint(false), "Large source: changes wait until you choose Update.");
	assert.match(hint(true), /which reads about 1\.2 billion rows/);
});

// firstrun (round 30): ticking a date over a year of data listed every day.
test("a date ticked over a long span goes in by month, with its exact dates one step away", (t) => {
	// A tick starts the short wait before a live update, which is not for this test.
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const before = { page: state.page, filters: state.filters, source: state.source };
	t.after(() => Object.assign(state, before));
	const day = { key: "Day", label: "Day", type: "date" };
	const start = (rows, draft = { rows: [], columns: [], measures: [] }) => {
		setUp(draft);
		const calls = fakeActions();
		globalThis.document.createElement = () => new FakeNode();
		Object.assign(state, { availableColumns: [...columns, day], filters: [], page: { rows, columns: [] } });
		elements.pivotFieldSearch.fire("input");
		const field = elements.pivotFields.children.find((each) => each.dataset.fieldKey === "Day");
		return { calls, tick: field.children[0], bucket: field.children[2] };
	};
	const long = [{ Day: "2025-10-28" }, { Day: "2026-10-27" }];
	const saved = start(long, { rows: ["Day"], columns: [], measures: [] });
	assert.equal(saved.bucket.value, "", "a pivot by exact date stays so");
	assert.deepEqual(state.pivotDraft.rows, ["Day"]);
	const { calls, tick, bucket } = start(long);
	assert.equal(bucket.value, "month", "the list shows the grouping before it is ticked");
	tick.checked = true;
	tick.fire("change");
	assert.deepEqual(state.pivotDraft.rows, ["Day@month"]);
	const toast = calls.find(([name]) => name === "showToast");
	assert.match(toast[1], /Day is grouped by month/);
	assert.equal(toast[2].label, "Use exact dates");
	toast[2].run();
	assert.deepEqual(state.pivotDraft.rows, ["Day"]);
	assert.equal(elements.pivotFields.children.find((each) => each.dataset.fieldKey === "Day").children[2].value, "", "and the list remembers it");
	// What was to be read out is, so the next test's words are not held back.
	t.mock.timers.tick(100);
});

// a11y (round 30): the chip appeared and nothing was said.
test("adding a pivot filter is said, and so is one already there", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	setUp({ rows: ["Region"], columns: [], measures: [{ function: "count", column: "" }], filters: [] });
	const add = () => {
		elements.pivotFilterColumn.value = "Region";
		elements.pivotFilterOperator.value = "equals";
		elements.pivotFilterValue.value = "Central";
		elements.gridAnnouncer.textContent = "";
		elements.addPivotFilter.fire("click");
		t.mock.timers.tick(100);
		return elements.gridAnnouncer.textContent;
	};
	assert.equal(add(), "Filter Region Equals Central added");
	assert.equal(state.pivotDraft.filters.length, 1);
	assert.equal(add(), "Filter Region Equals Central is already there");
	assert.equal(state.pivotDraft.filters.length, 1);
});

// reloaded is a pivot worksheet as a page reload opens it: its pivot was built
// over `built`, its view keeps `now`. It loads as a page does, and gives what
// was asked of the server.
async function reloaded(t, { id, built, now, rows, held = true }) {
	const keys = ["pivot", "pivotResult", "pivotStale", "pivotStatus", "pivotHeld", "search", "searchColumns", "filters", "source", "exactCount", "worksheets", "activeWorksheetId", "availableColumns", "queryBaseline", "page"];
	const before = Object.fromEntries(keys.map((key) => [key, state[key]]));
	const fetched = globalThis.fetch;
	t.after(() => { Object.assign(state, before); globalThis.fetch = fetched; });
	setUp(null);
	const asked = [];
	globalThis.fetch = async (url, init) => {
		const request = JSON.parse(init.body);
		asked.push(request);
		const part = { rows: [], columns: [], cached: true };
		return { ok: true, status: 200, headers: { get: () => null }, json: async () => (request.heldOnly && !held ? { notHeld: true } : { leaf: part, rowTotals: part, columnTotals: part, grandTotal: part, levelTotals: [] }) };
	};
	registerActions({ setLoading() {}, render() {}, persistWorkbook() {} });
	const table = { id: `${id}-t`, type: "connectedTable", source: "DB.S.T", view: {}, pivotBuiltOver: built };
	const pivot = { rows: ["Region"], columns: [], measures: [{ function: "count", column: "" }] };
	Object.assign(state, { pivot, pivotResult: null, pivotStale: false, pivotStatus: "", pivotHeld: null, search: "", searchColumns: [], filters: [], ...now, source: "DB.S.T", exactCount: rows, page: null, worksheets: [{ id, name: "Pivot", objects: [table], activeObjectId: table.id }], activeWorksheetId: id, availableColumns: columns, queryBaseline: null });
	await panel.loadPivot({ automatic: true });
	return { asked, table };
}
const west = [{ column: "Region", operator: "equals", value: "West" }];
const everything = { search: "", searchColumns: [], filters: [] };

// firstrun (round 32): a reload rebuilt a finished pivot over rows narrowed since.
test("a reload brings a pivot back over the rows it was built on, out of date until Update", async (t) => {
	const { asked, table } = await reloaded(t, { id: "small", built: everything, now: { filters: west }, rows: 5000 });
	assert.deepEqual(asked.map((request) => [request.filters, request.heldOnly]), [[[], undefined]]);
	assert.deepEqual([state.pivotStale, state.pivotStatus, state.pivotResult.builtOver.filters], [true, "outdated", []]);
	await panel.loadPivot({ automatic: true });
	assert.equal(asked.length, 1, "a page read again does not build it either, though updates are automatic");
	assert.equal(state.pivotStale, true);
	await panel.loadPivot();
	assert.deepEqual([asked.length, asked[1].filters, state.pivotStale, state.pivotStatus], [2, west, false, ""], "Update does");
	assert.deepEqual(table.pivotBuiltOver.filters, west);
});

// scale (round 32): the reload ran the query that was waiting for Update.
test("on a very large table that pivot comes back only from what is held", async (t) => {
	const { asked } = await reloaded(t, { id: "large", built: everything, now: { search: "R1" }, rows: 1_200_000_000 });
	assert.deepEqual(asked.map((request) => [request.search, request.heldOnly]), [["", true]]);
	assert.deepEqual([state.pivotStale, state.pivotStatus], [true, "outdated"]);
});

test("with nothing held, it says so and waits for Update", async (t) => {
	const { asked, table } = await reloaded(t, { id: "gone", built: everything, now: { search: "R1" }, rows: 1_200_000_000, held: false });
	assert.deepEqual([asked.length, state.pivotResult, state.pivotStatus], [1, null, "unheld"]);
	assert.deepEqual(table.pivotBuiltOver, everything, "and the next reload waits too");
	await panel.loadPivot();
	assert.deepEqual([asked[1].search, asked[1].heldOnly, state.pivotStatus], ["R1", undefined, ""]);
});

test("a pivot that was up to date, or saved before this was kept, is read as before", async (t) => {
	const { asked } = await reloaded(t, { id: "same", built: { ...everything, filters: west }, now: { filters: west }, rows: 5000 });
	assert.deepEqual([asked.length, asked[0].filters, state.pivotStale], [1, west, false]);
	const old = await reloaded(t, { id: "old", built: null, now: { filters: west }, rows: 5000 });
	assert.deepEqual([old.asked[0].filters, state.pivotStale, old.table.pivotBuiltOver.filters], [west, false, west]);
});
