import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, order, dialog, { buildPivotMatrix, sortRowNodes, calendarOrder, serializeWorkbook, createWorksheet }, { contextMenuItems }, paging] = await loadBrowserModules(["./state.js", "./sort-order.js", "./sort-order-dialog.js", "./globals.js", "./context-menu-model.js", "./paging.js"]);

const withLayout = (t, layout) => {
	const before = state.columnLayout;
	state.columnLayout = { order: [], hidden: [], pinned: [], widths: {}, ...layout };
	t.after(() => { state.columnLayout = before; });
};

test("days and months are recognised by name, in full or in three letters", () => {
	assert.equal(calendarOrder(["friday", "Monday", ""])[0], "Monday");
	assert.deepEqual(calendarOrder(["May", "Jan"]).slice(0, 2), ["Jan", "Feb"]);
	assert.equal(calendarOrder(["Monday"]), null);
	assert.equal(calendarOrder(["Low", "High"]), null);
});

test("a request carries the orders of the columns it sorts, and none of a restricted one", (t) => {
	withLayout(t, { sortOrders: { band: ["Low", "High"], day: [], secret: ["a"] }, restricted: ["secret"] });
	assert.deepEqual(order.sortOrdersEntry(state.columnLayout, ["band", "day", "secret", "other"]), { sortOrders: [{ column: "band", values: ["Low", "High"] }] });
	assert.equal(order.sortOrdersEntry(state.columnLayout, ["day", "other"]).sortOrders, undefined);
	assert.deepEqual(order.sortOrdersEntry(state.columnLayout, ["day"], { plain: true }), { sortOrders: [{ column: "day", values: [] }] });
	const params = paging.buildQueryParams("", { source: "s", pageSize: 100, sort: "band", direction: "asc", filters: [], columns: [], calculatedColumns: [], sortOrders: [{ column: "band", values: ["Low"] }] });
	assert.match(params.get("sortOrders"), /Low/);
});

test("the dialog lists the given order first, then what else the column holds", () => {
	assert.deepEqual(dialog.orderedValues(["Mid", "Gone"], ["Top", "mid", "Low"]), ["Mid", "Gone", "Low", "Top"]);
	assert.deepEqual(dialog.orderedValues(undefined, ["Wednesday", "Monday"]), ["Monday", "Wednesday"]);
	assert.deepEqual(dialog.moveValue(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
	assert.deepEqual(dialog.moveValue(["a", "b"], 0, -1), ["a", "b"]);
});

const result = () => ({
	leaf: { rows: [["High", "b"], ["Low", "b"], ["Mid", "a"], ["Other", "a"]].map(([band, side]) => ({ band, side, m0: 1 })) },
	rowTotals: { rows: ["High", "Low", "Mid", "Other"].map((band) => ({ band, m0: 1 })) },
	columnTotals: { rows: ["a", "b"].map((side) => ({ side, m0: 2 })) },
	grandTotal: { rows: [{ m0: 4 }] },
});
const pivot = { rows: ["band"], columns: ["side"], measures: [{ function: "count", column: "" }] };

test("a pivot's rows and columns follow custom orders, unlisted values last", (t) => {
	withLayout(t, { sortOrders: { band: ["Low", "Mid", "High"], side: ["b", "a"] } });
	const matrix = buildPivotMatrix(result(), pivot);
	assert.deepEqual(matrix.rows.map((node) => node.label), ["Low", "Mid", "High", "Other"]);
	assert.deepEqual(matrix.columns.map((column) => column.label), ["b", "a"]);
	assert.deepEqual(sortRowNodes(matrix.rows, "desc").map((node) => node.label), ["High", "Mid", "Low", "Other"]);
	const ranked = buildPivotMatrix(result(), { ...pivot, rowRule: { measureIndex: 0, direction: "desc", limit: 3 } });
	assert.deepEqual(ranked.rows.map((node) => node.label), ["High", "Low", "Mid", "Other"], "a Top N keeps the order of its ranking");
});

test("a column's menu offers a custom order, and names the sort after it", () => {
	const column = { key: "band", label: "Band", type: "text", sortable: true };
	const items = contextMenuItems({ kind: "header", column, sort: "", orderable: true, custom: true, visibleColumns: 3, index: 0, maximumPinned: 5 }).filter(Boolean);
	assert.ok(items.some((item) => item.id === "sort-custom" && item.label === "Custom order…"));
	assert.equal(items.find((item) => item.id === "sort-asc").label, "Sort in custom order");
});

test("an order is saved with the workbook, but not a restricted column's", () => {
	const sheet = createWorksheet({ index: 1 });
	sheet.objects = [{ id: "t", type: "connectedTable", name: "T", source: "DB.S.T", anchor: { row: 1, column: 1 }, view: {}, columnLayout: { order: ["band", "pay"], hidden: ["pay"], pinned: [], widths: {}, restricted: ["pay"], sortOrders: { band: ["Low", "High"], pay: ["Secret band"] } } }];
	const saved = serializeWorkbook({ version: 3, activeWorksheetId: sheet.id, worksheets: [sheet] });
	assert.deepEqual(saved.worksheets[0].objects[0].columnLayout.sortOrders, { band: ["Low", "High"] });
	assert.ok(!JSON.stringify(saved).includes("Secret band"));
});
