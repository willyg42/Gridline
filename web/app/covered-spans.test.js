import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ coveredSpans, partialSteps, tableSpans }, { latestPeriodFilters, leftOutLatestText }] = await loadBrowserModules(["./partial-periods.js", "./latest-periods.js"]);

const span = (first, last) => [{ column: "d", first, last }];

test("a sparse group's gaps are not partial periods: the data's own dates say which are", () => {
	// The rows found run from May 5 to Aug 18; the data covers the year.
	const result = { grandTotal: { spans: span("2026-05-05", "2026-08-18") }, coverage: span("2025-10-28", "2026-10-27") };
	const month = (value) => partialSteps([{ dimension: "d@month", value }], coveredSpans(result));
	assert.deepEqual([month("2026-05-01"), month("2026-08-01")], [[], []]);
	assert.equal(month("2026-10-01").length, 1);
	assert.deepEqual(tableSpans({ ...result, filtered: false }, "covered-spans"), result.coverage);
	assert.deepEqual(coveredSpans({ grandTotal: { spans: span("2026-01-01", "2026-02-01") } }), span("2026-01-01", "2026-02-01"));
});

test("the period left out because the data ends part way through it is named", () => {
	const dataSpans = span("2025-10-28", "2026-10-27");
	const whole = { ...latestPeriodFilters(["d@month"], dataSpans, 2), dataSpans };
	assert.equal(leftOutLatestText(whole), "Oct 2026 is left out, as it is covered only to Oct 27, 2026");
	const ended = span("2025-10-28", "2026-09-30");
	assert.equal(leftOutLatestText({ ...latestPeriodFilters(["d@month"], ended, 2), dataSpans: ended }), "");
});
