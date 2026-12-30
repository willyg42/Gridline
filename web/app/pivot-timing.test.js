import test from "node:test";
import assert from "node:assert/strict";
import { noteWait, pivotTimeText, pivotTiming, readBeforeAsked, stampReads } from "./pivot-timing.js";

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

test("a part the same update read already is not an older figure", () => {
	const part = (ageMs) => ({ elapsedMs: 40, ...(ageMs === undefined ? {} : { cached: true, ageMs }) });
	const asked = 100_000;
	const now = 105_000;
	const same = stampReads({ leaf: part(0), rowTotals: part(), grandTotal: part(4000) }, now);
	assert.equal(readBeforeAsked(same, asked), null, "read 1 s after the update was asked for");
	assert.equal(pivotTimeText(same).title, "1 query in Snowflake.");
	const older = stampReads({ leaf: part(), grandTotal: part(65_000) }, now);
	assert.equal(readBeforeAsked(older, asked), 40_000, "its real read time");
	assert.match(pivotTimeText(older).title, /1 reused from the cache/);
	assert.equal(readBeforeAsked(stampReads({ leaf: part(), levelTotals: [{ rows: part(), cells: part(9000) }] }, now), asked), 96_000, "subtotals count too");
	assert.equal(readBeforeAsked({ leaf: part(), comparedRead: { readAt: 30_000 } }, asked), 30_000, "and the table it is compared with");
	assert.equal(readBeforeAsked({ leaf: part(), sameDays: { result: stampReads({ leaf: part(65_000) }, now) } }, asked), 40_000);
});

test("figures read seconds ago are not called cached", async () => {
	const { heldFromBefore } = await import("./pivot-timing.js");
	assert.equal(heldFromBefore(null, 100_000), false);
	assert.equal(heldFromBefore(90_000, 100_000), false, "a few seconds before");
	assert.equal(heldFromBefore(10_000, 100_000), true);
});
