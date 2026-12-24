import test from "node:test";
import assert from "node:assert/strict";
import { firstReferencedColumn, inheritedNumberFormat, inheritedPivotFormat } from "./formula-format.js";

const columns = [{ type: "text" }, { type: "date" }, { type: "text" }, { type: "text" }, { type: "currency" }, { type: "number" }, { type: "percent" }];

test("the first column a formula refers to", () => {
	assert.equal(firstReferencedColumn("=SUM(E:E)"), 4);
	assert.equal(firstReferencedColumn("=AVERAGE($G$2:$G$40)"), 6);
	assert.equal(firstReferencedColumn("=E2*1.1"), 4);
	assert.equal(firstReferencedColumn('=CONCAT("E2", F2)'), 5, "quoted text is not a reference");
	assert.equal(firstReferencedColumn("=Budget!B2-E2"), 4, "another sheet's cells are not this sheet's columns");
	assert.equal(firstReferencedColumn("=LOG10(100)"), -1, "a function name is not a reference");
	assert.equal(firstReferencedColumn("=1+2"), -1);
});

test("a sum of currency reads as currency, and a count as a number", () => {
	assert.equal(inheritedNumberFormat("=SUM(E:E)", columns), "currency");
	assert.equal(inheritedNumberFormat("=AVERAGE(G2:G40)", columns), "percent");
	assert.equal(inheritedNumberFormat("=MAX(E2:E9)-MIN(E2:E9)", columns), "currency");
	assert.equal(inheritedNumberFormat("=COUNT(E:E)", columns), "", "a count is a plain number");
	assert.equal(inheritedNumberFormat("=countif(E:E, \">100\")", columns), "");
	assert.equal(inheritedNumberFormat("=SUM(F:F)", columns), "", "a number column keeps the cell's own look");
	assert.equal(inheritedNumberFormat("=A2", columns), "");
	assert.equal(inheritedNumberFormat("E2", columns), "", "not a formula");
});

test("a formula reading a pivot takes the format the pivot shows that value with", () => {
	const money = { numberFormat: "currency" };
	const share = { numberFormat: "percent", decimals: 1 };
	const pivots = { pivot: { formats: [[null, null], [null, money], [null, share]], byName: { "sum of net sales": money } }, "q4 pivot": { formats: [[null, null], [null, share]], byName: {} } };
	const lookups = { formatAt: (data, row, column) => data.formats[row - 1]?.[column] || null, valueFormat: (data, name) => data.byName[name.toLowerCase()] || null };
	const read = (expression) => inheritedPivotFormat(expression, (name) => pivots[name.toLowerCase()] || null, lookups);
	assert.deepEqual(read("=Pivot!B2"), money);
	assert.deepEqual(read("=Pivot!$B$3*2"), share);
	assert.deepEqual(read("='Q4 pivot'!B2"), share);
	assert.deepEqual(read('=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", A2)'), money);
	assert.equal(read('=GETPIVOTDATA("Nope", Pivot!A1)'), null);
	assert.equal(read("=COUNT(Pivot!B2:B9)"), null, "a count is a plain number");
	assert.equal(read("=Other!B2"), null, "a sheet that is not a pivot leaves the format alone");
	assert.equal(read('="Pivot!B2"'), null, "text is not a reference");
});
