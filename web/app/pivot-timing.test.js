import test from "node:test";
import assert from "node:assert/strict";
import { noteWait, pivotTimeText, pivotTiming } from "./pivot-timing.js";

test("a pivot's time adds only the queries that ran", () => {
	const result = { leaf: { elapsedMs: 42 }, rowTotals: { elapsedMs: 42, cached: true }, columnTotals: { elapsedMs: 40 }, grandTotal: { elapsedMs: 42, cached: true } };
	assert.deepEqual(pivotTiming(result), { ms: 82, ran: 2, reused: 2 });
	assert.deepEqual(pivotTimeText(result), { text: "82 ms", title: "2 queries in Snowflake; 2 reused from the cache." });
});

test("a pivot read wholly from the cache says so, not an old time", () => {
	const result = { leaf: { elapsedMs: 42, cached: true }, grandTotal: { elapsedMs: 42, cached: true } };
	assert.equal(pivotTiming(result).ms, null);
	assert.equal(pivotTimeText(result).text, "Cached");
	assert.equal(pivotTimeText({ leaf: { elapsedMs: 1200 } }).text, "1,200 ms");
	assert.equal(pivotTimeText({ leaf: { elapsedMs: 5 } }).title, "1 query in Snowflake.");
});

test("a wait much longer than the queries is said beside their time", () => {
	const result = { leaf: { elapsedMs: 126 } };
	noteWait(result, 900);
	assert.equal(pivotTimeText(result).text, "126 ms", "nothing worth adding");
	noteWait(result, 2430);
	assert.equal(pivotTimeText(result).text, "126 ms · 2.4 s in all");
	assert.match(pivotTimeText(result).title, /^1 query in Snowflake\. On screen 2\.4 s after/);
	const slowQuery = { leaf: { elapsedMs: 8000 } };
	noteWait(slowQuery, 8500);
	assert.equal(pivotTimeText(slowQuery).text, "8,000 ms", "the wait was the query's");
});
