import test from "node:test";
import assert from "node:assert/strict";
import { suggestedDateBucket } from "./pivot-date-grouping.js";

const today = new Date(2026, 11, 27);
const bucket = (options) => suggestedDateBucket("day", { today, ...options });

test("a date over a long span is grouped by month, over a short one by exact date", () => {
	const spans = (first, last) => ({ spans: [{ column: "day", first, last }] });
	assert.equal(bucket(spans("2025-10-28", "2026-10-27")), "month");
	assert.equal(bucket(spans("2026-10-01", "2026-10-27")), "");
	assert.equal(bucket(spans("1950-01-01", "2026-10-27")), "year");
	assert.equal(bucket({ spans: [{ column: "other", first: "2020-01-01", last: "2026-01-01" }] }), "", "another field's dates say nothing");
});

test("without the table's dates, the rows on screen say the span is at least theirs", () => {
	assert.equal(bucket({ rows: [{ day: "2026-10-27" }, { day: null }, { day: "2026-02-20T10:00:00Z" }] }), "month");
	assert.equal(bucket({ rows: [{ day: "2026-10-27" }, { day: "2026-10-20" }] }), "");
	assert.equal(bucket({}), "", "nothing known keeps exact dates");
});

test("a date filter that leaves a few weeks keeps exact dates", () => {
	const spans = [{ column: "day", first: "2025-10-28", last: "2026-10-27" }];
	assert.equal(bucket({ spans, filters: [{ column: "day", operator: "between", value: "2026-09-01", valueTo: "2026-09-30" }] }), "");
	assert.equal(bucket({ spans, filters: [{ column: "day", operator: "on_or_after", value: "2026-10-01" }] }), "");
	assert.equal(bucket({ spans, filters: [{ column: "region", operator: "equals", value: "West" }] }), "month");
	assert.equal(bucket({ filters: [{ column: "day", operator: "last_year" }], rows: [{ day: "2025-06-01" }] }), "month", "a closed range is a span by itself");
	assert.equal(bucket({ filters: [{ column: "day", operator: "last_month" }] }), "");
});
