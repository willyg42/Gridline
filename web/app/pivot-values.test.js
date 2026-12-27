import assert from "node:assert/strict";
import test from "node:test";
import { forgetPivotValues, getPivotData, maximumRememberedPivots, pivotDataFrom, pivotDataOf, pivotFormatAt, pivotGridFromCells, pivotGridValue, pivotValueFormat, pivotValuesOf, rememberPivotData, rememberPivotValues, shownCellFormat } from "./pivot-values.js";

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
	rememberPivotData("sheet-b", { cells: [] });
	forgetPivotValues("sheet-b");
	assert.equal(pivotValuesOf("sheet-b"), null);
	assert.equal(pivotDataOf("sheet-b"), null, "what GETPIVOTDATA reads goes too");
	assert.equal(pivotValuesOf(undefined), null);
});

test("GETPIVOTDATA finds a value by its field items, whatever the layout, and fields left out are totals", () => {
	const region = (item) => ({ fields: ["Region", "region"], items: [item, item] });
	const month = (item, raw) => ({ fields: ["Business date (month)", "Business date", "business_date@month"], items: [item, raw] });
	const data = pivotDataFrom([["Sum of Net sales", "Sum of Net sales"], ["Net sales (% difference from target)", "Sales vs target"]], [
		{ measure: 0, path: [region("West"), month("Jan 2026", "2026-01-01")], value: 12 },
		{ measure: 0, path: [region("West")], value: 30 },
		{ measure: 0, path: [month("Jan 2026", "2026-01-01")], value: 40 },
		{ measure: 0, path: [], value: 100 },
		{ measure: 1, path: [region("West")], value: -0.02 },
		{ measure: 0, path: [region("East")], value: "" },
	]);
	assert.equal(getPivotData(data, "Sum of Net sales", [["Region", "West"], ["Business date", "Jan 2026"]]), 12);
	assert.equal(getPivotData(data, "sum of net sales", [["business date (month)", "2026-01-01"], ["region", "west"]]), 12, "any order, either name, ignoring case");
	assert.equal(getPivotData(data, "Sum of Net sales", [["Region", "West"]]), 30, "the region's total");
	assert.equal(getPivotData(data, "Sum of Net sales", [["Business date", "Jan 2026"]]), 40, "the month's total");
	assert.equal(getPivotData(data, "Sum of Net sales", []), 100, "the grand total");
	assert.equal(getPivotData(data, "Sales vs target", [["Region", "West"]]), -0.02, "a value shown as a variance, by its name");
	assert.equal(getPivotData(data, "Sum of Net sales", [["Region", "East"]]), "", "a blank value");
	assert.equal(getPivotData(data, "Sum of Net sales", [["Region", "North"]]), "#REF!", "an item the pivot does not show");
	assert.equal(getPivotData(data, "Sales vs target", [["Business date", "Jan 2026"]]), "", "a value left out of a column the pivot shows");
	assert.equal(getPivotData(data, "Sum of Profit", []), "#REF!", "a value the pivot does not have");
	assert.equal(getPivotData(data, "Sum of Net sales", [["Region", "West"], ["Region", "West"]]), "#REF!", "a field named twice");
});

test("a drawn value keeps the format it is shown with, for formulas that read it", () => {
	assert.deepEqual(shownCellFormat(JSON.stringify(["currency", null])), { numberFormat: "currency" });
	assert.deepEqual(shownCellFormat(JSON.stringify(["currency", { numberFormat: "custom", code: "#,##0.0,," }])), { numberFormat: "custom", code: "#,##0.0,," });
	assert.deepEqual(shownCellFormat(JSON.stringify(["number", { decimals: 2 }])), { decimals: 2, numberFormat: "number" });
	assert.equal(shownCellFormat(JSON.stringify(["number", null])), null);
	assert.equal(shownCellFormat("not json"), null);
	const percent = { numberFormat: "percent", decimals: 1 };
	const data = pivotDataFrom([["Sum of Net sales"], ["Share"]], [
		{ measure: 0, path: [], value: 10, format: { numberFormat: "currency" } },
		{ measure: 1, path: [], value: 0.5, format: percent },
	], [[null, null, null], [null, { numberFormat: "currency" }, percent]]);
	assert.deepEqual(pivotValueFormat(data, "sum of net sales"), { numberFormat: "currency" });
	assert.deepEqual(pivotValueFormat(data, "Share"), percent);
	assert.equal(pivotValueFormat(data, "Nope"), null);
	assert.deepEqual(pivotFormatAt(data, 2, 2), percent);
	assert.equal(pivotFormatAt(data, 1, 1), null);
	assert.equal(data.cells[0].format, undefined, "the lookup's cells carry no formats of their own");
	assert.equal(getPivotData(data, "Share", []), 0.5);
});

test("a large pivot's values are worked out when a formula first asks, and only once", () => {
	let reads = 0;
	rememberPivotValues("lazy", () => { reads += 1; return [["A"]]; });
	assert.equal(reads, 0);
	assert.deepEqual(pivotValuesOf("lazy"), [["A"]]);
	assert.deepEqual(pivotValuesOf("lazy"), [["A"]]);
	assert.equal(reads, 1);
});
