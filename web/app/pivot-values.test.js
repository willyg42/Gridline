import assert from "node:assert/strict";
import test from "node:test";
import { forgetPivotValues, maximumRememberedPivots, pivotGridFromCells, pivotGridValue, pivotValuesOf, rememberPivotValues } from "./pivot-values.js";

test("a drawn pivot is laid out from A1, headings first, a spanning heading in its first column", () => {
	const grid = pivotGridFromCells(
		[[{ text: "Region" }, { text: "Status", span: 2 }], [{ text: "" }, { text: "OK" }, { text: "Watch" }]],
		[[{ text: "Central" }, { text: "$1.00", value: 1 }, { text: "$2.50", value: 2.5 }]],
	);
	assert.deepEqual(grid, [["Region", "Status", ""], ["", "OK", "Watch"], ["Central", 1, 2.5]]);
	assert.equal(pivotGridValue(grid, 3, 2), 2.5, "C3");
	assert.equal(pivotGridValue(grid, 3, 0), "Central", "A3");
	assert.equal(pivotGridValue(grid, 9, 9), "", "beside the pivot is empty");
});

test("pivots are remembered by worksheet, the oldest dropped past the limit", () => {
	rememberPivotValues("sheet-a", [["A"]]);
	assert.deepEqual(pivotValuesOf("sheet-a"), [["A"]]);
	for (let index = 0; index < maximumRememberedPivots; index += 1) rememberPivotValues(`other-${index}`, [[index]]);
	assert.equal(pivotValuesOf("sheet-a"), null, "dropped");
	rememberPivotValues("sheet-b", [["B"]]);
	forgetPivotValues("sheet-b");
	assert.equal(pivotValuesOf("sheet-b"), null);
	assert.equal(pivotValuesOf(undefined), null);
});
