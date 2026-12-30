import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ findWorksheet, rangeNumberFormat, sheetReader }, { pivotDataFrom }] = await loadBrowserModules(["./sheet-references.js", "./pivot-values.js"]);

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

test("a pivot sheet reads as last drawn, laid out from A1, and is #N/A until drawn", () => {
	const pivotSheet = (name) => ({ id: name, name, activeObjectId: `${name}-t`, objects: [{ id: `${name}-t`, type: "connectedTable", source: "DEMO.PUBLIC.T", pivotSheet: true, view: { pivot: { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales" }] } }, values: {}, formulas: {} }] });
	const table = { id: "Data", name: "Data", activeObjectId: "d", objects: [{ id: "d", type: "connectedTable", source: "DEMO.PUBLIC.T", values: {}, formulas: {} }] };
	const drawn = { Pivot: [["Region", "Sum of Net sales"], ["Central", 10], ["West", 32], ["Grand total", 42]] };
	const summary = blank("Summary", {}, { [key(1, "A")]: formula("=Pivot!B2") });
	const reader = sheetReader([pivotSheet("Pivot"), pivotSheet("Later"), table, summary], { pivotValues: (worksheet) => drawn[worksheet.name] || null });
	assert.equal(reader.reference("Pivot", "B2"), 10);
	assert.equal(reader.reference("pivot", "A4"), "Grand total");
	assert.equal(reader.reference("Pivot", "Z99"), "", "beside the pivot is empty");
	assert.deepEqual(reader.range("Pivot", "B2", "B3"), [10, 32]);
	assert.deepEqual(reader.range("Pivot", "B", "B"), ["Sum of Net sales", 10, 32, 42], "a whole column covers the pivot's rows");
	assert.equal(reader.reference("Summary", "A1"), 10, "a blank sheet's formula reads it too");
	assert.equal(reader.reference("Later", "B2"), "#N/A", "not drawn yet this session");
	assert.throws(() => reader.range("Later", "B2", "B3"), /#N\/A/);
	assert.equal(reader.reference("Data", "A1"), "#REF!", "a table's sheet is still not read");
	assert.equal(sheetReader([pivotSheet("Pivot")]).reference("Pivot", "B2"), "#REF!", "without pivot values (a calculated column), a pivot is not read");
});

test("GETPIVOTDATA reads a pivot sheet's values by field items from a blank sheet", () => {
	const pivotSheet = { id: "P", name: "Pivot", activeObjectId: "p", objects: [{ id: "p", type: "connectedTable", source: "DEMO.PUBLIC.T", pivotSheet: true, view: { pivot: { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales" }] } }, values: {}, formulas: {} }] };
	const drawn = pivotDataFrom([["Sum of Net sales"]], [{ measure: 0, path: [{ fields: ["Region"], items: ["West"] }], value: 32 }, { measure: 0, path: [], value: 42 }]);
	const summary = blank("Summary", {}, {
		[key(1, "A")]: formula('=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", "West")'),
		[key(2, "A")]: formula('=GETPIVOTDATA("Sum of Net sales", Pivot!$A$3) / 2'),
		[key(3, "A")]: formula('=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", "North")'),
		[key(4, "A")]: formula('=IFERROR(GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region"), "odd")'),
		[key(5, "A")]: formula('=GETPIVOTDATA("Sum of Net sales", Summary!A1)'),
	});
	const reader = sheetReader([pivotSheet, summary], { pivotValues: () => [], pivotData: (worksheet) => (worksheet.name === "Pivot" ? drawn : null) });
	assert.equal(reader.reference("Summary", "A1"), 32);
	assert.equal(reader.reference("Summary", "A2"), 21, "with no fields, the grand total");
	assert.equal(reader.reference("Summary", "A3"), "#REF!");
	assert.equal(reader.reference("Summary", "A4"), "odd", "a field with no item is #VALUE!");
	assert.equal(reader.reference("Summary", "A5"), "#REF!", "a sheet that is not a pivot");
	const notDrawn = sheetReader([pivotSheet, summary], { pivotValues: () => null, pivotData: () => null });
	assert.equal(notDrawn.reference("Summary", "A1"), "#N/A", "until the pivot is drawn this session");
});

// supply (round 26): an XLOOKUP of a pasted currency column came out as Number.
test("a blank sheet's range is money when every number in it is shown as money", () => {
	const values = { [key(1, "C")]: "Target", [key(2, "C")]: 100, [key(3, "C")]: 200, [key(2, "D")]: 0.5 };
	const sheet = blank("Targets", values);
	sheet.objects[0].formats = { [key(2, "C")]: { numberFormat: "currency" }, [key(3, "C")]: { numberFormat: "currency", decimals: 0 }, "\u001ecolumn\u001fD": { numberFormat: "percent" } };
	assert.equal(rangeNumberFormat([sheet], "targets", "C1", "C3"), "currency", "the heading is text, not counted");
	assert.equal(rangeNumberFormat([sheet], "Targets", "C", "C"), "currency", "whole columns");
	assert.equal(rangeNumberFormat([sheet], "Targets", "D2", "D2"), "percent", "the column's format");
	assert.equal(rangeNumberFormat([sheet], "Targets", "C2", "D3"), "", "mixed");
	assert.equal(rangeNumberFormat([sheet], "Missing", "C2", "C3"), "");
});

test("SUBTOTAL passes over the SUBTOTALs among the cells it reads, and they are still worked out", async () => {
	const { sheetReader } = await import("./sheet-references.js");
	const formulas = { "sheet:2\u001fA": { expression: "=SUBTOTAL(9, A1:A1)" }, "sheet:3\u001fA": { expression: "=SUBTOTAL(9, A1:A2)" }, "sheet:4\u001fA": { expression: "=A2+ROW()" } };
	const report = { id: "r", name: "Report", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "gridline:sheet", values: { "sheet:1\u001fA": 5 }, formulas }] };
	const reader = sheetReader([report]);
	assert.deepEqual([reader.reference("Report", "A2"), reader.reference("Report", "A3"), reader.reference("Report", "A4")], [5, 5, 9]);
});
