import test from "node:test";
import assert from "node:assert/strict";
import { aggregateFunctions, dimensionLabel, numericColumns, reconcileMeasure, splitDimension } from "./field-keys.js";

const columns = [
	{ key: "region", label: "Region", type: "text" },
	{ key: "net_sales", label: "Net sales", type: "currency" },
	{ key: "orders", label: "Orders", type: "number" },
	{ key: "labor", label: "Labor %", type: "percent" },
	{ key: "avg", label: "Average", type: "number", calculated: true },
];

test("the summaries offered are the usual five", () => {
	assert.deepEqual(aggregateFunctions.map(([value]) => value), ["count", "sum", "average", "min", "max"]);
});

test("calculated columns cannot be summed", () => {
	assert.deepEqual(numericColumns(columns).map((column) => column.key), ["net_sales", "orders", "labor"]);
});

test("only a count may use Rows; other summaries take the first numeric column", () => {
	assert.deepEqual(reconcileMeasure({ function: "count", column: "" }, ["net_sales"]), { function: "count", column: "", rowsDisabled: false });
	assert.deepEqual(reconcileMeasure({ function: "sum", column: "" }, ["net_sales", "orders"]), { function: "sum", column: "net_sales", rowsDisabled: true });
	assert.deepEqual(reconcileMeasure({ function: "sum", column: "orders" }, ["net_sales", "orders"]), { function: "sum", column: "orders", rowsDisabled: true });
	assert.deepEqual(reconcileMeasure({ function: "max", column: "" }, []), { function: "max", column: "", rowsDisabled: true });
	assert.equal(reconcileMeasure({ function: "count", column: "orders" }, ["net_sales"]).column, "orders", "a count keeps its column");
	assert.equal(reconcileMeasure({ function: "count", column: "region" }, ["net_sales"]).column, "region", "a count may use a text field");
	assert.equal(reconcileMeasure({ function: "sum", column: "region" }, ["net_sales"]).column, "net_sales", "a sum of a text field moves to the first number field");
});

test("a field is shown by its label, or its key if the column is gone", () => {
	assert.equal(dimensionLabel(columns, "region"), "Region");
	assert.equal(dimensionLabel(columns, "gone"), "gone");
	assert.equal(dimensionLabel([{ key: "business_date", label: "Business date" }], "business_date@month"), "Business date (month)");
});

test("a bucketed date field splits into its column and bucket", () => {
	assert.deepEqual(splitDimension("day@month"), { column: "day", bucket: "month" });
	assert.deepEqual(splitDimension("owner@home"), { column: "owner@home", bucket: "" });
	assert.deepEqual(splitDimension("region"), { column: "region", bucket: "" });
});
