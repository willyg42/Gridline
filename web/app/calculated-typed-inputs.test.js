import test from "node:test";
import assert from "node:assert/strict";
import { calculatedInputs, typedInputLabels, typedInputNote } from "./calculated-typed-inputs.js";

const columns = [
	{ key: "region", label: "Region" },
	{ key: "net_sales", label: "Net sales" },
	{ key: "transactions", label: "Transactions" },
	{ key: "calc_avg", label: "Average ticket", calculated: true, expression: "=[Net sales] / [TRANSACTIONS]" },
];

test("a calculated column's inputs are the visible columns it reads", () => {
	assert.deepEqual(calculatedInputs(columns[3].expression, columns), [1, 2], "by label or key, any case");
	assert.deepEqual(calculatedInputs('=[Net sales] & "[Region]"', columns), [1], "not inside quotes");
	assert.deepEqual(calculatedInputs("=[Hidden] * 2", columns), [], "a hidden column is not on the grid to type in");
});

test("a typed input in the row is named on the calculated cell", () => {
	assert.deepEqual(typedInputLabels(columns[3], columns, (index) => index === 1), ["Net sales"]);
	assert.deepEqual(typedInputLabels(columns[3], columns, () => false), []);
	assert.deepEqual(typedInputLabels(columns[1], columns, () => true), [], "only calculated columns");
	assert.equal(typedInputNote(["Net sales"]), "Worked out in Snowflake from Snowflake's Net sales; the value typed in this row is not used");
	assert.equal(typedInputNote(["Net sales", "Transactions"]), "Worked out in Snowflake from Snowflake's Net sales and Transactions; the value typed in this row is not used");
	assert.equal(typedInputNote([]), "");
});
