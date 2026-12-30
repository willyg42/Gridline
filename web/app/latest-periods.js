// The latest whole periods: a pivot that leaves partial periods out can keep
// only the latest one the data covers in full, or the latest few (this month's
// and the one before, for a comparison). They are counted back from where the
// data ends, not from today, and worked out from the dates the pivot has read
// already, each time it is built, so a late feed never empties the report.
import { coveredSpan, periodBounds, periodName, periodStartOf, shortDate, wholePeriodFilters, wholePeriodText } from "./partial-periods.js";

// The most periods to keep; the server has the same limit (MaximumLatestPeriods).
export const maximumLatestPeriods = 120;

const lengths = { week: 1, month: 2, quarter: 3, year: 4 };
const words = ["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countWord = (count) => words[count] || String(count);

// cleanLatestPeriods is a number of periods to keep as typed or saved, or 0
// (keep them all) for anything else.
export function cleanLatestPeriods(value) {
	const count = typeof value === "string" && !value.trim() ? Number.NaN : Number(value);
	return Number.isInteger(count) && count >= 1 ? Math.min(count, maximumLatestPeriods) : 0;
}

const parts = (field) => {
	const position = String(field).lastIndexOf("@");
	return position > 0 ? { column: field.slice(0, position), bucket: field.slice(position + 1).toLowerCase() } : { column: field, bucket: "" };
};

// leavesOutPartials says whether a pivot leaves partial periods out: it is set
// to, and a date is grouped by week, month, quarter or year. The setting is
// kept while there is none, for when the date comes back.
export const leavesOutPartials = (pivot) => pivot?.wholePeriods === true && [...(pivot.rows || []), ...(pivot.columns || [])].some((field) => lengths[parts(field).bucket]);

// dayBefore is the day before a date (YYYY-MM-DD).
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

// latestPeriodFilters is wholePeriodFilters with only the latest `latest`
// whole periods kept (0 keeps them all). A date grouped two ways (year, then
// month) is counted by its shortest period, and only that one must be whole:
// the latest two months are two months of a year that is not over.
export function latestPeriodFilters(fields, spans, latest = 0) {
	if (!latest) return wholePeriodFilters(fields, spans);
	const shortest = new Map();
	for (const { column, bucket } of (fields || []).map(parts)) {
		if (lengths[bucket] && !(lengths[shortest.get(column)] <= lengths[bucket])) shortest.set(column, bucket);
	}
	const whole = wholePeriodFilters((fields || []).filter((field) => shortest.get(parts(field).column) === parts(field).bucket), spans);
	if (whole.none) return whole;
	const kept = whole.kept.map((range) => {
		let first = periodStartOf(range.last, range.period);
		let count = 1;
		for (; count < latest && first > range.first; count += 1) first = periodStartOf(dayBefore(first), range.period);
		return { ...range, first, latest: count, asked: latest };
	});
	return { kept, filters: whole.filters.map((filter, index) => ({ ...filter, value: kept[index].first })) };
}

// periodNames are a range's periods by name, first to last.
function periodNames({ first, last, period }) {
	const names = [];
	for (let start = periodStartOf(last, period); start >= first; start = periodStartOf(dayBefore(start), period)) names.unshift(periodName(start, period));
	return names;
}

// namedPeriods lists up to three periods ("Aug and Sep 2026", "the weeks of
// Oct 12 and Oct 19, 2026") and names the ends of a longer run.
function namedPeriods(range) {
	let names = periodNames(range);
	const week = range.period === "week" && names.length > 1;
	if (week) names = names.map((name) => name.replace(/^week of /, ""));
	// The year is said once when they share it.
	const year = /,? \d{4}$/;
	const shared = range.period !== "year" && names.every((name) => name.slice(-4) === names[0].slice(-4));
	const short = names.map((name, index) => (shared && index < names.length - 1 ? name.replace(year, "") : name));
	const text = short.length === 1 ? short[0] : short.length > 3 ? `${short[0]} – ${short.at(-1)}` : `${short.slice(0, -1).join(", ")} and ${short.at(-1)}`;
	return `${week ? "weeks of " : ""}${text}`;
}

// keptPeriodsText says which periods a pivot without partial ones covers:
// "Aug and Sep 2026, the latest two whole months" when only the latest are
// kept, else "whole months only, Nov 1, 2025 – Sep 30, 2026".
export function keptPeriodsText(kept) {
	return (kept || []).map((range) => {
		if (!range.latest) return wholePeriodText([range]);
		const which = range.latest < range.asked
			? (range.latest === 1 ? `the only whole ${range.period} there is` : `the only ${countWord(range.latest)} whole ${range.period}s there are`)
			: range.latest === 1 ? `the latest whole ${range.period}` : `the latest ${countWord(range.latest)} whole ${range.period}s`;
		return `${namedPeriods(range)}, ${which}`;
	}).join("; ");
}

// leftOutLatestText names the period left out because the data ends part way
// through it ("Oct 2026 is left out, as it is covered only to Oct 27, 2026"),
// so the last period shown is not taken for the latest there is. "" when the
// data ends with a period.
export function leftOutLatestText(whole) {
	return (whole?.kept || []).map((range) => {
		const span = coveredSpan((whole.dataSpans || []).find((item) => item?.column === range.column));
		const end = String(span?.last || "").slice(0, 10);
		const start = periodStartOf(end, range.period);
		if (!start || start <= range.last || periodBounds(start, range.period).last <= end) return "";
		const name = periodName(start, range.period);
		return `${range.period === "week" ? `the ${name}` : name} is left out, as it is covered only to ${shortDate(end, true)}`;
	}).filter(Boolean).join("; ");
}

// latestPeriodsNote is what a scheduled pivot's file note adds.
export const latestPeriodsNote = (latest) => (latest ? `Only the latest ${latest === 1 ? "whole period" : `${countWord(latest)} whole periods`} in the data ${latest === 1 ? "is" : "are"} kept, worked out again on each run.` : "");

// registerLatestPeriods wires the panel's box: how many of the latest whole
// periods to keep, blank for all. `draftOf` gives the panel's draft and
// `changed` says it changed. It needs partial periods left out, so choosing a
// number turns that on, and `turnedOn` says so.
export function registerLatestPeriods(input, draftOf, changed, turnedOn = () => {}) {
	input?.addEventListener("change", () => {
		const draft = draftOf();
		if (!draft) return;
		const latest = cleanLatestPeriods(input.value);
		const turning = Boolean(latest) && draft.wholePeriods !== true;
		if (turning) draft.wholePeriods = true;
		if (latest) draft.latestPeriods = latest;
		else delete draft.latestPeriods;
		input.value = latest ? String(latest) : "";
		changed();
		if (turning) turnedOn();
	});
}
