// Partial periods: a pivot by week, month, quarter or year whose first or last
// period the data covers only in part (a week with three days of sales). The
// warehouse reports the first and last date of each such field under the
// pivot's filters (the grand total's spans); a period that starts before the
// first date or ends after the last is partial, and its comparisons mislead.
import { filterNeedsValue, relativeDateSpan } from "./filter-model.js";

const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const periodNames = { week: "week", month: "month", quarter: "quarter", year: "year" };
const dayMs = 86_400_000;

const dateOf = (text) => {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text ?? ""));
	return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// periodBounds is the first and last day (YYYY-MM-DD) of the period that
// starts on `start`: weeks start on Monday, as Snowflake's DATE_TRUNC does.
export function periodBounds(start, bucket) {
	const first = dateOf(start);
	if (first === null || !periodNames[bucket]) return null;
	const day = new Date(first);
	const year = day.getUTCFullYear();
	const month = day.getUTCMonth();
	let last;
	if (bucket === "week") last = first + 6 * dayMs;
	else if (bucket === "month") last = Date.UTC(year, month + 1, 0);
	else if (bucket === "quarter") last = Date.UTC(year, Math.floor(month / 3) * 3 + 3, 0);
	else last = Date.UTC(year, 12, 0);
	return { first: iso(first), last: iso(last) };
}

// coveredSpan is the days a span's data stands for. Dates that all fall on the
// first of a month are monthly figures, so the last one covers its whole month.
export function coveredSpan(span) {
	if (!span?.monthStarts || !span.last) return span;
	return { ...span, last: periodBounds(String(span.last).slice(0, 10), "month")?.last || span.last };
}

// Where a table's data ends is said the same way everywhere (the header, the
// bar over a pivot, an empty result, and in Go the emails and files): monthly
// figures end with a month ("Oct 2026"), and count as old from its last day;
// other dates end on a day. endDay is that month (YYYY-MM) or day, "" when
// not known.
export function endDay(span) {
	const last = String(span?.last || "").slice(0, 10);
	return span?.monthStarts ? last.slice(0, 7) : last;
}

export const shortDate = (text, withYear) => {
	const [year, month, day] = text.split("-").map(Number);
	return `${monthNames[month - 1]} ${day}${withYear ? `, ${year}` : ""}`;
};

// coveredSpans are the dates a pivot's periods are whole or partial by: those
// of the data under its date filters alone. The grand total's spans are only
// those of the rows found, which other filters or a search may leave thin.
export const coveredSpans = (result) => result?.coverage || result?.grandTotal?.spans || [];

// partialPeriod says whether the value of a bucketed field ("business_date@week")
// is a period the data covers only in part, given the reported spans:
// { text, covered, days } or null.
export function partialPeriod(value, dimension, spans) {
	const position = String(dimension || "").lastIndexOf("@");
	if (position <= 0) return null;
	const column = dimension.slice(0, position);
	const bucket = dimension.slice(position + 1).toLowerCase();
	const span = coveredSpan((spans || []).find((item) => item?.column === column));
	const bounds = periodBounds(value, bucket);
	if (!span?.first || !span?.last || !bounds) return null;
	if (span.first <= bounds.first && span.last >= bounds.last) return null;
	const from = span.first > bounds.first ? span.first : bounds.first;
	const to = span.last < bounds.last ? span.last : bounds.last;
	if (from > to) return null;
	const days = Math.round((dateOf(bounds.last) - dateOf(bounds.first)) / dayMs) + 1;
	const covered = Math.round((dateOf(to) - dateOf(from)) / dayMs) + 1;
	const range = from === to ? shortDate(from, true) : `${shortDate(from, from.slice(0, 4) !== to.slice(0, 4))} – ${shortDate(to, true)}`;
	return { covered, days, period: periodNames[bucket], range, text: `Partial ${periodNames[bucket]}: the data covers ${range} only (${covered} of ${days} days), so totals and comparisons for it are not like for like` };
}

