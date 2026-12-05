import test from "node:test";
import assert from "node:assert/strict";
import {
	aggregateFunctions, dimensionDisabled, dimensionLabel, draftFromGrouping, draftProblem, groupBannerText, groupHeaderText, groupHint,
	groupableColumns, newGroupDraft, numericColumns, reconcileMeasure, withDimension,
} from "./group-draft.js";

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

test("calculated columns cannot be grouped or summed", () => {
	assert.deepEqual(groupableColumns(columns).map((column) => column.key), ["region", "net_sales", "orders", "labor"]);
	assert.deepEqual(numericColumns(columns).map((column) => column.key), ["net_sales", "orders", "labor"]);
});

test("a new draft counts rows and groups nothing", () => {
	assert.deepEqual(newGroupDraft(), { dimensions: [], measures: [{ function: "count", column: "" }] });
	newGroupDraft().measures.push(1);
	assert.equal(newGroupDraft().measures.length, 1, "each draft is its own");
});

test("a draft starts from the grouping in force, copied, or from nothing", () => {
	const grouping = { dimensions: ["region"], measures: [{ function: "sum", column: "net_sales" }] };
	const draft = draftFromGrouping(grouping, true);
	assert.deepEqual(draft, grouping);
	draft.dimensions.push("x");
	assert.deepEqual(grouping.dimensions, ["region"], "editing the draft leaves the grouping alone");
	assert.deepEqual(draftFromGrouping(grouping, false), newGroupDraft());
});

test("ticking adds a group column at the end and unticking removes it", () => {
	assert.deepEqual(withDimension(["a"], "b", true), ["a", "b"]);
	assert.deepEqual(withDimension(["a", "b"], "a", false), ["b"]);
	assert.deepEqual(withDimension(["a"], "zzz", false), ["a"]);
});

test("three group columns is the limit, and only unticked columns are blocked", () => {
	const full = { dimensions: ["a", "b", "c"], measures: [] };
	assert.equal(dimensionDisabled(full, "d"), true);
	assert.equal(dimensionDisabled(full, "a"), false, "a ticked column can still be unticked");
	assert.equal(dimensionDisabled({ dimensions: ["a", "b"], measures: [] }, "d"), false);
});

test("only a count may use Rows; other summaries take the first numeric column", () => {
	assert.deepEqual(reconcileMeasure({ function: "count", column: "" }, ["net_sales"]), { function: "count", column: "", rowsDisabled: false });
	assert.deepEqual(reconcileMeasure({ function: "sum", column: "" }, ["net_sales", "orders"]), { function: "sum", column: "net_sales", rowsDisabled: true });
	assert.deepEqual(reconcileMeasure({ function: "sum", column: "orders" }, ["net_sales", "orders"]), { function: "sum", column: "orders", rowsDisabled: true });
	assert.deepEqual(reconcileMeasure({ function: "max", column: "" }, []), { function: "max", column: "", rowsDisabled: true });
	assert.equal(reconcileMeasure({ function: "count", column: "orders" }, ["net_sales"]).column, "orders", "a count keeps its column");
});

test("the hint says what is missing, then the result limit", () => {
	assert.equal(groupHint({ dimensions: [], measures: [] }), "Choose at least one group column.");
	assert.equal(groupHint({ dimensions: ["a"], measures: [] }), "Add at least one summary.");
	assert.equal(groupHint({ dimensions: ["a"], measures: [{}] }), "Results are limited to 500 leaf groups.");
});

test("a draft is applicable when it has a group column and a summary", () => {
	assert.equal(draftProblem({ dimensions: ["a"], measures: [{ function: "count", column: "" }] }), "");
	assert.equal(draftProblem({ dimensions: [], measures: [{ function: "count", column: "" }] }), "Choose at least one group column and one summary.");
	assert.equal(draftProblem({ dimensions: ["a"], measures: [] }), "Choose at least one group column and one summary.");
	assert.equal(draftProblem(null), "Choose at least one group column and one summary.");
});

test("a numeric summary without a column is refused", () => {
	assert.equal(draftProblem({ dimensions: ["a"], measures: [{ function: "sum", column: "" }] }), "Numeric summaries require a column.");
	assert.equal(draftProblem({ dimensions: ["a"], measures: [{ function: "sum", column: "x" }] }), "");
});

test("a group column is shown by its label, or its key if the column is gone", () => {
	assert.equal(dimensionLabel(columns, "region"), "Region");
	assert.equal(dimensionLabel(columns, "gone"), "gone");
});

test("the banner lists the group columns with arrows and notes truncation", () => {
	assert.equal(groupBannerText({ dimensions: ["region", "orders"], truncated: false }, columns), "Grouped by Region → Orders");
	assert.equal(groupBannerText({ dimensions: ["region"], truncated: true }, columns), "Grouped by Region · limited to the first 500 leaf groups");
});

test("the label column's heading joins the group columns with slashes", () => {
	assert.equal(groupHeaderText({ dimensions: ["region", "orders"] }, columns), "Region / Orders");
	assert.equal(groupHeaderText({ dimensions: ["gone"] }, columns), "gone");
});

test("date columns can be grouped by a bucket, replacing the exact column", async () => {
	const { splitDimension, withDimension, withBucket, dimensionFor, dimensionDisabled, dimensionLabel } = await import("./group-draft.js");
	assert.deepEqual(splitDimension("day@month"), { column: "day", bucket: "month" });
	assert.deepEqual(splitDimension("owner@home"), { column: "owner@home", bucket: "" });
	let dimensions = withDimension(["region"], "business_date", true);
	dimensions = withBucket(dimensions, "business_date", "quarter");
	assert.deepEqual(dimensions, ["region", "business_date@quarter"]);
	assert.equal(dimensionFor(dimensions, "business_date"), "business_date@quarter");
	assert.deepEqual(withBucket(dimensions, "business_date", ""), ["region", "business_date"]);
	assert.deepEqual(withDimension(dimensions, "business_date", false), ["region"], "unticking removes it whatever its bucket");
	assert.equal(dimensionDisabled({ dimensions: ["a", "b", "c@year"] }, "c"), false, "a ticked column stays available at the limit");
	assert.equal(dimensionDisabled({ dimensions: ["a", "b", "c"] }, "d"), true);
	assert.equal(dimensionLabel([{ key: "business_date", label: "Business date" }], "business_date@month"), "Business date (month)");
});
