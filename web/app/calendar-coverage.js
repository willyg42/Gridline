// How evenly a pivot's dates cover the days of the week or the months of the
// year. A year from one Tuesday to the next holds 53 Tuesdays and 52 of every
// other day; fourteen months hold two Octobers. A total by day of week or month of
// year then compares unequal amounts of time, and the pivot says so. Worked
// out from the first and last dates the pivot's grand total already reports.
import { splitDimension } from "./field-keys.js";
import { coveredSpan } from "./partial-periods.js";

const dayMs = 86_400_000;
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const monthsOfYear = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const dateOf = (text) => {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text ?? ""));
	return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};

// weekdayCounts is how many of each day of the week, Monday first, there are
// from one date to another, both included.
export function weekdayCounts(first, last) {
	const [from, to] = [dateOf(first), dateOf(last)];
	if (from === null || to === null || from > to) return null;
	const days = Math.round((to - from) / dayMs) + 1;
	const starts = (new Date(from).getUTCDay() + 6) % 7;
	return weekdays.map((_, day) => Math.floor(days / 7) + ((day - starts + 7) % 7 < days % 7 ? 1 : 0));
}

// monthCoverage is, for each month of the year, the days covered from one
// date to another and how many whole months they make up: 31 days of October
// are one October, whichever years they fall in.
export function monthCoverage(first, last) {
	const [from, to] = [dateOf(first), dateOf(last)];
	if (from === null || to === null || from > to) return null;
	const months = monthsOfYear.map(() => ({ days: 0, months: 0 }));
	const start = new Date(from);
	for (let year = start.getUTCFullYear(), month = start.getUTCMonth(); Date.UTC(year, month, 1) <= to; month += 1) {
		if (month === 12) [year, month] = [year + 1, 0];
		const [begins, ends] = [Date.UTC(year, month, 1), Date.UTC(year, month + 1, 0)];
		if (begins > to) break;
		const covered = Math.round((Math.min(ends, to) - Math.max(begins, from)) / dayMs) + 1;
		months[month].days += covered;
		months[month].months += covered / (Math.round((ends - begins) / dayMs) + 1);
	}
	return months;
}

const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
const plural = (days) => (days === 1 ? "1 day" : `${days} days`);

function weekdayText(span) {
	// Monthly figures stand on the first of each month, on whatever day it is.
	if (span.monthStarts) return "";
	const counts = weekdayCounts(span.first, span.last);
	if (!counts) return "";
	const [least, most] = [Math.min(...counts), Math.max(...counts)];
	// One more of a day among more than a hundred is under one percent.
	if (most === least || most - least < least * .01) return "";
	const [more, fewer] = [most, least].map((count) => weekdays.filter((_, day) => counts[day] === count));
	if (least === 0) return `the dates hold no ${listed(fewer)}`;
	// The fewer names are the ones listed: "53 Tuesdays but 52 of every other day".
	const [named, count, rest] = more.length <= fewer.length ? [more, most, least] : [fewer, least, most];
	return `the dates hold ${count} ${listed(named.map((name) => (count === 1 ? name : `${name}s`)))} but ${rest} of every other day`;
}

function monthText(span) {
	const { first, last } = coveredSpan(span);
	const coverage = monthCoverage(first, last);
	// A month the dates do not reach has no row to mislead.
	const covered = coverage?.map((month, index) => ({ ...month, name: monthsOfYear[index] })).filter((month) => month.days > 0) || [];
	if (covered.length < 2) return "";
	const most = covered.reduce((best, month) => (month.months > best.months ? month : best));
	const least = covered.reduce((best, month) => (month.months < best.months ? month : best));
	// 28 days of February against 31 of January is only the calendar's own difference.
	if (least.months > most.months * .97) return "";
	return `the dates cover ${plural(most.days)} of ${most.name} but ${plural(least.days)} of ${least.name}`;
}

// Conditions that keep one run of days; any other (not on a date, a day of the
// week, a month of the year) leaves holes the first and last dates do not show.
const keepsOneRun = /^(equals|after|on_or_after|before|on_or_before|between|today|yesterday|(this|last)_\w+|year_to_date|is_not_blank)$/;

// addsUp says whether a value is a total that grows with the days it covers: a
// sum or a count, not an average, a ratio or a balance read on one date.
const addsUp = (measure) => ["sum", "count"].includes(measure?.function) && !measure.timeRule && !measure.denominator;

// coverageAdvice follows it in the pivot's banner.
export const coverageAdvice = ", so totals are not like for like; Average per date (Across dates, in the value's settings) compares them evenly";

// calendarCoverageText says what is unequal about a pivot (or chart) by day of
// week or month of year, or "" when it compares like with like. `fields` are
// its row and column fields, `measures` the values shown, and `filters` the
// conditions its rows were read under. A month of year beside its years is
// judged a month at a time instead (monthsWithYears in partial-periods.js).
export function calendarCoverageText({ fields = [], measures = [], filters = [], spans = [] }) {
	if (!measures.some(addsUp)) return "";
	const dimensions = fields.map(splitDimension);
	for (const { column, bucket } of dimensions) {
		if (bucket !== "weekday" && bucket !== "monthofyear") continue;
		if (filters.some((filter) => filter?.column === column && (!keepsOneRun.test(filter.operator) || filter.groupLogic === "or"))) continue;
		const beside = dimensions.filter((item) => item.column === column && item.bucket !== bucket).map((item) => item.bucket);
		const span = spans.find((item) => item?.column === column);
		if (!span?.first || !span.last) continue;
		let text = "";
		if (bucket === "weekday" && (beside.includes("month") || beside.includes("monthofyear") && beside.includes("year"))) text = "a month holds four or five of each day of the week";
		else if (bucket === "weekday") text = beside.includes("week") ? "" : weekdayText(span);
		else if (!beside.some((other) => ["month", "quarter", "year"].includes(other))) text = monthText(span);
		if (text) return text;
	}
	return "";
}
