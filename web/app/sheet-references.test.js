import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ findWorksheet, sheetReader }] = await loadBrowserModules(["./sheet-references.js"]);

const key = (row, letter) => `sheet:${row}\u001f${letter}`;
const blank = (name, values, formulas = {}) => ({ id: name, name, activeObjectId: `${name}-t`, objects: [{ id: `${name}-t`, type: "connectedTable", source: "gridline:sheet", values, formulas }] });
const formula = (text) => ({ expression: text });

test("a sheet is found by its name, whatever its case", () => {
	const sheets = [blank("Quotas", {})];
	assert.equal(findWorksheet(sheets, "quotas")?.name, "Quotas");
	assert.equal(findWorksheet(sheets, "Budget"), null);
});

test("cells on a blank sheet are read, its formulas worked out, and a loop is #CYCLE!", () => {
	const quotas = blank("Quotas", { [key(2, "B")]: 120000, [key(3, "B")]: 95000 }, { [key(4, "B")]: formula("=SUM(B2:B3)"), [key(5, "B")]: formula("=Plan!A1") });
	const plan = blank("Plan", {}, { [key(1, "A")]: formula("=Quotas!B5") });
	const table = { id: "Data", name: "Data", activeObjectId: "d", objects: [{ id: "d", type: "connectedTable", source: "DEMO.PUBLIC.T", values: {}, formulas: {} }] };
	const reader = sheetReader([quotas, plan, table]);
	assert.equal(reader.reference("Quotas", "B2"), 120000);
	assert.equal(reader.reference("Quotas", "B4"), 215000, "a formula on the other sheet");
	assert.equal(reader.reference("Quotas", "C9"), "", "an empty cell");
	assert.deepEqual(reader.range("quotas", "B2", "B4"), [120000, 95000, 215000]);
	assert.equal(reader.reference("Quotas", "B5"), "#CYCLE!", "Quotas!B5 and Plan!A1 read each other");
	assert.equal(reader.reference("Data", "A1"), "#REF!", "a table's sheet is not read from here");
	assert.equal(reader.reference("Nowhere", "A1"), "#REF!");
	assert.throws(() => reader.range("Data", "A1", "A2"), /#REF!/);
});

test("whole columns of a blank sheet read down to the last row used in them", () => {
	const sheets = [blank("Quotas", { [key(1, "A")]: "Region", [key(2, "A")]: "East", [key(3, "A")]: "West", [key(2, "B")]: 100, [key(3, "B")]: 200, [key(9, "C")]: "far" })];
	const reader = sheetReader(sheets);
	assert.deepEqual(reader.range("Quotas", "A", "A"), ["Region", "East", "West"]);
	assert.deepEqual(reader.range("Quotas", "A", "B"), ["Region", "", "East", 100, "West", 200]);
	assert.deepEqual(reader.range("Quotas", "D", "D"), [""], "an empty column is one blank cell");
	assert.throws(() => reader.range("Missing", "A", "A"), /#REF!/);
});