// chartPartialNote is what a chart says of a category or series whose path
// holds a partial period, such as "Oct 2026 is a partial month: the data
// covers Oct 1 – Oct 27, 2026 only", or "" when it holds none.
export function chartPartialNote(steps, spans, labelOf = () => "") {
	const path = monthsWithYears(steps);
	const index = (path || []).findIndex((step) => partialPeriod(step.value, step.dimension, spans));
	if (index < 0) return "";
	const step = partialPeriod(path[index].value, path[index].dimension, spans);
	const label = labelOf(path.slice(index, index + 1));
	return `${label ? `${label} is a` : "A"} partial ${step.period}: the data covers ${step.range} only`;
}

// monthsWithYears reads a path that holds a date's month of year and its year
// (or quarter) as the one month they name: October beside 2025 is October
// 2025, partial or whole whatever the rest of the year is.
export function monthsWithYears(path) {
	let steps = path || [];
	for (const step of steps) {
		const column = /^(.+)@monthofyear$/.exec(step.dimension || "")?.[1];
		const month = column && /^\d{1,2}$/.exec(String(step.value ?? ""))?.[0];
		const beside = month && steps.find((other) => [`${column}@year`, `${column}@quarter`].includes(other.dimension) && dateOf(other.value) !== null);
		if (!beside) continue;
		const named = { ...step, dimension: `${column}@month`, value: `${String(beside.value).slice(0, 4)}-${month.padStart(2, "0")}-01` };
		steps = steps.filter((other) => other === step || ![`${column}@year`, `${column}@quarter`, `${column}@month`].includes(other.dimension)).map((other) => (other === step ? named : other));
	}
	return steps;
}

// crossesMonths says whether a pivot has a date's months of the year on one
// axis and its years on the other, so each cell is a month of its own.
export function crossesMonths(rows, columns) {
	const crosses = (one, other) => (one || []).some((field) => String(field).endsWith("@monthofyear") && (other || []).some((item) => [field.replace(/monthofyear$/, "year"), field.replace(/monthofyear$/, "quarter")].includes(item)));
	return crosses(rows, columns) || crosses(columns, rows);
}

// partialSteps are the partial periods among a pivot path's values.
export function partialSteps(path, spans) {
	return monthsWithYears(path).map((step) => partialPeriod(step.value, step.dimension, spans)).filter(Boolean);
}

// drawnPartials are the partial periods among the other periods a value was
// worked out from (the weeks of a moving average, last year's week, the week
// before), each once.
export function drawnPartials(lines, spans) {
	const seen = new Map();
	for (const line of lines || []) {
		for (const note of partialSteps(line?.path, spans)) if (!seen.has(note.range + note.period)) seen.set(note.range + note.period, note);
	}
	return [...seen.values()];
}

// drawnPartialText says which partial periods a value drew on: "Worked out
// from a partial week (Oct 26 – Oct 27, 2026: 2 of 7 days), so it is not like
// for like with values from whole weeks".
export function drawnPartialText(notes) {
	if (!notes.length) return "";
	const parts = notes.map((note) => `a partial ${note.period} (${note.range}: ${note.covered} of ${note.days} days)`);
	const periods = [...new Set(notes.map((note) => note.period))].join(" or ");
	return `Worked out from ${parts.join(" and ")}, so it is not like for like with values from whole ${periods}s`;
}

// periodStartOf is the first day of the period holding `date`, as Snowflake's
// DATE_TRUNC gives it (weeks start on Monday).
export function periodStartOf(date, bucket) {
	const ms = dateOf(date);
	if (ms === null || !periodNames[bucket]) return null;
	const day = new Date(ms);
	const year = day.getUTCFullYear();
	const month = day.getUTCMonth();
	if (bucket === "week") return iso(ms - ((day.getUTCDay() + 6) % 7) * dayMs);
	if (bucket === "month") return iso(Date.UTC(year, month, 1));
	if (bucket === "quarter") return iso(Date.UTC(year, Math.floor(month / 3) * 3, 1));
	return iso(Date.UTC(year, 0, 1));
}

