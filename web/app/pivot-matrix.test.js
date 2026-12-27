import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ pivotMatrix, settingsWithoutOrder }] = await loadBrowserModules(["./pivot-matrix.js"]);

test("a pivot's matrix is worked out once for a result and its settings", () => {
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
	const result = { leaf: { rows: [] }, rowTotals: { rows: [] }, columnTotals: { rows: [] }, grandTotal: { rows: [] } };
	const first = pivotMatrix(result, pivot);
	assert.equal(pivotMatrix(result, pivot), first);
	assert.notEqual(pivotMatrix({ ...result }, pivot), first, "another result");
	const again = pivotMatrix(result, pivot);
	pivot.columns = ["status"];
	assert.notEqual(pivotMatrix(result, pivot), again, "settings changed in place");
});

test("a sort alone reads the matrix again, while a rule that chooses rows does not", () => {
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
	const plain = settingsWithoutOrder(pivot);
	const rule = { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 };
	assert.equal(settingsWithoutOrder({ ...pivot, labelSort: "desc" }), plain);
	assert.equal(settingsWithoutOrder({ ...pivot, rowRule: rule }), plain);
	assert.notEqual(settingsWithoutOrder({ ...pivot, rowRule: { ...rule, limit: 10 } }), plain, "a Top 10 leaves rows out");
	const previous = { ...pivot, measures: [{ function: "count", column: "", showAs: "diffFromPreviousRow" }] };
	assert.notEqual(settingsWithoutOrder({ ...previous, rowRule: rule }), settingsWithoutOrder(previous), "the row before is another one");
});
