import test from "node:test";
import assert from "node:assert/strict";
import { firstReferencedColumn, inheritedNumberFormat } from "./formula-format.js";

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