// wholePeriodRange is the first and last day of the whole periods within a
// span: from the first period that starts on or after its first date to the
// last that ends on or before its last. null when no period is whole.
export function wholePeriodRange(reported, bucket) {
	const span = coveredSpan(reported);
	if (!span?.first || !span?.last || !periodNames[bucket]) return null;
	const firstStart = periodStartOf(span.first, bucket);
	const first = firstStart === span.first.slice(0, 10) ? firstStart : iso(dateOf(periodBounds(firstStart, bucket).last) + dayMs);
	const lastBounds = periodBounds(periodStartOf(span.last, bucket), bucket);
	const last = lastBounds.last === span.last.slice(0, 10) ? lastBounds.last : iso(dateOf(lastBounds.first) - dayMs);
	return first <= last ? { first, last } : null;
}

// wholePeriodFilters are the date filters that leave a pivot's partial periods
// out: for each date field grouped by week, month, quarter or year, its dates
// from the first whole period to the last. A date grouped two ways keeps the
// days whole in both. { filters, kept: [{ column, period, first, last }] },
// or { none: true } when a field has no whole period at all.
export function wholePeriodFilters(fields, spans) {
	const byColumn = new Map();
	for (const field of fields || []) {
		const position = String(field).lastIndexOf("@");
		if (position <= 0) continue;
		const column = field.slice(0, position);
		const bucket = field.slice(position + 1).toLowerCase();
		const span = (spans || []).find((item) => item?.column === column);
		if (!periodNames[bucket] || !span?.first) continue;
		const range = wholePeriodRange(span, bucket);
		if (!range) return { none: true, period: periodNames[bucket] };
		const known = byColumn.get(column);
		byColumn.set(column, known ? { ...known, first: range.first > known.first ? range.first : known.first, last: range.last < known.last ? range.last : known.last } : { column, period: periodNames[bucket], ...range });
	}
	const kept = [...byColumn.values()];
	if (kept.some((range) => range.first > range.last)) return { none: true, period: kept[0].period };
	return { kept, filters: kept.map(({ column, first, last }) => ({ column, operator: "between", value: first, valueTo: last, group: "whole-periods", groupLogic: "and" })) };
}

// wholePeriodText says what a pivot that leaves partial periods out covers:
// "whole weeks only, Oct 27, 2025 – Oct 18, 2026".
// dataRangeText is the first and last day the data has for each date field of
// a pivot ("Business date: Oct 1, 2025 – Oct 27, 2026"), so "last month" is
// read against where the data ends, not today's date.
export function dataRangeText(spans, labelOf) {
	return (spans || [])
		.filter((span) => /^\d{4}-\d{2}-\d{2}/.test(span?.first || "") && /^\d{4}-\d{2}-\d{2}/.test(span?.last || ""))
		.map((span) => `${labelOf(span.column)}: ${span.first.slice(0, 10) === span.last.slice(0, 10) ? shortDate(span.first, true) : `${shortDate(span.first, true)} – ${shortDate(span.last, true)}`}`)
		.join(" · ");
}

// periodName names one period by its first day: "Sep 2026", "Q3 2026",
// "2026", or "week of Sep 21, 2026".
export function periodName(start, bucket) {
	const [year, month] = String(start).split("-").map(Number);
	if (bucket === "month") return `${monthNames[month - 1]} ${year}`;
	if (bucket === "quarter") return `Q${Math.floor((month - 1) / 3) + 1} ${year}`;
	if (bucket === "year") return String(year);
	return `week of ${shortDate(String(start), true)}`;
}

// latestWholeText names the latest period the data covers in full, for the
// first field grouped by a period whose last period is partial: "latest whole
// month Sep 2026", so "last month" is read against the data. Empty when the
// last period is whole, or no period is.
export function latestWholeText(fields, spans) {
	for (const field of fields || []) {
		const position = String(field).lastIndexOf("@");
		if (position <= 0) continue;
		const column = field.slice(0, position);
		const bucket = field.slice(position + 1).toLowerCase();
		const span = coveredSpan((spans || []).find((item) => item?.column === column));
		if (!periodNames[bucket] || !span?.last) continue;
		const lastDay = String(span.last).slice(0, 10);
		if (periodBounds(periodStartOf(lastDay, bucket), bucket)?.last === lastDay) return "";
		const range = wholePeriodRange(span, bucket);
		if (!range) return "";
		// A week's name says "week of …" already: "latest whole week of Oct 19, 2026".
		const name = periodName(periodStartOf(range.last, bucket), bucket);
		return bucket === "week" ? `latest whole ${name}` : `latest whole ${periodNames[bucket]} ${name}`;
	}
	return "";
}

