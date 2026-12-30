import test from "node:test";
import assert from "node:assert/strict";
import { noBaseText, endSpans, periodGapsText, knownTableSpans, noteTableSpan, spanOfStatistics, coveredSpan, earlierPeriodOffer, latestPeriodOffers, nothingToCompareText, tableSpans, dataEndsText, chartPartialNote, drawnPartialText, drawnPartials, partialPeriod, partialSteps, periodBounds, periodStartOf, wholePeriodFilters, wholePeriodRange, wholePeriodText } from "./partial-periods.js";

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

test("leaving partial periods out keeps the whole weeks, months, quarters or years between the first and last dates", () => {
	assert.equal(periodStartOf("2026-10-25", "week"), "2026-10-19", "a Sunday is in the week from Monday");
	assert.equal(periodStartOf("2026-08-14", "quarter"), "2026-07-01");
	const span = { column: "business_date", first: "2025-10-28", last: "2026-10-27" };
	assert.deepEqual(wholePeriodRange(span, "week"), { first: "2025-11-03", last: "2026-10-25" }, "Tuesday to Tuesday keeps Monday to Sunday weeks");
	assert.deepEqual(wholePeriodRange(span, "month"), { first: "2025-11-01", last: "2026-09-30" });
	assert.deepEqual(wholePeriodRange({ first: "2026-01-01", last: "2026-03-31" }, "quarter"), { first: "2026-01-01", last: "2026-03-31" }, "already whole");
	assert.equal(wholePeriodRange(span, "year"), null, "no year is covered in full");
	const months = wholePeriodFilters(["region", "business_date@month"], [span]);
	assert.deepEqual(months.filters, [{ column: "business_date", operator: "between", value: "2025-11-01", valueTo: "2026-09-30", group: "whole-periods", groupLogic: "and" }]);
	assert.equal(wholePeriodText(months.kept), "whole months only, Nov 1, 2025 – Sep 30, 2026");
	const both = wholePeriodFilters(["business_date@week", "business_date@month"], [span]);
	assert.deepEqual([both.kept[0].first, both.kept[0].last], ["2025-11-03", "2026-09-30"], "grouped two ways, the days are whole in both");
	assert.deepEqual(wholePeriodFilters(["business_date@year"], [span]), { none: true, period: "year" });
	assert.deepEqual(wholePeriodFilters(["region", "business_date@day"], [span]).filters, [], "a day is always whole");
});

test("a chart names the partial period in a category's or series' path", () => {
	const spans = [{ column: "business_date", first: "2025-10-29", last: "2026-10-27" }];
	const path = [{ dimension: "region", value: "West" }, { dimension: "business_date@month", value: "2026-10-01" }];
	assert.equal(chartPartialNote(path, spans, (steps) => (steps[0].value === "2026-10-01" ? "Oct 2026" : "?")), "Oct 2026 is a partial month: the data covers Oct 1 – Oct 27, 2026 only");
	assert.equal(chartPartialNote(path.slice(0, 1), spans), "", "a region is no period");
	assert.equal(chartPartialNote([{ dimension: "business_date@month", value: "2026-09-01" }], spans), "", "a whole month is not partial");
	assert.match(chartPartialNote([{ dimension: "business_date@week", value: "2026-10-26" }], spans), /^A partial week: the data covers Oct 26 – Oct 27, 2026 only$/);
});

test("monthly figures, each dated the first, cover their last month whole", () => {
	const monthly = [{ column: "period", first: "2025-11-01", last: "2026-10-01", monthStarts: true }];
	assert.equal(partialPeriod("2026-10-01", "period@month", monthly), null, "October is a whole month of figures");
	assert.equal(partialPeriod("2025-11-01", "period@month", monthly), null);
	assert.ok(partialPeriod("2026-10-01", "period@quarter", monthly), "the quarter still lacks November and December");
	assert.deepEqual(wholePeriodRange(monthly[0], "month"), { first: "2025-11-01", last: "2026-10-31" });
	const daily = [{ column: "period", first: "2025-11-01", last: "2026-10-01" }];
	assert.ok(partialPeriod("2026-10-01", "period@month", daily), "a daily table ending on the 1st has one day of October");
});

