import test from "node:test";
import assert from "node:assert/strict";
import { isSortedJump, jumpMessage } from "./jump-message.js";

test("a deep jump in a sorted view says Snowflake is sorting and that Cancel stops it", () => {
	const message = jumpMessage({ row: 2_500_000, sorted: true, exactCount: 5_000_000 });
	assert.match(message, /Sorting all 5,000,000 rows in Snowflake to reach row 2,500,000/);
	assert.match(message, /15 seconds or more/);
	assert.match(message, /Cancel/);
	assert.match(jumpMessage({ row: 200_000, sorted: true, exactCount: null }), /Sorting every row/);
});

test("shallow sorted jumps and unsorted jumps keep the short messages", () => {
	assert.equal(jumpMessage({ row: 500, sorted: true }), "Locating row 500\u2026");
	assert.equal(jumpMessage({ row: 2_500_000, sorted: false }), "Locating row 2,500,000 in Snowflake\u2026 Deep jumps may take longer.");
	assert.equal(jumpMessage({ row: 90_000, sorted: false }), "Locating row 90,000\u2026");
});

test("a sort or a second sort key makes a jump sorted", () => {
	assert.equal(isSortedJump({ sort: "REGION" }), true);
	assert.equal(isSortedJump({ sort: "", thenBy: [{ column: "A" }] }), true);
	assert.equal(isSortedJump({ sort: "", thenBy: [] }), false);
	assert.equal(isSortedJump(null), false);
});