// tableEnds is, for each table (and as-of time), the dates each field covers
// when no search or filter narrows it, from the pivots that read it whole.
const tableEnds = new Map();
const maximumTableEnds = 100;

// tableSpans is the dates the table itself covers, for saying where its data
// ends. A pivot over a search or filters reads only the days they keep, and one
// with partial periods left out only the whole periods, so its own last day is
// not the table's: the whole table's dates are used when a pivot has read
// them, and otherwise nothing is claimed.
export function tableSpans(result, key) {
	if (!result) return [];
	const read = (result.wholePeriods?.dataSpans || coveredSpans(result)).filter((span) => span?.column);
	const known = tableEnds.get(key) || new Map();
	// One that has no date field of its own (Region alone, under Last month)
	// goes by what the others read.
	if (result.filtered && !read.length) return [...known.values()];
	if (result.filtered) return read.filter((span) => known.has(span.column)).map((span) => known.get(span.column));
	for (const span of read) known.set(span.column, span);
	tableEnds.delete(key);
	tableEnds.set(key, known);
	while (tableEnds.size > maximumTableEnds) tableEnds.delete(tableEnds.keys().next().value);
	return read;
}

// knownTableSpans are the dates a table is known to cover, without a pivot.
export const knownTableSpans = (key) => [...(tableEnds.get(key)?.values() || [])];

// noteTableSpan keeps the dates one field of a whole table covers.
export function noteTableSpan(key, span) {
	tableSpans({ grandTotal: { spans: [span] } }, key);
}

// spanOfStatistics reads the days a date column covers from its statistics
// over the whole table, or null. Dates that are all the first of a month are
// monthly figures (coveredSpan): both ends are, and there is no more than one
// date for each month between them.
export function spanOfStatistics(column, result) {
	const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? "")) ? String(value).slice(0, 10) : "");
	const first = day(result?.minimum);
	const last = day(result?.maximum);
	if (!first || !last) return null;
	const months = (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(first.slice(5, 7)) + 1;
	const monthStarts = first.endsWith("-01") && last.endsWith("-01") && Number(result.distinct) > 1 && Number(result.distinct) <= months;
	return { column, first, last, ...(monthStarts ? { monthStarts: true } : {}) };
}

// dataEndsText says plainly, for the first field grouped by week, month or
// quarter, that the data stops a whole period or more before today: "Data
// ends Oct 27, 2026: there is no data for Nov or Dec", so "last month" is not
// read as a month the table does not have. `today` is the local date
// (YYYY-MM-DD). Empty when the data reaches into the last whole period.
export function dataEndsText(fields, spans, today) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ""))) return "";
	for (const field of fields || []) {
		const position = String(field).lastIndexOf("@");
		if (position <= 0) continue;
		const column = field.slice(0, position);
		const bucket = field.slice(position + 1).toLowerCase();
		if (!["week", "month", "quarter"].includes(bucket)) continue;
		const span = coveredSpan((spans || []).find((item) => item?.column === column));
		const lastDay = String(span?.last || "").slice(0, 10);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay)) continue;
		// The periods after the data's last one, up to the one holding today.
		const missing = [];
		let start = iso(dateOf(periodBounds(periodStartOf(lastDay, bucket), bucket).last) + dayMs);
		while (start <= today && missing.length < 1000) {
			missing.push(start);
			start = iso(dateOf(periodBounds(start, bucket).last) + dayMs);
		}
		// Only a gap of a whole period: the first missing one is over by today.
		if (!missing.length || periodBounds(missing[0], bucket).last >= today) return "";
		const plural = `${periodNames[bucket]}s`;
		let names;
		if (missing.length > 3) names = `the ${missing.length} ${plural} after it`;
		else {
			names = periodList(missing, bucket);
		}
		return `Data ends ${span.monthStarts ? `with ${periodName(lastDay, "month")}` : shortDate(lastDay, true)}: there is no data for ${names}`;
	}
	return "";
}

