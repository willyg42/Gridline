import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ renamedFormula, renameSheetInFormulas, sheetPrefix }, { state }] = await loadBrowserModules(["./sheet-rename.js", "./state.js"]);

test("a formula follows a worksheet's new name, quoted as it needs, and text is left alone", () => {
	assert.equal(sheetPrefix("Sales"), "Sales");
	assert.equal(sheetPrefix("Bob's plan"), "'Bob''s plan'");
	const record = { expression: `='Worksheet 2'!C3+SUM('worksheet 2'!A:B)&"'Worksheet 2'!C3"&Other!A1`, sheetColumns: { "worksheet 2": { C: "net" }, other: { A: "a" } } };
	assert.deepEqual(renamedFormula(record, "Worksheet 2", "Bob's plan"), { expression: `='Bob''s plan'!C3+SUM('Bob''s plan'!A:B)&"'Worksheet 2'!C3"&Other!A1`, sheetColumns: { "bob's plan": { C: "net" }, other: { A: "a" } } });
	assert.equal(renamedFormula(record, "Nope", "X"), record, "one that does not read it is the same record");
	assert.equal(renamedFormula("=Plan!A1", "plan", "Budget"), "=Budget!A1");
});

test("every worksheet's cells and calculated columns are renamed, and what undo would put back", (t) => {
	const before = { worksheets: state.worksheets, formulas: state.formulas, editUndo: state.editUndo, editRedo: state.editRedo, calculatedColumns: state.calculatedColumns };
	t.after(() => Object.assign(state, before));
	const formulas = { a: { expression: "=Plan!B2" } };
	const table = { formulas, runtime: { formulas, editUndo: [{ changes: [{ previous: { kind: "formula", value: { expression: "=Plan!B9" } }, next: null }] }] }, calculatedColumns: [{ expression: "=XLOOKUP([Plan!A1:A2], Plan!A1:A9, Plan!B1:B9)", compiledExpression: "XLOOKUP(c, Plan!A1:A9, Plan!B1:B9)" }] };
	Object.assign(state, { worksheets: [{ objects: [table] }], formulas: { x: "=Plan!C1" }, editUndo: [], editRedo: [{ changes: [{ previous: { kind: "value", value: "Plan!A1" }, next: { kind: "formula", value: { expression: "=Plan!A1" } } }] }], calculatedColumns: [] });
	renameSheetInFormulas("Plan", "Q4 plan");
	assert.equal(formulas.a.expression, "='Q4 plan'!B2");
	assert.equal(state.formulas.x, "='Q4 plan'!C1");
	assert.equal(table.runtime.editUndo[0].changes[0].previous.value.expression, "='Q4 plan'!B9");
	assert.equal(state.editRedo[0].changes[0].next.value.expression, "='Q4 plan'!A1");
	assert.equal(state.editRedo[0].changes[0].previous.value, "Plan!A1", "typed text stays");
	assert.equal(table.calculatedColumns[0].expression, "=XLOOKUP([Plan!A1:A2], 'Q4 plan'!A1:A9, 'Q4 plan'!B1:B9)");
	assert.equal(table.calculatedColumns[0].compiledExpression, "XLOOKUP(c, 'Q4 plan'!A1:A9, 'Q4 plan'!B1:B9)");
});
