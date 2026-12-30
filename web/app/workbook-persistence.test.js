import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";
import { registerActions } from "./actions.js";

const [{ state, workbookStorageKey }, { elements }, persistence] = await loadBrowserModules(["./state.js", "./elements.js", "./workbook-persistence.js"]);

const toasts = [];
let stored;
let calls;
function setUp({ storage } = {}) {
	calls = fakeActions({});
	registerActions(Object.fromEntries(["invalidateAsyncRequests", "loadPage", "showSourceSetup"].map((name) => [name, (...args) => calls.push([name, ...args])])));
	toasts.length = 0;
	stored = [];
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); } };
	globalThis.localStorage = { getItem: () => null, setItem: storage || ((key, value) => stored.push([key, value])), removeItem() {} };
	Object.assign(state, {
		source: "DB.S.T", sort: "a", direction: "desc", search: "acme", filters: [{ column: "a", operator: "equals", value: "1" }], pageSize: 100,
		columnLayout: { order: ["a"], hidden: [], pinned: [], widths: {} }, calculatedColumns: [], formulas: {}, values: {}, formats: {},
		worksheetName: "Sheet 1", pivot: null, activeWorksheetId: "w1",
		worksheets: [{ id: "w1", name: "Sheet 1", objects: [{ type: "connectedTable", id: "t1", name: "Orders", source: "OLD" }], activeObjectId: "t1" }],
	});
}
const named = (name) => calls.filter((call) => call[0] === name);

test("persisting the workbook saves the live worksheet into browser storage", async () => {
	setUp();
	await persistence.persistWorkbook();
	assert.equal(stored.length, 1);
	assert.equal(stored[0][0], workbookStorageKey);
	const saved = JSON.parse(stored[0][1]);
	assert.equal(saved.activeWorksheetId, "w1");
	assert.equal(saved.worksheets.length, 1);
	assert.equal(state.worksheets[0].objects[0].source, "DB.S.T", "the table is updated before it is written");
	assert.equal(JSON.stringify(saved).includes("acme"), true, "view settings travel with the workbook");
	assert.deepEqual(toasts, []);
});

test("a full browser store warns once and does not throw", async () => {
	setUp({ storage: () => { throw new Error("quota"); } });
	const warn = console.warn;
	const warnings = [];
	console.warn = (...args) => warnings.push(args);
	try {
		await persistence.persistWorkbook();
	} finally {
		console.warn = warn;
	}
	assert.equal(warnings.length, 1);
	assert.deepEqual(toasts, ["This workbook could not be stored in the browser. Recent layout or formula changes may not persist."]);
});

test("drilling into a summary row opens a filtered detail worksheet and switches to it", () => {
	setUp();
	state.filters = [{ column: "region", operator: "equals", value: "West" }];
	persistence.drillThroughPath([{ dimension: "status", value: "Open" }, { dimension: "owner", value: "" }]);
	assert.equal(state.worksheets.length, 2);
	const detail = state.worksheets[1];
	assert.equal(detail.objects[0].name, "Orders detail");
	assert.equal(detail.objects[0].source, "DB.S.T");
	assert.equal(detail.objects[0].view.sort, "a");
	assert.equal(detail.objects[0].view.direction, "desc");
	assert.equal(detail.objects[0].view.search, "acme");
	assert.equal(detail.objects[0].view.pageSize, 100);
	assert.deepEqual(detail.objects[0].view.filters, [
		{ column: "region", operator: "equals", value: "West" },
		{ column: "status", operator: "equals", value: "Open" },
		{ column: "owner", operator: "is_blank", value: "" },
	]);
	assert.equal(state.activeWorksheetId, detail.id);
	assert.equal(named("loadPage").length, 1, "the new worksheet loads its own rows");
	assert.equal(named("invalidateAsyncRequests").length, 1, "work for the old worksheet is cancelled");
	assert.deepEqual(toasts, []);
	assert.equal(state.worksheets[0].objects[0].view.filters.length, 1, "the original sheet keeps its own filters");
});

test("the detail worksheet gets a unique name and the next number", () => {
	setUp();
	persistence.drillThroughPath([{ dimension: "status", value: "Open" }]);
	persistence.drillThroughPath([{ dimension: "status", value: "Open" }]);
	const names = state.worksheets.map((sheet) => sheet.name);
	assert.equal(new Set(names).size, 3);
});

test("a truncated summary says the complete detail rows are opened", () => {
	setUp();
	persistence.drillThroughPath([{ dimension: "status", value: "Open" }], { truncated: true });
	assert.deepEqual(toasts, ["The summary is truncated; opening the selected cell’s complete detail rows"]);
	setUp();
	persistence.drillThroughPath([{ dimension: "status", value: "Open" }], { truncated: false });
	assert.deepEqual(toasts, []);
});

test("drilling with no connected table still names the detail worksheet", () => {
	setUp();
	state.worksheets = [{ id: "w1", name: "Sheet 1", objects: [], activeObjectId: "" }];
	persistence.drillThroughPath([]);
	assert.equal(state.worksheets[1].objects[0].name, "Connected table detail");
	assert.deepEqual(state.worksheets[1].objects[0].view.filters, state.filters);
});

test("the saved workbook carries the current format version", async () => {
	setUp();
	await persistence.persistWorkbook();
	assert.equal(JSON.parse(stored[0][1]).version, 3);
});

test("the detail worksheet gets its own copies of the layout, columns and filters", () => {
	setUp();
	state.calculatedColumns = [{ id: "c1", name: "Total", expression: "=A+B" }];
	const original = state.filters[0];
	persistence.drillThroughPath([{ dimension: "status", value: "Open" }]);
	const detail = state.worksheets[1].objects[0];
	assert.equal(detail.calculatedColumns.length, 1);
	assert.deepEqual(detail.columnLayout.order, ["a"]);
	assert.notEqual(detail.view.filters[0], original, "filters are copied, not shared");
	assert.deepEqual(detail.view.filters[0], original);
});

test("a pivot worksheet's table is named once for its pivot", () => {
	assert.equal(persistence.pivotTableName("RESTAURANT_PERFORMANCE"), "RESTAURANT_PERFORMANCE pivot");
	assert.equal(persistence.pivotTableName("RESTAURANT_PERFORMANCE pivot"), "RESTAURANT_PERFORMANCE pivot", "made from a pivot worksheet, not \"pivot pivot\"");
	assert.equal(persistence.pivotTableName(""), "Connected table pivot");
});
