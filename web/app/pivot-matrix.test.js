import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ pivotMatrix }] = await loadBrowserModules(["./pivot-matrix.js"]);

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