// first-time (round 26): a pivot by month of data that ended two months ago.
test("the pivot says where the data ends once a whole period or more is missing", () => {
	const spans = [{ column: "business_date", first: "2025-10-01", last: "2026-10-27" }];
	assert.equal(dataEndsText(["business_date@month"], spans, "2026-12-26"), "Data ends Oct 27, 2026: there is no data for Nov or Dec 2026");
	assert.equal(dataEndsText(["region", "business_date@month"], spans, "2026-11-30"), "", "November is not over: no whole month is missing");
	assert.equal(dataEndsText(["business_date@month"], spans, "2026-12-01"), "Data ends Oct 27, 2026: there is no data for Nov or Dec 2026");
	assert.equal(dataEndsText(["business_date@month"], spans, "2026-10-30"), "", "the data reaches this month");
	assert.equal(dataEndsText(["business_date@month"], spans, "2027-01-15"), "Data ends Oct 27, 2026: there is no data for Nov 2026, Dec 2026 or Jan 2027", "across a year, months keep their years");
	assert.equal(dataEndsText(["business_date@month"], spans, "2027-06-15"), "Data ends Oct 27, 2026: there is no data for the 8 months after it");
	assert.equal(dataEndsText(["business_date@quarter"], spans, "2026-12-26"), "", "today is in the data's last quarter");
	assert.equal(dataEndsText(["business_date@quarter"], spans, "2027-04-02"), "Data ends Oct 27, 2026: there is no data for Q1 2027 or Q2 2027");
	assert.equal(dataEndsText(["business_date@week"], spans, "2026-11-03"), "", "the week after the data's last is not over");
	assert.equal(dataEndsText(["business_date@week"], spans, "2026-11-10"), "Data ends Oct 27, 2026: there is no data for week of Nov 2, 2026 or week of Nov 9, 2026");
	assert.equal(dataEndsText(["business_date@year"], spans, "2028-02-01"), "", "years are left to the latest-data note");
	assert.equal(dataEndsText(["business_date"], spans, "2026-12-26"), "", "an exact date has no periods");
	assert.equal(dataEndsText(["business_date@month"], spans, ""), "", "without today, nothing is said");
	assert.equal(dataEndsText(["business_date@month"], [{ column: "business_date", first: "2025-01-01", last: "2026-09-01", monthStarts: true }], "2026-10-31"), "", "monthly figures cover their whole last month");
});

// first-time (round 27): leaving out partial periods, or a filter to September,
// made the bar and Data freshness say the data ends Sep 30 when it runs to Oct 27.
test("where the data ends is the table's own last day, not a narrowed pivot's", () => {
	const whole = [{ column: "business_date", first: "2025-10-28", last: "2026-10-27" }];
	const narrowed = [{ column: "business_date", first: "2026-08-01", last: "2026-09-30" }];
	const filtered = { filtered: true, grandTotal: { spans: narrowed } };
	assert.deepEqual(tableSpans(filtered, "ends-a"), [], "nothing is claimed before the whole table was read");
	assert.deepEqual(tableSpans({ grandTotal: { spans: whole } }, "ends-a"), whole);
	assert.deepEqual(tableSpans(filtered, "ends-a"), whole, "a filtered pivot uses the table's dates");
	assert.deepEqual(tableSpans(filtered, "ends-b"), [], "another table's dates are not borrowed");
	assert.deepEqual(tableSpans({ filtered: false, grandTotal: { spans: narrowed }, wholePeriods: { dataSpans: whole } }, "ends-c"), whole, "partial periods left out");
	assert.deepEqual(tableSpans({ filtered: true, grandTotal: { spans: narrowed }, wholePeriods: { dataSpans: narrowed } }, "ends-c"), whole);
	const later = [{ column: "business_date", first: "2025-10-28", last: "2026-11-02" }];
	tableSpans({ grandTotal: { spans: later } }, "ends-a");
	assert.deepEqual(tableSpans(filtered, "ends-a"), later, "a later read replaces it");
	assert.deepEqual(tableSpans(null, "ends-a"), []);
});

test("a relative condition past the data's end offers the latest periods that have some", () => {
	const spans = [{ column: "business_date", first: "2025-10-29", last: "2026-10-27" }];
	const today = new Date(2026, 11, 27);
	const offers = (operator, value = "") => latestPeriodOffers({ column: "business_date", operator, value }, spans, today);
	assert.deepEqual(offers("last_month"), [
		{ first: "2026-09-01", last: "2026-09-30", text: "Use Sep 2026, the latest whole month" },
		{ first: "2026-10-01", last: "2026-10-31", text: "Use Oct 2026, which has data up to Oct 27" },
	]);
	const [two] = offers("last_n_months", "1");
	assert.equal(two.first, "2026-09-01");
	assert.deepEqual(offers("last_n_months", "3"), [], "Sep to Nov reaches the data, so its dates are not the cause");
	assert.deepEqual(offers("last_quarter"), [], "the last quarter has data");
	assert.deepEqual(offers("between"), []);
	assert.deepEqual(latestPeriodOffers({ column: "business_date", operator: "last_month" }, [], today), [], "not known where the data ends");
});

