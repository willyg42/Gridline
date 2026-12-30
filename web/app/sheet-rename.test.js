import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ breakSheetReferences, renamedFormula, renameSheetInFormulas, restoreSheetReferences, sheetPrefix }, { state }] = await loadBrowserModules(["./sheet-rename.js", "./state.js"]);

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

test("references to a sheet whose pivot is removed are #REF! until it is put back", (t) => {
	const before = { worksheets: state.worksheets, formulas: state.formulas, editUndo: state.editUndo, editRedo: state.editRedo, calculatedColumns: state.calculatedColumns };
	t.after(() => Object.assign(state, before));
	const record = { expression: "=Pivot!C5*2+Other!A1" };
	const formulas = { a: record, b: "=SUM(Pivot!B:B)" };
	const table = { formulas, editUndo: [{ changes: [{ previous: { kind: "formula", value: { expression: "=Pivot!A1" } }, next: null }] }] };
	Object.assign(state, { worksheets: [{ objects: [table] }], formulas: {}, editUndo: [], editRedo: [], calculatedColumns: [] });
	breakSheetReferences("p", "Pivot");
	assert.equal(formulas.a.expression, "='#REF!'!C5*2+Other!A1");
	assert.equal(formulas.b.expression, "=SUM('#REF!'!B:B)");
	assert.equal(table.editUndo[0].changes[0].previous.value.expression, "='#REF!'!A1", "undo elsewhere cannot bring the reference back");
	// A copy filled from a broken cell keeps its own address.
	formulas.c = { ...formulas.a, expression: "='#REF!'!C6*2+Other!A2" };
	restoreSheetReferences("someone else", "X");
	assert.equal(formulas.a.expression, "='#REF!'!C5*2+Other!A1");
	restoreSheetReferences("p", "Pivot");
	assert.equal(formulas.a, record);
	assert.equal(formulas.b, "=SUM(Pivot!B:B)");
	assert.deepEqual(formulas.c, { expression: "=Pivot!C6*2+Other!A2" });
	assert.equal(table.editUndo[0].changes[0].previous.value.expression, "=Pivot!A1");
	// Renamed since it was broken: the formula follows the name it has now.
	breakSheetReferences("p", "Pivot");
	restoreSheetReferences("p", "By region");
	assert.equal(formulas.a.expression, "='By region'!C5*2+Other!A1");
});
