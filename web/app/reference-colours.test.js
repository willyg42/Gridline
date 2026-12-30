import test from "node:test";
import assert from "node:assert/strict";
import { columnReferences, formulaReferences, referenceColourFor, referencedColumns, referenceColourCount } from "./reference-colours.js";

test("each distinct reference gets the next colour, and a repeat keeps its colour", () => {
	const references = formulaReferences("=SUM(B2:B10)*C3+b2:B10-$C$3");
	assert.deepEqual(references.map((reference) => [reference.text, reference.colour]), [["B2:B10", 0], ["C3", 1], ["b2:B10", 0], ["$C$3", 1]]);
	assert.deepEqual(references[0].columns, { first: 1, last: 1 });
	assert.deepEqual(references[0].rows, { first: 2, last: 10 });
	assert.equal("=SUM(B2:B10)*C3".slice(references[1].start, references[1].end), "C3");
});

test("quoted text, function names and plain values are not references", () => {
	assert.deepEqual(formulaReferences('=CONCAT("A1", LOG10(5), B2)').map((reference) => reference.text), ["B2"]);
	assert.deepEqual(formulaReferences("B2"), [], "a value is not a formula");
	assert.deepEqual(formulaReferences("=1.5E3+2"), []);
});

test("colours wrap after the last one, and columns and cells find their colour", () => {
	const many = formulaReferences("=A1+B1+C1+D1+E1+F1+G1");
	assert.equal(many.at(-1).colour, 6 % referenceColourCount);
	const references = formulaReferences("=SUM(AA1:AB3)+C2");
	assert.deepEqual([...referencedColumns(references)], [[26, 0], [27, 0], [2, 1]]);
	assert.equal(referenceColourFor(references, 27, 3), 0);
	assert.equal(referenceColourFor(references, 27, 4), null);
	assert.equal(referenceColourFor(references, 2, 2), 1);
});

test("column references take a colour each and find their place in the grid", () => {
	const columns = [{ key: "NET_SALES", label: "Net sales" }, { key: "TRANSACTIONS", label: "Transactions" }];
	const references = columnReferences('=[net sales] / [TRANSACTIONS] + [Net sales] + [Hidden] & "[Net sales]"', columns);
	assert.deepEqual(references.map((reference) => [reference.text, reference.colour, reference.columns.first]), [["[net sales]", 0, 0], ["[TRANSACTIONS]", 1, 1], ["[Net sales]", 0, 0], ["[Hidden]", 2, -1]]);
	assert.equal(referenceColourFor(references, 1, 5_000_000), 1, "every row of the column");
	assert.equal(referenceColourFor(references, 2, 1), null);
});

test("whole columns and another worksheet's cells are references too, the latter by its name", () => {
	const references = formulaReferences("=SUM(E:F)+Quotas!B2+SUM('Q4 ''plan'''!A1:A3)+B2");
	assert.deepEqual(references.map((reference) => [reference.text, reference.sheet, reference.colour]), [["E:F", undefined, 0], ["Quotas!B2", "Quotas", 1], ["'Q4 ''plan'''!A1:A3", "Q4 'plan'", 2], ["B2", undefined, 3]]);
	assert.deepEqual([references[0].columns, references[0].rows], [{ first: 4, last: 5 }, { first: 1, last: Infinity }]);
});