test("a pivot by month is offered the latest two whole months, first when it compares them", () => {
	const spans = [{ column: "business_date", first: "2025-10-29", last: "2026-10-27" }];
	const today = new Date(2026, 11, 27);
	const offers = (operator, value, options) => latestPeriodOffers({ column: "business_date", operator, value }, spans, today, options).map((offer) => offer.text);
	const pair = "Use Aug and Sep 2026, the latest two whole months";
	assert.deepEqual(offers("last_month", "", { grouped: true }).slice(0, 2), ["Use Sep 2026, the latest whole month", pair]);
	assert.deepEqual(offers("last_month", "", { grouped: true, compares: true }).slice(0, 2), [pair, "Use Sep 2026, the latest whole month"]);
	assert.equal(offers("last_month", "", { compares: true }).includes(pair), false, "not when the pivot does not show months");
	// Fewer periods than asked for: the same offers, beside the pivot.
	assert.deepEqual(offers("last_n_months", "2", { partial: true }), [pair]);
	assert.deepEqual(offers("last_n_months", "4", { partial: true }), ["Use the latest 4 whole months, Jun 2026 – Sep 2026"]);
	assert.deepEqual(offers("this_quarter", "", { partial: true }), [], "a period under way is short by nature");
	assert.deepEqual(offers("last_month", "", { partial: true }), [], "an empty pivot has its own message");
	assert.deepEqual(latestPeriodOffers({ column: "business_date", operator: "last_month" }, [{ column: "business_date", first: "2026-09-01", last: "2026-10-27" }], today, { grouped: true }).length, 2, "no pair when the data has one whole month");
});

test("a filter that keeps one period can keep the one before it too", () => {
	const step = { dimension: "day@month", value: "2026-09-01" };
	const spans = [{ column: "day", first: "2025-10-29", last: "2026-10-27" }];
	const offer = (filter, known = spans) => earlierPeriodOffer([filter], step, known);
	const moved = offer({ column: "day", operator: "last_month", value: "" });
	assert.deepEqual([moved.operator, moved.value, moved.text], ["last_n_months", "2", "Use Last 2 months"]);
	const fixed = offer({ column: "day", operator: "between", value: "2026-09-01", valueTo: "2026-09-30" });
	assert.deepEqual([fixed.value, fixed.valueTo, fixed.text], ["2026-08-01", "2026-09-30", "Add Aug 2026"]);
	assert.equal(offer({ column: "day", operator: "last_month", value: "" }, [{ column: "day", first: "2026-09-01", last: "2026-10-27" }]), null, "the table starts there");
	assert.equal(offer({ column: "region", operator: "equals", value: "West" }), null, "no filter on the date");
	assert.equal(earlierPeriodOffer([], { dimension: "region", value: "West" }, spans), null);
});

test("a comparison that is all dashes says why and what to do", () => {
	const change = [{ showAs: "normal" }, { showAs: "percentDiffFromPreviousColumn" }];
	const one = { columnFields: ["day@month"], columnLabels: ["Oct 2026"], step: { dimension: "day@month", value: "2026-10-01" } };
	assert.equal(nothingToCompareText(change, one), "The change from the previous column is blank: Oct 2026 is the only column. Widen the date filter to include the month before it");
	assert.equal(nothingToCompareText(change, { ...one, offered: true }), "The change from the previous column is blank: Oct 2026 is the only column");
	// firstrun (round 32): a search narrowed the rows, and the advice was to widen the filters.
	assert.match(nothingToCompareText(change, { ...one, narrowedBy: { search: true, filters: false } }), /only column\. Clear the search to show another$/);
	assert.match(nothingToCompareText(change, { ...one, narrowedBy: { search: true, filters: true } }), /Clear the search, or widen the date filter to include the month before it$/);
	assert.match(nothingToCompareText(change, { ...one, narrowedBy: { search: false, filters: false } }), /only column$/);
	assert.match(noBaseText({ fromRow: true, grandRow: true }), /^The grand total adds up every row/);
	assert.match(noBaseText({ totalColumn: true }), /^The total adds up every column/);
	assert.match(noBaseText({ fromRow: true, ruled: true }), /no previous row in this group .+ left it out$/);
	assert.match(nothingToCompareText(change, {}), /this pivot has no column field\. Add a date to Columns$/);
	assert.equal(nothingToCompareText(change, { ...one, columnLabels: ["Sep 2026", "Oct 2026"] }), "");
	assert.equal(nothingToCompareText([{ showAs: "normal" }], one), "");
	assert.match(nothingToCompareText([{ showAs: "percentDiffFromPreviousRow" }], { rowsCompared: false, leftOut: true }), /the Top N or value filter leaves out the row before/);
	assert.match(nothingToCompareText([{ showAs: "percentDiffFromPreviousRow" }], { rowsCompared: false }), /^The change from the previous row is blank/);
});