// periodList names some periods: "Nov or Dec 2026", the year said once when
// they share it, and each with its own when they do not.
function periodList(starts, bucket) {
	const year = starts[0].slice(0, 4);
	const once = bucket === "month" && starts.every((each) => each.startsWith(year));
	const named = starts.map((each, at) => (once && at < starts.length - 1 ? monthNames[Number(each.slice(5, 7)) - 1] : periodName(each, bucket)));
	return named.length > 1 ? `${named.slice(0, -1).join(", ")} or ${named.at(-1)}` : named[0];
}

// periodGapsText names the whole months or quarters inside a pivot's range that
// have no rows at all, for the first field grouped by one: "No rows in Mar, Apr
// or Sep 2026". The range is the whole periods the pivot keeps, or else from
// the first period it shows to the last. "" when none are missing, or when the
// pivot may not show every period (a Top N or value filter, or a cut list).
export function periodGapsText(fields, pivot, result) {
	const rows = result?.leaf?.rows;
	if (!rows?.length || result.leaf.truncated || result.truncated || pivot?.rowRule) return "";
	for (const field of fields || []) {
		const position = String(field).lastIndexOf("@");
		const column = String(field).slice(0, position);
		const bucket = String(field).slice(position + 1).toLowerCase();
		if (position <= 0 || !["month", "quarter"].includes(bucket)) continue;
		const present = new Set(rows.map((row) => periodStartOf(String(row[field] ?? ""), bucket)).filter((start) => dateOf(start) !== null));
		if (!present.size) return "";
		const starts = [...present].sort();
		const kept = result.wholePeriods?.kept?.find((range) => range.column === column);
		const first = kept?.first ? periodStartOf(String(kept.first), bucket) : starts[0];
		const last = kept?.last ? periodStartOf(String(kept.last), bucket) : starts.at(-1);
		const missing = [];
		for (let start = first; start <= last && missing.length < 1000; start = iso(dateOf(periodBounds(start, bucket).last) + dayMs)) {
			if (!present.has(start)) missing.push(start);
		}
		if (!missing.length) return "";
		if (missing.length > 6) return `No rows in ${missing.length} of the ${periodNames[bucket]}s from ${periodName(first, bucket)} to ${periodName(last, bucket)}`;
		return `No rows in ${periodList(missing, bucket)}`;
	}
	return "";
}

// endSpans are the dates that say where the data ends: the table's own, or,
// for a filtered pivot no whole read has been made of, those of its rows under
// its date filters alone, where no date filter may have cut the end off.
export function endSpans(result, key) {
	const table = tableSpans(result, key);
	if (table.length || !result?.filtered) return table;
	const lowerOnly = ["after", "on_or_after", "is_not_blank"];
	return (result.wholePeriods?.dataSpans || coveredSpans(result))
		.filter((span) => span?.column && !(result.conditions || []).some((filter) => filter.column === span.column && !lowerOnly.includes(filter.operator)));
}

// relativePeriods is the period each relative condition counts in.
const relativePeriods = { this_week: "week", last_week: "week", last_n_weeks: "week", this_month: "month", last_month: "month", last_n_months: "month", this_quarter: "quarter", last_quarter: "quarter", this_year: "year", last_year: "year" };

// pairName names two periods that follow each other: "Aug and Sep 2026", "Dec
// 2025 and Jan 2026", "Q2 and Q3 2026", "the weeks of Oct 12 and Oct 19, 2026".
function pairName(first, second, bucket) {
	const sameYear = first.slice(0, 4) === second.slice(0, 4);
	if (bucket === "week") return `the weeks of ${shortDate(first, !sameYear)} and ${shortDate(second, true)}`;
	const name = periodName(first, bucket);
	return `${sameYear ? name.replace(` ${first.slice(0, 4)}`, "") : name} and ${periodName(second, bucket)}`;
}

