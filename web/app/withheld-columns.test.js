import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, panel, { shownRowsDefinition, savedViewDefinition }, paging] = await loadBrowserModules(["./state.js", "./columns-panel.js", "./export.js", "./paging.js"]);

const columns = [
	{ key: "region", label: "Region", type: "text" },
	{ key: "pay", label: "Target sales", type: "currency" },
	{ key: "count", label: "Target transactions", type: "number" },
];

// The page as the server returns it while `restricted` columns are restricted
// for everyone: without them.
function reread(restricted = []) {
	state.availableColumns = columns.filter((column) => !restricted.includes(column.key));
	state.page = { columns: state.availableColumns.map((column) => ({ ...column, width: 100 })), rows: [], restricted };
	panel.normalizeColumnLayout();
}

function open(t) {
	fakeActions({ createQuerySnapshot: () => ({ source: "S", columns: paging.projectedColumnKeys({ ...state, supportsWarehouseFormulas: true }), searchColumns: [], filters: [] }), persistWorkbook: () => {} });
	const before = { source: state.source, layout: state.columnLayout, available: state.availableColumns, page: state.page, calculated: state.calculatedColumns, ready: state.layoutReady };
	t.after(() => Object.assign(state, { source: before.source, columnLayout: before.layout, availableColumns: before.available, page: before.page, calculatedColumns: before.calculated, layoutReady: before.ready }));
	Object.assign(state, { source: "S", calculatedColumns: [], layoutReady: true, columnLayout: { order: ["region", "pay", "count"], hidden: [], pinned: [], widths: {} } });
	reread();
}
const hide = (key) => { state.columnLayout.hidden = [...state.columnLayout.hidden, key]; };
const sent = () => shownRowsDefinition("csv").columns;

// hr (round 41): after a restriction was lifted, a hidden column was still sent.
for (const [name, steps] of Object.entries({
	"restrict, lift, hide": [() => reread(["pay"]), () => reread(), () => hide("pay")],
	"hide, restrict, lift": [() => hide("pay"), () => reread(["pay"]), () => reread()],
	"restrict, hide another, lift": [() => reread(["pay"]), () => hide("count"), () => reread(), () => hide("pay")],
})) {
	test(`a hidden column is never sent: ${name}`, (t) => {
		open(t);
		for (const step of steps) step();
		assert.equal(sent().includes("pay"), false, JSON.stringify(state.columnLayout));
		assert.equal(state.columnLayout.withheld, undefined, "nothing of a lifted restriction is kept");
		assert.equal(savedViewDefinition({ filters: [], searchColumns: [], hidden: [...state.columnLayout.hidden] }, "csv").columns.includes("pay"), false, "nor in a saved view's file");
		assert.equal(paging.projectedColumnKeys({ ...state, supportsWarehouseFormulas: true }).includes("pay"), false, "nor asked for in the grid");
		// What is sent is what the sheet lists.
		reread();
		panel.applyColumnLayoutToPage();
		assert.deepEqual(sent(), state.page.columns.map((column) => column.key));
	});
}

test("while restricted, a column is not named in what a file is written with", (t) => {
	open(t);
	reread(["pay"]);
	assert.deepEqual(sent(), ["region", "count"]);
});

test("a saved workbook with entries left over from a lifted restriction is cleaned", (t) => {
	open(t);
	const saved = { version: 2, worksheets: [{ objects: [{ id: "t", type: "connectedTable", source: "S", columnLayout: { order: ["region", "pay", "count"], hidden: ["pay"], pinned: [], widths: {}, withheld: [{ key: "pay", after: "region" }] } }] }] };
	let id = 0;
	const table = globalThis.GridlineWorkbook.normalizeWorkbook(saved, () => `id${id += 1}`).worksheets[0].objects[0];
	assert.equal(table.columnLayout.withheld, undefined);
	// Even unread by the model, the stale entry adds nothing to a file.
	assert.deepEqual(paging.shownColumnKeys({ layoutReady: true, columnLayout: saved.worksheets[0].objects[0].columnLayout }), ["region", "count"]);
});

test("a saved view that shows no column is not sent as every column", (t) => {
	open(t);
	const hidden = state.columnLayout.order.slice();
	assert.equal(savedViewDefinition({ filters: [], searchColumns: [], hidden }, "csv"), null);
});
