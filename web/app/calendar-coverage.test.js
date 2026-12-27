import assert from "node:assert/strict";
import { test } from "node:test";
import chartModel from "../chart-model.js";
import pivotModel from "../pivot-model.js";
import { calendarCoverageText, monthCoverage, weekdayCounts } from "./calendar-coverage.js";
import { chartPartialNote, crossesMonths, monthsWithYears, partialSteps } from "./partial-periods.js";

const { buildChartData } = chartModel;
const { buildPivotMatrix } = pivotModel;
const sum = { function: "sum", column: "sales" };
const span = (first, last, more = {}) => [{ column: "day", first, last, ...more }];
const say = (field, spans, more = {}) => calendarCoverageText({ fields: [field], measures: [sum], spans, ...more });

test("counts the days of the week and the months of the year a span covers", () => {
	assert.deepEqual(weekdayCounts("2025-10-28", "2026-10-27"), [52, 53, 52, 52, 52, 52, 52]);
	assert.deepEqual(weekdayCounts("2026-10-24", "2026-10-26"), [1, 0, 0, 0, 0, 1, 1]);
	const months = monthCoverage("2025-10-28", "2026-10-27");
	assert.equal(months[9].days, 31, "four days of one October and 27 of the next");
	assert.ok(months.every(({ months: count }) => Math.abs(count - 1) < 1e-9), "every month once");
	assert.equal(monthCoverage("2024-02-01", "2025-02-28")[1].days, 57);
});

// marketing (round 28): Tuesday read as the best day with one more Tuesday than the others.
test("a pivot by day of week says which day it has more of", () => {
	assert.equal(say("day@weekday", span("2025-10-28", "2026-10-27")), "the dates hold 53 Tuesdays but 52 of every other day");
	assert.equal(say("day@weekday", span("2026-01-05", "2026-01-31")), "the dates hold 3 Sundays but 4 of every other day");
	assert.equal(say("day@weekday", span("2026-01-05", "2026-01-09")), "the dates hold no Saturday and Sunday");
	assert.equal(say("day@weekday", span("2026-01-05", "2026-02-01")), "", "four of each");
	assert.equal(say("day@weekday", span("2023-01-01", "2026-01-01")), "", "one in more than a hundred is no matter");
	assert.equal(say("day@weekday", span("2025-10-01", "2026-10-01", { monthStarts: true })), "", "monthly figures");
	assert.match(calendarCoverageText({ fields: ["day@month", "day@weekday"], measures: [sum], spans: span("2025-01-01", "2026-01-01") }), /four or five/);
});

test("a pivot by month of year says which month it has least of", () => {
	assert.equal(say("day@monthofyear", span("2025-10-28", "2026-10-27")), "", "31 days of October in two parts are one October");
	assert.equal(say("day@monthofyear", span("2025-09-01", "2026-10-27")), "the dates cover 60 days of September but 31 days of January");
	assert.equal(say("day@monthofyear", span("2025-01-01", "2025-12-31")), "", "February is only shorter");
	assert.equal(calendarCoverageText({ fields: ["day@monthofyear", "day@year"], measures: [sum], spans: span("2025-09-01", "2026-10-27") }), "", "with its years each month stands alone");
});

test("nothing is said of averages, or of dates picked with holes", () => {
	const spans = span("2025-10-28", "2026-10-27");
	for (const measure of [{ function: "average", column: "sales" }, { ...sum, timeRule: "average", timeColumn: "day" }, { ...sum, denominator: "orders" }]) assert.equal(say("day@weekday", spans, { measures: [measure] }), "");
	assert.notEqual(say("day@weekday", spans, { measures: [{ function: "count", column: "" }] }), "");
	assert.equal(say("day@weekday", spans, { filters: [{ column: "day", operator: "in_month", value: "May" }] }), "");
	assert.notEqual(say("day@weekday", spans, { filters: [{ column: "day", operator: "between", value: "2025-10-28", valueTo: "2026-10-27" }, { column: "region", operator: "not_equals", value: "x" }] }), "");
});

test("October beside 2025 is a month of its own", () => {
	const spans = span("2025-10-28", "2026-10-27");
	const path = (month, year) => [{ dimension: "day@monthofyear", value: month }, { dimension: "day@year", value: year }];
	assert.match(partialSteps(path("10", "2025-01-01"), spans)[0].text, /4 of 31 days/);
	assert.deepEqual(partialSteps(path("11", "2025-01-01"), spans), [], "November 2025 is whole, though its year is not");
	assert.match(chartPartialNote(path("10", "2026-01-01"), spans, () => "Oct 2026"), /^Oct 2026 is a partial month/);
	const region = [{ dimension: "region", value: "West" }];
	assert.equal(monthsWithYears(region), region);
	assert.equal(crossesMonths(["day@monthofyear"], ["day@year"]), true);
	assert.equal(crossesMonths(["day@monthofyear", "day@year"], ["region"]), false);
});

test("a line for each year marks its partial months, not the whole year", () => {
	const key = "__aggregate__sum__sales";
	const row = (month, year, value) => ({ "day@monthofyear": month, "day@year": year, [key]: value });
	const rows = [row("10", "2025-01-01", 4), row("10", "2026-01-01", 27), row("11", "2025-01-01", 30)];
	const matrix = buildPivotMatrix({ leaf: { rows } }, { rows: ["day@monthofyear"], columns: ["day@year"], measures: [sum] });
	const spans = span("2025-10-28", "2026-10-27");
	const partialOf = (path) => chartPartialNote(path, spans);
	const data = buildChartData(matrix, { type: "line" }, { partialOf, partialPoint: (path) => (monthsWithYears(path) === path ? null : partialOf(path)) });
	assert.deepEqual(data.series.map((series) => [series.label, series.partial, series.partialPoints.map(Boolean)]), [["2025", undefined, [true, false]], ["2026", undefined, [true, false]]]);
	assert.deepEqual(data.categories.map((category) => category.label), ["October*", "November"]);
});