// latestPeriodOffers are the periods to offer instead of a relative condition
// that reaches past the table's last day ("Last month" on data that ended in
// October): the latest whole one, the latest two, for a pivot that compares
// each with the one before, and the latest one, when the data stops part way
// through it. Each is { text, first, last }. By default only a condition whose
// dates all come after the data is replaced, as in an empty pivot; with
// `partial`, one that still keeps some days but fewer whole periods than it
// asks for ("Last 2 months" keeping Oct 1 – Oct 27). `grouped` says the pivot
// is by this date, so two periods stand side by side, and `compares` that a
// value is shown against the column or row before: the two then come first.
// Today, Yesterday and Last N days are offered as many days, to the last one.
// Empty when the condition is not the cause, or it is not known where the
// table's data ends.
export function latestPeriodOffers(filter, spans, today = new Date(), { partial = false, grouped = false, compares = false } = {}) {
	const operator = filter?.operator;
	const bucket = relativePeriods[operator];
	const span = coveredSpan((spans || []).find((item) => item?.column === filter?.column));
	const lastDay = String(span?.last || "").slice(0, 10);
	const asked = relativeDateSpan(operator, today, Number(filter?.value));
	const days = { today: 1, yesterday: 1, last_n_days: Number(filter?.value) }[operator];
	if (days && !partial && asked && /^\d{4}-\d{2}-\d{2}$/.test(lastDay) && iso(asked[0].getTime()) > lastDay) {
		const first = iso(dateOf(lastDay) - (days - 1) * dayMs);
		return [{ first, last: lastDay, text: days === 1 ? `Use ${shortDate(lastDay, true)}, the latest day with data` : `Use ${shortDate(first, first.slice(0, 4) !== lastDay.slice(0, 4))} – ${shortDate(lastDay, true)}, the last ${days} days with data` }];
	}
	if (!bucket || !asked || !/^\d{4}-\d{2}-\d{2}$/.test(lastDay)) return [];
	const [askedFrom, askedTo] = asked.map((day) => iso(day.getTime()));
	const empty = askedFrom > lastDay;
	// "This month" is part way through by nature: only past periods are short.
	const short = !empty && askedTo > lastDay && operator.startsWith("last_");
	if (partial ? !short : !empty) return [];
	const count = filterNeedsValue(operator) ? Number(filter.value) : 1;
	const periods = `${periodNames[bucket]}s`;
	const offers = [];
	const whole = wholePeriodRange(span, bucket);
	const latest = whole ? periodStartOf(whole.last, bucket) : "";
	const before = (start) => periodStartOf(iso(dateOf(start) - dayMs), bucket);
	const pair = (first) => ({ first, last: whole.last, text: `Use ${pairName(first, latest, bucket)}, the latest two whole ${periods}` });
	if (whole) {
		let first = latest;
		let kept = 1;
		for (; kept < count && first > whole.first; kept += 1) first = before(first);
		if (kept === 1) offers.push({ first, last: whole.last, text: `Use ${periodName(latest, bucket)}, the latest whole ${periodNames[bucket]}` });
		else if (kept === 2) offers.push(pair(first));
		else offers.push({ first, last: whole.last, text: `Use the latest ${kept} whole ${periods}, ${periodName(first, bucket)} – ${periodName(latest, bucket)}` });
		if (count === 1 && grouped && latest > whole.first) offers[compares ? "unshift" : "push"](pair(before(latest)));
	}
	const start = periodStartOf(lastDay, bucket);
	const end = periodBounds(start, bucket).last;
	if (empty && count === 1 && end !== lastDay) offers.push({ first: start, last: end, text: `Use ${periodName(start, bucket)}, which has data up to ${shortDate(lastDay)}` });
	return offers;
}

