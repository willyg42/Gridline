import assert from "node:assert/strict";
import test from "node:test";
import { errorExplanation } from "./error-hints.js";
import { missingColumn, missingSheet, sheetError, withReasons } from "./sheet-errors.js";

test("a missing column is named, with the last one there is", () => {
	const error = missingColumn("Worksheet 2", "$E$4", ["a", "b"], (key) => key.toUpperCase());
	assert.equal(error.message, "#REF!");
	const { summary, full } = errorExplanation("#REF!", { first: 1, last: 9 }, error.reason);
	assert.equal(summary, "This formula reads column E of Worksheet 2, which has no column E: its last column is B (B).");
	assert.match(full, /^#REF!: this formula reads column E.*hidden ones left out\.$/);
	assert.doesNotMatch(full, /not loaded/);
	assert.match(errorExplanation("#REF!", null, missingSheet("Old").reason).full, /worksheet named Old, which is not in this workbook/);
	assert.equal(errorExplanation("#BLOCKED!", null, sheetError("#BLOCKED!", { summary: "s.", action: "Do it." }).reason).action, "Do it.");
});

test("the reason of the error a formula ends in is kept, and one it got over is not", () => {
	const { resolvers, reason } = withReasons({ fine: () => 1, fails: () => { throw sheetError("#REF!", { summary: "why" }); } });
	assert.equal(resolvers.fine(), 1);
	assert.throws(resolvers.fails, /#REF!/);
	assert.equal(reason("#REF!").summary, "why");
	assert.equal(reason(12), null);
	assert.equal(reason("#N/A"), null);
});
