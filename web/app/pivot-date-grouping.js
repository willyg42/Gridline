// How a date field is grouped when it is added to a pivot and no grouping was
// chosen for it: by month over a long span, as a spreadsheet groups a date by
// itself, and by exact date over a short one. The span is what is already
// known: the dates a pivot or statistics read from the whole table, the date
// filters, or the rows on screen. Nothing is read to decide. Pure.
import { relativeDateSpan } from "./filter-model.js";

const dayMs = 86_400_000;
// Up to two months of days is a list a person can read.
const mostExactDays = 62;
// Past twenty years, months are too many rows as well.
const mostMonthDays = 20 * 366;

const dayOf = (value) => {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
	return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};

// spanOfRows is the first and last date of a column among rows, or null.
function spanOfRows(column, rows) {
	let [first, last] = [Infinity, -Infinity];
	for (const row of rows || []) {
		const day = dayOf(row?.[column]);
		if (day === null) continue;
		first = Math.min(first, day);
		last = Math.max(last, day);
	}
	return first <= last ? { first, last } : null;
}

// filterRange is the dates the conditions on a column leave: an end that no
// condition sets is open.
function filterRange(column, filters, today) {
	const range = { first: -Infinity, last: Infinity };
	for (const filter of filters || []) {
		if (filter?.column !== column || filter.groupLogic === "or") continue;
		const relative = relativeDateSpan(filter.operator, today, Number(filter.value));
		const [from, to] = [dayOf(filter.value), dayOf(filter.valueTo)];
		let [first, last] = [null, null];
		if (relative) [first, last] = relative.map((day) => day.getTime());
		else if (filter.operator === "between") [first, last] = [from, to];
		else if (filter.operator === "equals") [first, last] = [from, from];
		else if (["after", "on_or_after"].includes(filter.operator)) first = from;
		else if (["before", "on_or_before"].includes(filter.operator)) last = from;
		if (first !== null) range.first = Math.max(range.first, first);
		if (last !== null) range.last = Math.min(range.last, last);
	}
	return range;
}

// suggestedDateBucket is the grouping for a date column added to a pivot:
// "month", "year" for a very long span, or "" (exact dates) for a short span
// or one that is not known. `spans` are the dates the table is known to
// cover, `filters` those the pivot reads under, and `rows` the rows on screen,
// which say the span is at least as long as theirs.
export function suggestedDateBucket(column, { spans = [], filters = [], rows = [], today = new Date() } = {}) {
	const range = filterRange(column, filters, today);
	const table = (spans || []).find((span) => span?.column === column);
	const read = table && dayOf(table.first) !== null && dayOf(table.last) !== null ? { first: dayOf(table.first), last: dayOf(table.last) } : spanOfRows(column, rows);
	let first = Math.max(range.first, read?.first ?? -Infinity);
	let last = Math.min(range.last, read?.last ?? Infinity);
	// The rows on screen are only some of those a closed range keeps.
	if (!table && Number.isFinite(range.first) && Number.isFinite(range.last)) ({ first, last } = range);
	if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return "";
	const days = Math.round((last - first) / dayMs) + 1;
	if (days <= mostExactDays) return "";
	return days > mostMonthDays ? "year" : "month";
}
