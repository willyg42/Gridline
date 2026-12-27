import test from "node:test";
import assert from "node:assert/strict";
import { bareColumnHint, withColumnNames } from "./bare-columns.js";

const columns = ["Restaurant", "Region", "Business date", "Status", "Net sales", "Transactions", "Labor %"].map((label) => ({ key: label.toUpperCase(), label }));
const fixed = (expression) => withColumnNames(expression, columns).expression;

test("columns named by letter alone, or without brackets, are written in brackets", () => {
	assert.equal(fixed("=E*G"), "=[Net sales]*[Labor %]");
	assert.equal(fixed("=ROUND(e/2, 1)"), "=ROUND([Net sales]/2, 1)");
	assert.equal(fixed("=net sales * Labor %"), "=[Net sales] * [Labor %]");
	assert.equal(fixed("=IF(Region=\"E\", E, 0)"), "=IF([Region]=\"E\", [Net sales], 0)", "text is left alone");
});

test("what is already right is left as it is", () => {
	for (const formula of ["=[Net sales]*G1", "=SUM(E:E)", "=Sheet!E", "=1E3+TRUE", "='E'!B2"]) assert.deepEqual([formula, withColumnNames(formula, columns).changed], [formula, false]);
	assert.equal(withColumnNames("=E*Salary", columns).unknown, "Salary");
});

test("the hint shows the formula that works, or how to write a column", () => {
	assert.equal(bareColumnHint("=E*G", columns, columns, () => true), "Write a column as [Net sales] or E1. Try =[Net sales]*[Labor %]");
	assert.equal(bareColumnHint("=E*Salary", columns, columns, () => true), "\"Salary\" is not a function or a column here. Write a column as [Net sales] or E1.");
	assert.match(bareColumnHint("=NOPE(E)", columns, columns, () => false), /^A name in this formula is not recognised\. Write a column as/);
	assert.match(bareColumnHint("=E", [], columns, () => true), /Write a column as \[Restaurant\]\./, "over a pivot letters are the pivot's");
});
