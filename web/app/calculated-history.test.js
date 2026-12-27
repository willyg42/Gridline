import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, history, edits] = await loadBrowserModules(["./state.js", "./calculated-history.js", "./cell-edits.js"]);

function setUp() {
	const calls = [];
	fakeActions({ restoreCalculatedColumns: (...args) => calls.push(args), persistWorkbook: () => {}, render: () => {}, showToast: () => {} });
	Object.assign(state, {
		calculatedColumns: [], columnLayout: { order: ["a"], hidden: [], pinned: [], widths: {} },
		formulas: {}, values: {}, formats: {}, editUndo: [], editRedo: [], formulaValueCache: new Map(),
	});
	return calls;
}

test("adding a calculated column is recorded with copies of both sides", () => {
	setUp();
	const before = history.calculatedState();
	assert.equal(history.recordCalculatedChange(before), false, "nothing changed yet");
	state.calculatedColumns.push({ id: "1", key: "calc_1", name: "Margin", expression: "[a]*2" });
	assert.equal(history.recordCalculatedChange(before), true);
	const action = state.editUndo.at(-1);
	assert.equal(action.domain, "calculated");
	assert.equal(action.previous.columns.length, 0);
	assert.equal(action.next.columns[0].name, "Margin");
	state.calculatedColumns[0].name = "Changed";
	assert.equal(action.next.columns[0].name, "Margin", "later edits must not alter the record");
});

test("removing a column keeps its cell edits so undo can bring them back", () => {
	const calls = setUp();
	state.calculatedColumns.push({ id: "1", key: "calc_1", name: "Margin", expression: "[a]*2" });
	state.values = { "3:calc_1": 5, "3:a": 1 };
	const before = history.calculatedState();
	const keysOf = (overlay, column) => Object.keys(overlay).filter((key) => key.endsWith(`:${column}`));
	const removed = history.collectOverlays(keysOf, "calc_1");
	state.calculatedColumns = [];
	history.recordCalculatedChange(before, removed);
	assert.deepEqual(removed.values, { "3:calc_1": 5 });
	edits.undoEdit();
	assert.deepEqual([calls[0][0].columns.length, calls[0][2]], [1, true], "undo restores the column and its edits");
	edits.redoEdit();
	assert.deepEqual([calls[1][0].columns.length, calls[1][2]], [0, false], "redo removes them again");
});

test("undo and redo of removing a pivot put the pivot back and take it away again", () => {
	const restored = [];
	fakeActions({ restorePivot: (snapshot) => restored.push(snapshot), persistWorkbook: () => {}, render: () => {}, showToast: () => {} });
	const previous = { pivot: { rows: ["region"], columns: [], measures: [{ column: "net_sales", function: "sum" }] }, pivotSheet: true, collapsed: [] };
	const next = { pivot: { rows: [], columns: [], measures: [] }, pivotSheet: false, collapsed: [] };
	Object.assign(state, { editUndo: [{ label: "Remove pivot", domain: "pivot", previous, next }], editRedo: [] });
	edits.undoEdit();
	assert.deepEqual(restored, [previous]);
	assert.equal(state.editRedo.length, 1);
	edits.redoEdit();
	assert.deepEqual(restored, [previous, next]);
	assert.equal(state.editUndo.length, 1);
});

test("a calculated column's own number format is part of its record", () => {
	setUp();
	state.calculatedColumns.push({ id: "1", key: "calc_1", name: "Variance", expression: "[a]-[b]", type: "currency" });
	state.formats = { "3:a": { bold: true } };
	const before = history.calculatedState();
	state.formats["\u001ecolumn\u001fcalc_1"] = { numberFormat: "custom", code: '#,##0_);(#,##0);"–"_)' };
	assert.equal(history.recordCalculatedChange(before), true, "turning on Accounting alone is a change to undo");
	const action = state.editUndo.at(-1);
	assert.deepEqual(action.previous.formats, {}, "only the calculated columns' own formats are kept");
	assert.equal(action.next.formats["\u001ecolumn\u001fcalc_1"].numberFormat, "custom");
});

test("undo and redo of returning to an earlier pivot restore the whole view", () => {
	const restored = [];
	fakeActions({ restorePivotView: (snapshot) => restored.push(snapshot), showToast: () => {} });
	const previous = { pivot: { rows: ["region"] }, definition: { search: "" } };
	const next = { pivot: { rows: ["status"] }, definition: { search: "R2029" } };
	Object.assign(state, { editUndo: [{ label: "Return to an earlier view", domain: "pivotView", previous, next }], editRedo: [] });
	edits.undoEdit();
	edits.redoEdit();
	assert.deepEqual(restored, [previous, next]);
});

test("undo and redo keep a restricted calculated column restricted", () => {
	setUp();
	const before = history.calculatedState();
	state.calculatedColumns.push({ id: "1", key: "calc_1", name: "Copy", expression: "[a]*1" });
	state.columnLayout.restricted = ["a", "calc_1"];
	history.recordCalculatedChange(before);
	assert.deepEqual(state.editUndo.at(-1).next.restricted, ["calc_1"], "only calculated columns belong to this step");
});
