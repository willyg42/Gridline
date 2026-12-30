import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const { state } = await import("./state.js");
const [{ hiddenReadKeys }, { sheetQuery, letteredKeys }] = await loadBrowserModules(["./hidden-reads.js", "./sheet-totals.js"]);

const table = (extra = {}) => ({ id: "t", type: "connectedTable", source: "DB.S.T", columnLayout: { order: ["region", "net", "labor"], hidden: ["net"] }, view: {}, ...extra });
const report = (formulas) => ({ id: "r", name: "Report", activeObjectId: "b", objects: [{ id: "b", type: "connectedTable", source: "blank", formulas }] });

function workbook(t, data, formulas) {
	const before = { worksheets: state.worksheets, activeWorksheetId: state.activeWorksheetId };
	t.after(() => Object.assign(state, before));
	Object.assign(state, { activeWorksheetId: "r-none", worksheets: [{ id: "d", name: "Worksheet 1", activeObjectId: "t", objects: [data] }, report(formulas)] });
}

test("a hidden column a formula reads takes a letter after those shown, and is asked for", (t) => {
	const data = table();
	workbook(t, data, { x: { expression: "=SUM('Worksheet 1'!C:C)", sheetColumns: { "worksheet 1": { C: "net" } } } });
	assert.deepEqual(hiddenReadKeys(data, ["region", "labor"]), ["net"]);
	assert.deepEqual(letteredKeys(data), ["region", "labor", "net"]);
	assert.deepEqual(sheetQuery(data, state.worksheets).columns, ["region", "labor", "net"]);
	assert.deepEqual(sheetQuery({ ...data, view: { unique: true } }, state.worksheets).columns, ["region", "labor"], "unique rows are of the columns shown");
});

test("a hidden column nothing reads, or a restricted one, is not asked for", (t) => {
	const data = table();
	workbook(t, data, {});
	assert.deepEqual(letteredKeys(data), ["region", "labor"]);
	const restricted = table({ columnLayout: { order: ["region", "net", "labor"], hidden: ["net"], restricted: ["net"] } });
	workbook(t, restricted, { x: { expression: "=1", sheetColumns: { "worksheet 1": { C: "net" } } } });
	assert.deepEqual(letteredKeys(restricted), ["region", "labor"]);
});

test("every row of a sheet kept unique is not sorted by the count of its rows", (t) => {
	const data = table({ view: { unique: true, sort: "GRIDLINE_ROWS", thenBy: [{ column: "GRIDLINE_ROWS" }, { column: "region" }] } });
	workbook(t, data, {});
	const query = sheetQuery(data, state.worksheets, true);
	assert.equal(query.sort, "");
	assert.deepEqual(query.thenBy, [{ column: "region" }]);
	assert.equal(sheetQuery(data, state.worksheets).sort, "GRIDLINE_ROWS");
});

test("the count of unique rows is lettered after the hidden columns read", (t) => {
	const data = table();
	workbook(t, data, { x: { expression: "=1", sheetColumns: { "worksheet 1": { C: "net" } } } });
	data.runtime = { page: { columns: [{ key: "region" }, { key: "GRIDLINE_ROWS" }] } };
	assert.deepEqual(letteredKeys(data), ["region", "net", "GRIDLINE_ROWS"]);
});

test("unique rows a formula kept are taken over the columns shown then", (t) => {
	const data = table();
	workbook(t, data, {});
	const kept = { search: "", searchColumns: [], filters: [], unique: true, uniqueColumns: ["region"] };
	assert.deepEqual(sheetQuery(data, state.worksheets, kept).columns, ["region"], "though the sheet now shows two");
	assert.equal(sheetQuery(data, state.worksheets, kept).unique, true);
});
