import test from "node:test";
import assert from "node:assert/strict";
import { aggregateFunctions, dimensionLabel, numericColumns, reconcileMeasure, splitDimension, timeRules } from "./field-keys.js";

const columns = [
	{ key: "region", label: "Region", type: "text" },
	{ key: "net_sales", label: "Net sales", type: "currency" },
	{ key: "orders", label: "Orders", type: "number" },
	{ key: "labor", label: "Labor %", type: "percent" },
	{ key: "avg", label: "Average", type: "number", calculated: true },
];

test("the summaries offered are the usual ones, count distinct, median and percentiles, and a ratio", () => {
	assert.deepEqual(aggregateFunctions.map(([value]) => value), ["count", "distinct", "sum", "average", "median", "p25", "p75", "p90", "min", "max", "ratio"]);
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

test("a distinct count takes any field but not Rows; a median takes numbers", () => {
	const fields = ["region", "net_sales"];
	assert.deepEqual(reconcileMeasure({ function: "distinct", column: "region" }, ["net_sales"], fields), { function: "distinct", column: "region", rowsDisabled: true });
	assert.equal(reconcileMeasure({ function: "distinct", column: "" }, ["net_sales"], fields).column, "region", "Rows moves to the first field");
	assert.equal(reconcileMeasure({ function: "median", column: "region" }, ["net_sales"], fields).column, "net_sales");
	assert.ok(aggregateFunctions.some(([fn, label]) => fn === "distinct" && label === "Count distinct"));
	assert.ok(aggregateFunctions.some(([fn]) => fn === "median"));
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

test("fiscal buckets are recognised only for a start month from 1 to 12", async () => {
	const { fiscalBuckets, isFiscalBucket, withFiscalStart } = await import("./field-keys.js");
	assert.deepEqual(splitDimension("business_date@fq4"), { column: "business_date", bucket: "fq4" });
	assert.deepEqual(splitDimension("business_date@fy12"), { column: "business_date", bucket: "fy12" });
	for (const key of ["d@fq0", "d@fq13", "d@fq04", "d@fx4", "d@fy"]) assert.equal(splitDimension(key).bucket, "", key);
	assert.equal(isFiscalBucket("fp7"), true);
	assert.equal(isFiscalBucket("month"), false);
	assert.deepEqual(fiscalBuckets(4).map(([value]) => value), ["fy4", "fq4", "fp4"]);
	assert.equal(withFiscalStart("business_date@fq4", 10), "business_date@fq10");
	assert.equal(withFiscalStart("business_date@month", 10), "business_date@month");
	assert.equal(withFiscalStart("region", 10), "region");
	const dates = [{ key: "business_date", label: "Business date", type: "date" }];
	assert.equal(dimensionLabel(dates, "business_date@fq4"), "Business date (fiscal quarter)");
});

// first-time (round 25): "Over dates: Add up every date" read as jargon.
test("the ways a value is combined across dates read plainly", () => {
	assert.deepEqual(timeRules.map(([, label]) => label), ["Sum all dates (sales, counts)", "Latest date only (closing balance)", "Earliest date only (opening balance)", "Average per date"]);
	assert.deepEqual(timeRules.map(([value]) => value), ["", "last", "first", "average"], "the saved choices are unchanged");
});

// The same bands are tested in internal/model/number_bands_test.go.
test("a number is grouped into bands without a gap or an overlap", async () => {
	const { bandOf, bandRange, bandText, isPeriodField } = await import("./field-keys.js");
	assert.deepEqual(splitDimension("net_sales@by5000from15000$"), { column: "net_sales", bucket: "by5000from15000$" });
	assert.equal(dimensionLabel(columns, "net_sales@by5000from15000to150000$"), "Net sales (by $5,000 from $15,000 to $150,000)");
	assert.equal(dimensionLabel(columns, "labor@by0.05%"), "Labor % (by 5%)");
	for (const [value, bucket, text] of [
		["15000", "by5000$", "$15,000 to under $20,000"], [-5000, "by5000$", "-$5,000 to under $0"], [10000, "by5000from15000to22000$", "Under $15,000"],
		[20000, "by5000from15000to22000$", "$20,000 to under $22,000"], [22000, "by5000from15000to22000$", "$22,000 or more"],
		[0.3, "by0.1", "0.3 to under 0.4"], [0.5, "by0.5$", "$0.50 to under $1.00"], [0.2, "by0.05%", "20% to under 25%"],
	]) assert.equal(bandText(value, bucket), text);
	assert.equal(bandText(null, "by5000"), null, "a blank is in no band");
	assert.deepEqual(bandRange(0.2, "by0.1"), { from: 0.2, to: 0.3 });
	for (const bucket of ["by0", "by-5", "by5from10to10", "by1from0to5000", "by1e3", "by5'"]) assert.equal(bandOf(bucket), null, bucket);
	assert.equal(isPeriodField("net_sales@by5000"), false);
});