test("a table's last day is known from a date column's statistics too", () => {
	const span = spanOfStatistics("day", { minimum: "2025-10-28", maximum: "2026-10-27", distinct: 365 });
	assert.deepEqual(span, { column: "day", first: "2025-10-28", last: "2026-10-27" });
	noteTableSpan("stats-key", span);
	assert.deepEqual(knownTableSpans("stats-key"), [span]);
	assert.deepEqual(knownTableSpans("another"), []);
	assert.equal(coveredSpan(spanOfStatistics("day", { minimum: "2026-01-01", maximum: "2026-10-01", distinct: 10 })).last, "2026-10-31", "monthly figures cover their month");
	assert.equal(coveredSpan(spanOfStatistics("day", { minimum: "2026-01-01", maximum: "2026-10-01", distinct: 274 })).last, "2026-10-01");
	assert.equal(spanOfStatistics("day", { minimum: null, maximum: null }), null);
});

test("days past the data's end are offered as the last days that have data", () => {
	const spans = [{ column: "day", first: "2025-10-28", last: "2026-10-27" }];
	const today = new Date(2026, 11, 27);
	const offer = (operator, value) => latestPeriodOffers({ column: "day", operator, value }, spans, today).map(({ first, last, text }) => [first, last, text]);
	assert.deepEqual(offer("yesterday"), [["2026-10-27", "2026-10-27", "Use Oct 27, 2026, the latest day with data"]]);
	assert.deepEqual(offer("last_n_days", "7"), [["2026-10-21", "2026-10-27", "Use Oct 21 – Oct 27, 2026, the last 7 days with data"]]);
	assert.deepEqual(offer("last_n_days", "90"), [], "it keeps some days");
});

test("months inside the range with no rows are named", () => {
	const rows = ["2025-11-01", "2026-02-01", "2026-05-01", "2026-06-01"].map((month) => ({ "business_date@month": month }));
	const fields = ["business_date@month"];
	assert.equal(periodGapsText(fields, {}, { leaf: { rows } }), "No rows in Dec 2025, Jan 2026, Mar 2026 or Apr 2026");
	const kept = { kept: [{ column: "business_date", period: "month", first: "2026-04-01", last: "2026-09-30" }] };
	assert.equal(periodGapsText(fields, {}, { leaf: { rows: rows.slice(2) }, wholePeriods: kept }), "No rows in Apr, Jul, Aug or Sep 2026");
	assert.equal(periodGapsText(fields, { rowRule: { limit: 2 } }, { leaf: { rows } }), "", "a Top N leaves rows out itself");
	assert.equal(periodGapsText(fields, {}, { leaf: { rows, truncated: true } }), "");
	assert.equal(periodGapsText(fields, {}, { leaf: { rows: rows.slice(2) } }), "");
});

test("a filtered pivot still says where its data ends, unless a date filter cut it", () => {
	const spans = [{ column: "d", first: "2026-01-01", last: "2026-10-27" }];
	const result = { filtered: true, coverage: spans, conditions: [{ column: "shop", operator: "equals" }, { column: "d", operator: "on_or_after" }] };
	assert.deepEqual(endSpans(result, "k-end"), spans);
	assert.deepEqual(endSpans({ ...result, conditions: [{ column: "d", operator: "on_or_before" }] }, "k-end"), []);
});

test("monthly data ends with a month, said the same everywhere", () => {
	const spans = [{ column: "business_date", first: "2025-01-01", last: "2026-10-01", monthStarts: true }];
	assert.equal(dataEndsText(["business_date@month"], spans, "2026-12-30"), "Data ends with Oct 2026: there is no data for Nov or Dec 2026");
});
