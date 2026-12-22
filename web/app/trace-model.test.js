import test from "node:test";
import assert from "node:assert/strict";
import { readsCell, traceSummary, wholeColumns } from "./trace-model.js";

test("whole-column references are found, outside quoted text", () => {
	assert.deepEqual(wholeColumns("=SUM(E:E) + SUM($B:$C)"), [1, 2, 4]);
	assert.deepEqual(wholeColumns('=A1:B2 + COUNTIF(C:C, "E:E")'), [2]);
	assert.deepEqual(wholeColumns("=A1"), []);
});

test("a cell is read when it is listed or its column is read whole", () => {
	const reads = { cells: [{ row: 2, column: 1 }], columns: [4] };
	assert.equal(readsCell(reads, 2, 1), true);
	assert.equal(readsCell(reads, 9, 4), true);
	assert.equal(readsCell(reads, 2, 2), false);
});

test("the summary counts what was found", () => {
	assert.equal(traceSummary("precedents", { cells: 2 }), "This formula reads 2 cells");
	assert.equal(traceSummary("precedents", { cells: 1, columns: 1, unloaded: true }), "This formula reads 1 loaded cell and 1 whole column, and rows that are not loaded");
	assert.equal(traceSummary("precedents", { unloaded: true }), "This formula reads only rows that are not loaded");
	assert.equal(traceSummary("dependents", { cells: 2, stopped: true }), "2 formulas in the loaded rows read this cell (stopped after 10,000 formulas)");
	assert.equal(traceSummary("precedents", {}), "This formula reads no cells");
	assert.equal(traceSummary("dependents", { cells: 1 }), "1 formula in the loaded rows reads this cell");
	assert.equal(traceSummary("dependents", {}), "No formula in the loaded rows reads this cell");
});
