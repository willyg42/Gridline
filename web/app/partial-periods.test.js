import test from "node:test";
import assert from "node:assert/strict";
import { drawnPartialText, drawnPartials, partialPeriod, partialSteps, periodBounds } from "./partial-periods.js";

test("a period's first and last day", () => {
	assert.deepEqual(periodBounds("2026-10-26", "week"), { first: "2026-10-26", last: "2026-11-01" });
	assert.deepEqual(periodBounds("2026-02-01", "month"), { first: "2026-02-01", last: "2026-02-28" });
	assert.deepEqual(periodBounds("2024-02-01", "month").last, "2024-02-29", "a leap year");
	assert.deepEqual(periodBounds("2026-10-01", "quarter"), { first: "2026-10-01", last: "2026-12-31" });
	assert.deepEqual(periodBounds("2026-01-01", "year").last, "2026-12-31");
	assert.equal(periodBounds("2026-10-26", "day"), null, "a day is never partial");
	assert.equal(periodBounds("FY2026 Q3", "fq4"), null, "fiscal periods arrive named, not as dates");
});

test("the first and last periods the data covers only in part are partial", () => {
	const spans = [{ column: "business_date", first: "2025-10-29", last: "2026-10-27" }];
	const last = partialPeriod("2026-10-26", "business_date@week", spans);
	assert.equal(last.covered, 2);
	assert.equal(last.days, 7);
	assert.match(last.text, /^Partial week: the data covers Oct 26 – Oct 27, 2026 only \(2 of 7 days\)/);
	const first = partialPeriod("2025-10-01", "business_date@month", spans);
	assert.equal(first.covered, 3);
	assert.match(first.text, /Oct 29 – Oct 31, 2025 only \(3 of 31 days\)/);
	assert.equal(partialPeriod("2026-09-01", "business_date@month", spans), null, "a whole month is not");
	assert.match(partialPeriod("2025-10-01", "business_date@year", spans).text, /Oct 29 – Dec 31, 2025 only/);
	assert.match(partialPeriod("2026-10-01", "business_date@quarter", [{ column: "business_date", first: "2026-10-27", last: "2026-10-27" }]).text, /covers Oct 27, 2026 only \(1 of 92 days\)/);
	assert.equal(partialPeriod("2026-10-26", "ship_date@week", spans), null, "another field's span does not apply");
	assert.equal(partialPeriod("Central", "region", spans), null);
	assert.equal(partialPeriod("2026-10-26", "business_date@week", []), null, "without a span nothing is marked");
});

test("a path's partial periods", () => {
	const spans = [{ column: "business_date", first: "2026-01-05", last: "2026-10-27" }];
	const path = [{ dimension: "region", value: "West" }, { dimension: "business_date@month", value: "2026-10-01" }];
	assert.equal(partialSteps(path, spans).length, 1);
	assert.deepEqual(partialSteps([{ dimension: "business_date@month", value: "2026-05-01" }], spans), []);
});

test("a value worked out from a partial period says which, once each", () => {
	const spans = [{ column: "business_date", first: "2026-10-21", last: "2026-11-30" }];
	const week = (start) => ({ path: [{ dimension: "region", value: "West" }, { dimension: "business_date@week", value: start }] });
	const notes = drawnPartials([week("2026-10-19"), week("2026-10-26"), week("2026-10-19")], spans);
	assert.equal(notes.length, 1, "only the first week is partial, and it is named once");
	assert.equal(drawnPartialText(notes), "Worked out from a partial week (Oct 21 – Oct 25, 2026: 5 of 7 days), so it is not like for like with values from whole weeks");
	assert.equal(drawnPartialText(drawnPartials([week("2026-11-02")], spans)), "", "whole weeks only");
	assert.deepEqual(drawnPartials(undefined, spans), []);
});
