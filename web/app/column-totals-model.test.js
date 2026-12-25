import test from "node:test";
import assert from "node:assert/strict";
import { scanStep, totalsColumns, totalsParts } from "./column-totals-model.js";

const columns = [{ key: "region" }, { key: "net_sales" }, { key: "__calculated__x", calculated: true }];

test("only whole columns that Snowflake can work out are totalled", () => {
	assert.deepEqual(totalsColumns({ mode: "columns", startColumn: 0, endColumn: 1, columns }), ["region", "net_sales"]);
	assert.equal(totalsColumns({ mode: "cells", startColumn: 0, endColumn: 1, columns }), null);
	assert.equal(totalsColumns({ mode: "columns", startColumn: 1, endColumn: 2, columns }), null, "a calculated column worked out in the browser");
	assert.deepEqual(totalsColumns({ mode: "all", startColumn: 0, endColumn: 2, columns, supportsWarehouseFormulas: true }), ["region", "net_sales", "__calculated__x"]);
	const many = Array.from({ length: 51 }, (_, index) => ({ key: `c${index}` }));
	assert.equal(totalsColumns({ mode: "all", startColumn: 0, endColumn: 50, columns: many }), null);
});

test("the summary over every row leads with how many rows it covers", () => {
	const count = (value) => Number(value).toLocaleString("en-US");
	const plain = (value) => String(value);
	assert.deepEqual(totalsParts({ rows: 5000000, count: 5000000, sum: 10, average: 2, minimum: 1, maximum: 3 }, count, plain),
		["All 5,000,000 rows", "Count 5,000,000", "Sum 10", "Average 2", "Min 1", "Max 3"]);
	assert.deepEqual(totalsParts({ rows: 9, count: 8, sum: null }, count, plain), ["All 9 rows", "Count 8"]);
	assert.deepEqual(totalsParts({ rows: 9, count: 8, sum: null }, count, plain, null, 1), ["All 9 rows", "Snowflake values: 1 typed value on this sheet not included", "Count 8"], "a typed value is not in Snowflake's total");
	assert.deepEqual(totalsParts({ rows: 9, count: 8, sum: null }, count, plain, null, 3)[1], "Snowflake values: 3 typed values on this sheet not included");
});

test("totals over a selected stretch lead with the rows they cover", async () => {
	const { totalsParts: parts } = await import("./column-totals-model.js");
	const text = parts({ rows: 9, count: 9, sum: 90, average: 10, minimum: 1, maximum: 19 }, String, String, { from: 2, to: 10 });
	assert.deepEqual(text.slice(0, 3), ["Rows 2–10", "Count 9", "Sum 90"]);
});

test("a formula asks before reading a whole very large table, and never quietly totals the loaded rows", () => {
	assert.equal(scanStep({ summary: true, declined: false, asking: false }), "loaded", "the selection summary keeps to the loaded rows and says so");
	assert.equal(scanStep({ summary: false, declined: false, asking: false }), "ask");
	assert.equal(scanStep({ summary: false, declined: false, asking: true }), "wait", "one question at a time");
	assert.equal(scanStep({ summary: false, declined: true, asking: false }), "blocked");
});
