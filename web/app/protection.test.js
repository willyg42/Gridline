import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, edits, protection, formatting, fill] = await loadBrowserModules(["./state.js", "./cell-edits.js", "./protection.js", "./format-toolbar.js", "./fill.js"]);
const sep = "\u001f";

function setUp(sheetProtection) {
	fakeActions();
	state.worksheets = [{ id: "w1", name: "Sales", objects: [], ...(sheetProtection ? { protection: sheetProtection } : {}) }];
	state.activeWorksheetId = "w1";
	state.worksheetName = "Sales";
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.notes = {};
	state.editUndo = [];
	state.editRedo = [];
}

const change = { key: `a${sep}net`, previous: null, next: { kind: "value", value: 5 } };

test("an unprotected worksheet takes edits", () => {
	setUp(null);
	assert.equal(protection.editRefusal("content"), "");
	assert.equal(edits.commitEditAction("Edit cell", [change]), true);
	assert.equal(state.values[`a${sep}net`], 5);
});

test("a protected worksheet refuses an edit and leaves the cell and history alone", () => {
	setUp({ formats: false, calculated: false });
	assert.match(protection.editRefusal("content"), /^Sales is protected/);
	assert.equal(edits.commitEditAction("Edit cell", [change]), false);
	assert.equal(state.values[`a${sep}net`], undefined);
	assert.equal(state.editUndo.length, 0);
});

test("undo waits while the worksheet is protected, and the action stays to undo later", () => {
	setUp(null);
	edits.commitEditAction("Edit cell", [change]);
	state.worksheets[0].protection = { formats: false, calculated: false };
	edits.undoEdit();
	assert.equal(state.values[`a${sep}net`], 5, "the edit is not taken back");
	assert.equal(state.editUndo.length, 1, "it can still be undone after unprotecting");
	delete state.worksheets[0].protection;
	edits.undoEdit();
	assert.equal(state.values[`a${sep}net`], undefined);
});

test("formatting left open on a protected worksheet can still be changed", () => {
	setUp({ formats: true, calculated: false });
	const format = { key: `a${sep}net`, previous: null, next: { bold: true } };
	assert.equal(edits.commitEditAction("Bold", [format], "format"), true);
	assert.equal(edits.commitEditAction("Edit cell", [change]), false, "but not the cells");
});

test("Ctrl+Enter, fill and formatting stop before doing anything on a protected worksheet", () => {
	setUp({ formats: false, calculated: false });
	state.page = { columns: [{ key: "net", type: "number" }], rows: [{ net: 1 }, { net: 2 }], rowIds: ["a", "b"] };
	state.pageRowNumbers = [1, 2];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	assert.equal(edits.commitFormulaToSelection(), false, "no \"cells filled\" for a refused Ctrl+Enter");
	assert.equal(fill.applyFillPlan({ source: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }, target: { startRow: 1, endRow: 1, startColumn: 0, endColumn: 0 } }), false);
	assert.equal(formatting.applySelectionFormat({ bold: true }), false);
	assert.deepEqual(state.formats, {});
	assert.equal(state.editUndo.length, 0);
	state.worksheets[0].protection = { formats: true, calculated: false };
	assert.equal(protection.editRefusal("format"), "", "formatting left open is not refused");
});

test("undoing the removal of a calculated column waits when it would bring back protected cells", () => {
	setUp({ formats: false, calculated: true });
	state.editUndo = [{ label: "Delete calculated column", domain: "calculated", previous: {}, removed: { formulas: {}, values: { [`a${sep}calc`]: 3 }, formats: {}, notes: {} } }];
	edits.undoEdit();
	assert.equal(state.editUndo.length, 1, "the typed value would come back, so it waits");
});