// earlierPeriodOffer is for a pivot whose filter keeps one period of a date
// field (`step`, a column's or row's { dimension, value }) while a value
// compares each period with the one before: the filter that also keeps the one
// before it, as { filter, text, … }. "Last month" becomes "Last 2 months",
// which still moves on by itself; fixed dates start a period earlier. null
// when no filter is what keeps it to one, or the table starts after it.
export function earlierPeriodOffer(filters, step, spans) {
	const position = String(step?.dimension || "").lastIndexOf("@");
	const column = String(step?.dimension || "").slice(0, position);
	const bucket = String(step?.dimension || "").slice(position + 1).toLowerCase();
	const bounds = position > 0 ? periodBounds(step.value, bucket) : null;
	if (!bounds) return null;
	const start = periodStartOf(iso(dateOf(bounds.first) - dayMs), bucket);
	const span = (spans || []).find((item) => item?.column === column);
	if (span?.first && String(span.first).slice(0, 10) > periodBounds(start, bucket).last) return null;
	const own = (filters || []).filter((filter) => filter.column === column);
	if (own.length !== 1) return null;
	const [filter] = own;
	const rolling = { week: "last_n_weeks", month: "last_n_months" }[bucket];
	if (rolling && (filter.operator === `last_${bucket}` || (filter.operator === rolling && Number(filter.value) === 1))) {
		return { filter, operator: rolling, value: "2", text: `Use Last 2 ${bucket}s` };
	}
	if (filter.operator === "between" && String(filter.value) > start && String(filter.valueTo) >= bounds.first) {
		return { filter, operator: "between", value: start, valueTo: filter.valueTo, text: `Add ${bucket === "week" ? "the " : ""}${periodName(start, bucket)}` };
	}
	return null;
}

// noBaseText says why one change from the previous row or column is a dash: a
// total adds up the periods, so it has none before it; the first has none
// either. `ruled` is a Top N or value filter, which may have left it out.
export function noBaseText({ fromRow = false, grandRow = false, totalColumn = false, ruled = false } = {}) {
	if (fromRow && grandRow) return "The grand total adds up every row, so there is no row before it to compare with";
	if (!fromRow && totalColumn) return "The total adds up every column, so there is no column before it to compare with";
	if (fromRow) return `There is no previous row in this group to compare with${ruled ? ", or the pivot's Top N or value filter left it out" : ""}`;
	return "There is no previous column to compare with";
}

// nothingToCompareText says why every change from the previous column (or
// row) of a pivot is a dash, and what to do about it; "" when some value has
// one to compare with. `columnLabels` are the columns shown, `step` the only
// one's innermost field and value, `rowsCompared` whether any row has one
// before it. `narrowedBy` says whether a search, or filters, narrow the rows:
// what is advised is to let go of what does.
export function nothingToCompareText(measures, { columnFields = [], columnLabels = [], step = null, rowsCompared = true, leftOut = false, offered = false, narrowedBy = { search: false, filters: true } } = {}) {
	const wider = (what) => {
		if (offered || !(narrowedBy.search || narrowedBy.filters)) return "";
		if (!narrowedBy.filters) return ". Clear the search to show another";
		return narrowedBy.search ? `. Clear the search, or ${what}` : `. ${what[0].toUpperCase()}${what.slice(1)}`;
	};
	const compares = (kind) => (measures || []).some((measure) => String(measure?.showAs || "").endsWith(kind));
	if (compares("PreviousColumn") && columnLabels.length < 2) {
		if (!columnFields.length) return "The change from the previous column is blank: this pivot has no column field. Add a date to Columns";
		if (!columnLabels.length) return "";
		const bucket = String(step?.dimension || "").split("@")[1];
		const way = wider(periodNames[bucket] ? `widen the date filter to include the ${periodNames[bucket]} before it` : "widen the filters to show another");
		return `The change from the previous column is blank: ${columnLabels[0]} is the only column${way}`;
	}
	if (compares("PreviousRow") && !rowsCompared && leftOut) return "The change from the previous row is blank: the Top N or value filter leaves out the row before each one shown";
	if (compares("PreviousRow") && !rowsCompared) return `The change from the previous row is blank: no row has one before it in its group${wider("widen the filters to show another")}`;
	return "";
}

export function wholePeriodText(kept) {
	return (kept || []).map((range) => `whole ${range.period}s only, ${shortDate(range.first, true)} – ${shortDate(range.last, true)}`).join("; ");
}
