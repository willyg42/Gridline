import test from "node:test";
import assert from "node:assert/strict";
import { aggregateKey, buildPivotMatrix, buildTimeSeries } from "./globals.js";
import { comparesSameDays, sameDaysRequest } from "./same-days.js";

const measure = { function: "sum", column: "sales", showAs: "percentDiffFromPriorYear", sameDays: true };
const key = aggregateKey(measure);
const pivot = { rows: ["region", "day@month"], columns: [], measures: [measure] };
const spans = [{ column: "day", first: "2025-01-01", last: "2026-10-27" }];

test("a partial latest period asks for the same days last year, once and bounded", () => {
	const asked = sameDaysRequest({ source: "S", rows: pivot.rows, rowRule: { limit: 5 }, limit: 1000, pivotFilters: [{ column: "region", operator: "equals", value: "West" }] }, pivot, spans);
	assert.equal(asked.period, "2026-10-01");
	assert.deepEqual(asked.request.pivotFilters.map(({ column, value, valueTo }) => [column, value, valueTo]), [["region", "West", undefined], ["day", "2025-10-01", "2025-10-27"]]);
	assert.equal(asked.request.rowRule, undefined);
	assert.equal(asked.request.limit, 1000);
	assert.match(asked.text, /^Oct 2026 is compared with the same days last year, Oct 1, 2025 – Oct 27, 2025$/);
	const to = (bucket, last) => sameDaysRequest({}, { ...pivot, rows: [`day@${bucket}`] }, [{ column: "day", first: "2022-01-01", last }]);
	assert.deepEqual([to("week", "2026-10-27").from, to("week", "2026-10-27").to], ["2025-10-27", "2025-10-28"], "a week is the week 52 weeks back");
	assert.equal(to("quarter", "2024-02-29").to, "2023-02-28");
});

test("nothing more is asked when no value wants it, the period is whole, or last year has not the days", () => {
	const ask = (change, at = spans) => sameDaysRequest({}, { ...pivot, ...change }, at);
	assert.equal(ask({ measures: [{ ...measure, sameDays: undefined }] }), null);
	assert.equal(ask({ wholePeriods: true }), null);
	assert.equal(ask({}, [{ column: "day", first: "2025-01-01", last: "2026-10-31" }]), null);
	const short = ask({}, [{ column: "day", first: "2025-10-28", last: "2026-10-27" }]);
	assert.equal(short.request, null, "no question over days the pivot has not");
	assert.equal(short.text, "Oct 2026 is not compared with the same days last year: this pivot's dates start Oct 28, 2025");
	assert.equal(ask({}, [{ column: "day", first: "2025-01-01", last: "2026-10-01", monthStarts: true }]), null, "monthly figures cover their month");
	assert.equal(ask({ rows: ["day@fq4"] }), null);
	assert.equal(ask({ rows: ["day@monthofyear"] }), null);
	assert.equal(comparesSameDays("priorYear", pivot), true);
	assert.equal(comparesSameDays("yearToDate", pivot), false);
});

// marketing (round 27): October read -13% against all of last October.
test("the partial period's change is from the same days, other periods' from their whole year before", () => {
	const row = (region, month, value) => ({ region, "day@month": month, [key]: value });
	const own = [row("East", "2025-09-01", 90), row("East", "2025-10-01", 100), row("East", "2026-09-01", 99), row("East", "2026-10-01", 96), row("West", "2025-10-01", 50), row("West", "2026-10-01", 5)];
	const result = (rows) => ({ leaf: { rows }, rowTotals: { rows } });
	const sameDays = { field: "day@month", period: "2026-10-01", text: "same days", result: result([row("East", "2025-10-01", 80)]) };
	const matrix = buildPivotMatrix({ ...result(own), sameDays }, pivot);
	const series = buildTimeSeries(matrix);
	const at = (region, month, same = true, kind = measure.showAs) => series.compute(kind, matrix.rows.find((node) => node.label === region).children.find((node) => node.path.at(-1).value === month), matrix.columns[0], key, same);
	assert.deepEqual(at("East", "2026-10-01"), { value: 96, base: 80, drew: [], sameDays: "same days" });
	assert.equal(at("East", "2026-10-01", false).base, 100, "a value that does not ask keeps the whole month");
	assert.equal(at("East", "2026-09-01").base, 90);
	assert.equal(at("West", "2026-10-01", true, "priorYear").value, 0, "no sales on those days");
	const october = matrix.rows.find((node) => node.label === "East").children.at(-1);
	assert.ok(Math.abs(matrix.shownValue(measure, october.key, matrix.columns[0].key) - 0.2) < 1e-9, "a chart and a sort read the same");
	const cut = buildTimeSeries(buildPivotMatrix({ ...result(own), sameDays: { ...sameDays, result: { leaf: { rows: [], truncated: true } } } }, pivot));
	assert.match(cut.compute("priorYear", matrix.rows.find((node) => node.label === "West").children.at(-1), matrix.columns[0], key, true).reason, /cell limit/);
});

// marketing (round 28): October read +577.3% against last October's four days.
test("a pivot that does not reach the same days shows no comparison for the period, with the reason", () => {
	const row = (month, value) => ({ region: "East", "day@month": month, [key]: value });
	const rows = [row("2025-10-01", 13), row("2026-09-01", 99), row("2026-10-01", 88)];
	const at = { ...pivot, rows: ["region", "day@month"] };
	const matrix = buildPivotMatrix({ leaf: { rows }, rowTotals: { rows }, sameDays: { field: "day@month", period: "2026-10-01", text: "dates start Oct 28", result: null } }, at);
	const october = matrix.rows[0].children.find((node) => node.path.at(-1).value === "2026-10-01");
	const compute = (asks) => buildTimeSeries(matrix).compute(measure.showAs, october, matrix.columns[0], key, asks);
	assert.deepEqual(compute(true), { reason: "dates start Oct 28" });
	assert.equal(compute(false).base, 13, "a value that does not ask is compared as before");
	assert.equal(matrix.shownValue(measure, october.key, matrix.columns[0].key), null, "a chart leaves the point out");
});

test("a pivot that hides small groups reads no other days", () => {
	const asked = sameDaysRequest({ hideSmall: { below: 5 } }, pivot, spans);
	assert.equal(asked.request, null);
	assert.match(asked.text, /^Oct 2026 is not compared with the same days last year: this pivot hides small groups/);
});
