import test from "node:test";
import assert from "node:assert/strict";
import { autosumPlan, isNumberValue } from "./autosum-model.js";

// A grid of numbers and gaps: "n" is a number, "." is a blank, "t" is text.
function grid(rows) {
	const cell = (row, column) => rows[row]?.[column];
	return {
		rowCount: rows.length,
		columnCount: rows[0].length,
		isNumber: (row, column) => cell(row, column) === "n",
		reference: (startRow, startColumn, endRow, endColumn) => {
			const name = (row, column) => `${String.fromCharCode(65 + column)}${row + 1}`;
			return startRow === endRow && startColumn === endColumn ? name(startRow, startColumn) : `${name(startRow, startColumn)}:${name(endRow, endColumn)}`;
		},
	};
}
const at = (row, column) => ({ startRow: row, endRow: row, startColumn: column, endColumn: column });

test("one cell sums the unbroken run of numbers above it", () => {
	const plan = autosumPlan(at(4, 1), grid(["tn", "nn", "nn", "n.", ".."]));
	assert.deepEqual(plan, { message: "There are no numbers above or to the left of this cell to add up" }, "a blank directly above and none to the left");
	const gapped = autosumPlan(at(4, 1), grid(["tn", "n.", "nn", "nn", ".."].map((row) => row)));
	assert.deepEqual(gapped.targets, [{ row: 4, column: 1, formula: "=SUM(B3:B4)" }]);
	const full = autosumPlan(at(3, 1), grid(["tn", "nn", "nn", ".."]));
	assert.deepEqual(full.targets, [{ row: 3, column: 1, formula: "=SUM(B1:B3)" }]);
});

test("with nothing above, one cell sums the run of numbers to its left", () => {
	const plan = autosumPlan(at(0, 3), grid(["tnn."]));
	assert.deepEqual(plan.targets, [{ row: 0, column: 3, formula: "=SUM(B1:C1)" }]);
});

test("a selected block gets a sum under each column that has numbers", () => {
	const plan = autosumPlan({ startRow: 0, endRow: 1, startColumn: 0, endColumn: 2 }, grid(["nnt", "nn.", "...."].map((row) => row.padEnd(3, "."))));
	assert.deepEqual(plan.targets, [{ row: 2, column: 0, formula: "=SUM(A1:A2)" }, { row: 2, column: 1, formula: "=SUM(B1:B2)" }]);
});

test("one selected row gets its sum to the right", () => {
	const plan = autosumPlan({ startRow: 1, endRow: 1, startColumn: 0, endColumn: 1 }, grid(["...", "nn.", "..."]));
	assert.deepEqual(plan.targets, [{ row: 1, column: 2, formula: "=SUM(A2:B2)" }]);
});

test("it explains when there is no room or nothing to add", () => {
	assert.match(autosumPlan({ startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 }, grid(["n", "n"])).message, /loaded row under/);
	assert.match(autosumPlan({ startRow: 1, endRow: 1, startColumn: 0, endColumn: 1 }, grid(["nn", "nn"])).message, /column to the right/);
	assert.match(autosumPlan({ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }, grid(["tt.", "..."])).message, /no numbers/);
});

test("only numbers count as numbers", () => {
	for (const value of [1, 0, "12.5", "-3", 1e6]) assert.equal(isNumberValue(value), true, String(value));
	for (const value of [null, undefined, "", "  ", "abc", "#DIV/0!", true, false, NaN]) assert.equal(isNumberValue(value), false, String(value));
});
