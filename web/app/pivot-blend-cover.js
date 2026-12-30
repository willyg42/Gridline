// A date filter can start or end inside a month, and a table by month (a
// target) has one figure for it, dated its first day. Read under that filter
// as it is, the month's target would be left out while its sales are not. So
// the months the filter cuts are read whole and their Sum or Count is shared
// by the days the filter covers, in the cells and in every total; a value that
// does not add up over days is blank there. A file does the same
// (internal/model/date_cover.go, internal/server/pivot_compare_cover.go).
// Pure functions.

import { relativeDateSpan } from "./filter-model.js";
import { isHidden } from "./globals.js";

const dayMs = 86400000;
const iso = (time) => new Date(time).toISOString().slice(0, 10);
const timeOf = (text) => (/^\d{4}-\d{2}-\d{2}/.test(String(text ?? "").trim()) ? Date.parse(`${String(text).trim().slice(0, 10)}T00:00:00Z`) : Number.NaN);
const yearBefore = (time) => { const day = new Date(time); return Date.UTC(day.getUTCFullYear() - 1, day.getUTCMonth(), 1); };
const monthStart = (time) => { const day = new Date(time); return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1); };
const monthEnd = (time) => { const day = new Date(time); return Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0); };
const names = {
	on_weekday: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
	in_month: ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"],
};
const calendarNumber = (operator, value) => {
	const name = String(value ?? "").trim().toLowerCase();
	return names[operator].findIndex((full) => full === name || full.slice(0, 3) === name) + 1;
};
const groupOf = (filter) => String(filter.group || "").trim() || "group-1";
const isOr = (filter) => String(filter.groupLogic || "").trim().toLowerCase() === "or";

// readFilter reads a date filter's days, or gives null for one that is not a date's.
function readFilter(filter, today) {
	const { operator } = filter;
	if (operator === "is_blank" || operator === "is_not_blank") return { filter };
	if (names[operator]) {
		const number = calendarNumber(operator, filter.value);
		return number ? { filter, number } : null;
	}
	if (["equals", "not_equals", "after", "on_or_after", "before", "on_or_before"].includes(operator)) {
		const first = timeOf(filter.value);
		return Number.isFinite(first) ? { filter, first, last: first } : null;
	}
	if (operator === "between" || operator === "not_between") {
		const [first, last] = [timeOf(filter.value), timeOf(filter.valueTo)];
		return Number.isFinite(first) && Number.isFinite(last) ? { filter, first, last } : null;
	}
	const span = relativeDateSpan(operator, today, Number(filter.value));
	return span ? { filter, first: span[0].getTime(), last: span[1].getTime(), spans: true } : null;
}

function keeps({ filter, first, last, number }, time) {
	switch (filter.operator) {
		case "is_blank": return false;
		case "is_not_blank": return true;
		case "on_weekday": return ((new Date(time).getUTCDay() + 6) % 7) + 1 === number;
		case "in_month": return new Date(time).getUTCMonth() + 1 === number;
		case "not_equals":
		case "not_between": return time < first || time > last;
		case "after": return time > first;
		case "on_or_after": return time >= first;
		case "before": return time < first;
		case "on_or_before": return time <= first;
		default: return time >= first && time <= last;
	}
}

// widened is the filter that keeps every month a filter keeps a day of, or
// null when that is all of them.
function widened({ filter, first, last, spans }) {
	const { operator, value = "", valueTo } = filter;
	const asItIs = { operator, value, ...(valueTo ? { valueTo } : {}) };
	switch (operator) {
		case "is_blank":
		case "is_not_blank":
		case "in_month": return asItIs;
		case "on_weekday":
		case "not_equals": return null;
		case "after": return { operator: "on_or_after", value: iso(monthStart(first + dayMs)) };
		case "on_or_after": return { operator, value: iso(monthStart(first)) };
		case "before": return { operator: "on_or_before", value: iso(monthEnd(first - dayMs)) };
		case "on_or_before": return { operator, value: iso(monthEnd(first)) };
		case "not_between": {
			// Only the months wholly inside the range are left out.
			const from = monthStart(first) === first ? first : monthEnd(first) + dayMs;
			const to = monthEnd(last) === last ? last : monthStart(last) - dayMs;
			return from < to ? { operator, value: iso(from), valueTo: iso(to) } : null;
		}
		default:
	}
	// Whole months already (Last month): the warehouse counts them itself.
	if (spans && monthStart(first) === first && monthEnd(last) === last) return asItIs;
	return { operator: "between", value: iso(monthStart(first)), valueTo: iso(monthEnd(last)) };
}

const groupsKeep = (groups, test) => groups.every((group) => (group.or ? group.filters.some(test) : group.filters.every(test)));

// dateCover is which days a pivot's filters on the column `own` keep, for the
// column `other` of the table it is compared with; `has` says which other
// columns that table has. null when no filter cuts a month.
//
// data is the first and last date of the whole of the pivot's table
// ({ first, last, monthStarts }): the month it starts or ends in is cut too,
// so a filter with no end keeps the same share as one that ends where the data
// does.
//
// cut are the months ("2026-09") kept in part, and every says all are (a
// filter on the day of the week). mixed says the date is joined by OR to
// another column, so no figure can be shared. widened are the filters that
// read whole months. share gives a month's covered days, of how many.
export function dateCover(request, own, other, has = () => true, today = new Date(), data = null) {
	const all = [...(request?.filters || []), ...(request?.pivotFilters || []).map((filter) => ({ ...filter, group: `pivot:${groupOf(filter)}` }))];
	const byName = new Map();
	for (const filter of all) {
		const name = groupOf(filter);
		if (!byName.has(name)) byName.set(name, { name, or: isOr(filter), mixed: false, lacking: false, filters: [] });
		const group = byName.get(name);
		if (filter.column !== own) {
			// Joined by AND, another column's filter says nothing of the days.
			group.mixed ||= group.or;
			group.lacking ||= group.or && !has(filter.column);
			continue;
		}
		const read = readFilter(filter, today);
		if (!read) return null;
		group.filters.push(read);
	}
	// A group with a column the other table lacks does not reach it at all.
	const reaching = [...byName.values()].filter((group) => group.filters.length && !group.lacking);
	// Joined by OR to a column that table has too, a date that cuts no month
	// narrows it as it is; one that does cannot be taken apart from it.
	const mixed = reaching.some((group) => group.mixed && cutsOf([group]).any);
	const groups = reaching.filter((group) => !group.mixed);
	// Monthly figures are dated by the first of their month, and stand for all of it.
	const [dataFirst, dataLast] = data?.monthStarts ? [Number.NaN, Number.NaN] : [timeOf(data?.first), timeOf(data?.last)];
	const outsideData = (time) => (time > dataLast && time <= monthEnd(dataLast)) || (time < dataFirst && time >= monthStart(dataFirst));
	const filtered = (time) => groupsKeep(groups, (filter) => keeps(filter, time));
	const covers = (time) => !outsideData(time) && filtered(time);
	const { cut, every, any } = cutsOf(groups, covers, [dataFirst, dataLast].filter(Number.isFinite).map((time) => iso(time).slice(0, 7)));
	if (!any && !mixed) return null;
	const wide = groups.flatMap((group) => {
		const filters = group.filters.map(widened);
		// Joined by OR to every month, the others narrow nothing.
		if (group.or && filters.includes(null)) return [];
		return filters.filter(Boolean).map((filter) => ({ column: other, ...filter, group: `whole-months:${group.name}`, groupLogic: group.or ? "or" : "and" }));
	});
	const shares = new Map();
	const share = (month) => {
		if (!shares.has(month)) shares.set(month, shareOf(covers, month));
		return shares.get(month);
	};
	return { own, other, cut, every, mixed, widened: wide, share, covers, filtered, outsideData, dataFirst, dataLast, filters: groups.length > 0 };
}

function shareOf(covers, month) {
	const first = timeOf(`${month}-01`);
	if (!Number.isFinite(first)) return { covered: 0, days: 0 };
	let covered = 0, days = 0;
	for (let time = first; time <= monthEnd(first); time += dayMs) {
		days += 1;
		if (covers(time)) covered += 1;
	}
	return { covered, days };
}

function cutsOf(groups, covers = (time) => groupsKeep(groups, (filter) => keeps(filter, time)), dataMonths = []) {
	const filters = groups.flatMap((group) => group.filters);
	const every = filters.some(({ filter }) => filter.operator === "on_weekday");
	const months = [...new Set([...dataMonths, ...filters.flatMap(({ first, last }) => (first === undefined ? [] : [iso(first).slice(0, 7), iso(last).slice(0, 7)]))])].sort();
	// A month that the whole-month filters leave out is not read at all.
	const reads = (month) => groupsKeep(groups, (read) => {
		const wide = widened(read);
		return !wide || keeps(read.spans && wide.operator === read.filter.operator ? read : readFilter(wide, new Date()), timeOf(`${month}-01`));
	});
	const cut = months.filter((month) => {
		const { covered, days } = shareOf(covers, month);
		return covered < days && reads(month);
	});
	return { cut, every, any: every || cut.length > 0 };
}

// underCover is a request to the compared table with its months read whole:
// its own date filters make way, but for those joined by OR to another column's.
export function underCover(asked, cover) {
	if (cover.mixed || !cover.filters) return asked;
	const without = (filters = []) => {
		const tied = new Set(filters.filter((filter) => isOr(filter) && filter.column !== cover.other).map(groupOf));
		return filters.filter((filter) => filter.column !== cover.other || tied.has(groupOf(filter)));
	};
	const { pivotFilters, ...rest } = asked;
	const kept = without(pivotFilters);
	return { ...rest, filters: [...without(asked.filters), ...cover.widened], ...(kept.length ? { pivotFilters: kept } : {}) };
}

// probeRequest reads the compared table's dates in the cut months and the year
// before them: a table by day has several in one of these, and one by quarter
// or year has its dates months apart.
export function probeRequest(asked, cover) {
	const filters = cover.every || !cover.cut.length ? [] : [{ column: cover.other, operator: "between", value: iso(yearBefore(timeOf(`${cover.cut[0]}-01`))), valueTo: iso(monthEnd(timeOf(`${cover.cut.at(-1)}-01`))) }];
	return { source: asked.source, filters, rows: [`${cover.other}@day`], columns: [], measures: [{ function: "count" }], limit: 100 };
}

// byMonth is whether dates are those of a table by month: at most one a month,
// and, with more than one month, some a month apart (a figure for a quarter or
// a year cannot be shared by one month's days).
export function byMonth(dates) {
	const seen = new Map();
	for (const date of dates.map((value) => String(value ?? "").slice(0, 10)).filter((text) => text.length === 10)) {
		const month = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
		if (seen.has(month) && seen.get(month) !== date) return false;
		seen.set(month, date);
	}
	return seen.size === 1 || [...seen.keys()].some((month) => seen.has(month + 1));
}

// The most fields a pivot has: one with them all has no room for the month
// its cells are shared by.
const maximumFields = 6;

// byItsMonth is whether a request's cells are by the compared table's month.
export const byItsMonth = (asked, cover) => [...(asked.rows || []), ...(asked.columns || [])].includes(`${cover.other}@month`);

// cutMonthsRequest reads the cells of `asked` in the cut months, by month too;
// null when they have no room for it.
export function cutMonthsRequest(asked, cover, limit) {
	const month = `${cover.other}@month`;
	const { rows = [], columns = [] } = asked;
	const has = byItsMonth(asked, cover);
	if (cover.mixed || (!has && rows.length + columns.length >= maximumFields)) return null;
	const cut = cover.every || cover.cut.length > 12 ? [] : cover.cut.map((each) => ({ column: cover.other, operator: "between", value: `${each}-01`, valueTo: iso(monthEnd(timeOf(`${each}-01`))), group: "cut-months", groupLogic: "or" }));
	return {
		...asked,
		filters: [...(asked.filters || []), ...cut],
		...(has ? {} : columns.length < 3 ? { columns: [...columns, month] } : { rows: [...rows, month] }),
		limit,
	};
}

const textOf = (value) => (value === null || value === undefined ? "\u0000" : String(value));
const numberOf = (value) => (value === null || value === undefined || value === "" ? Number.NaN : Number(value));
const adds = (key) => /^__aggregate__(sum|count)__/.test(key);

// shareAnswer turns the compared table's answer over whole months into the
// figures of the days covered, part by part. `cells` are its cells with their
// month (`answer.leaf` or the read of cutMonthsRequest), null when they could
// not all be read, which blanks its values. `spread` says the pivot is by week
// or day, which shares the cells by month out itself. The answer's shared says
// which months were, whether a value was left blank, and if all were (tooMany).
export function shareAnswer(answer, cells, cover, { rows = [], columns = [], spread = false } = {}) {
	const month = `${cover.other}@month`;
	const whole = !cover.mixed && cells && !cells.truncated;
	const seen = new Set();
	let blanks = false;
	const sharePart = (part, fields) => {
		if (!part) return part;
		const keys = (part.columns || []).map((column) => column.key).filter((key) => key.startsWith("__aggregate__"));
		const blank = (row, which) => ({ ...row, ...Object.fromEntries(which.map((key) => [key, null])) });
		if (!whole) return { ...part, rows: part.rows.map((row) => blank(row, keys)) };
		if (fields.includes(month)) {
			// Shared out over each week or day instead, those covered alone.
			if (spread) return part;
			return { ...part, rows: part.rows.flatMap((row) => {
				const at = String(row[month] ?? "").slice(0, 7);
				const { covered, days } = cover.share(at);
				if (!days || covered === days) return [row];
				if (!covered) return [];
				const shared = { ...row };
				for (const key of keys) {
					const value = numberOf(row[key]);
					if (Number.isFinite(value) || isHidden(row[key])) seen.add(at);
					if (!adds(key)) { blanks ||= Number.isFinite(value); shared[key] = null; }
					else if (Number.isFinite(value)) shared[key] = (value * covered) / days;
				}
				return [shared];
			}) };
		}
		// The cut part of a month beside its whole ones could be a small group,
		// or give one away: what would need it is blank (cover.hides).
		if (cover.hides) return { ...part, rows: part.rows.map((row) => blank(row, keys)) };
		const idOf = (row) => fields.map((field) => textOf(row[field])).join("\u001f");
		const lost = new Map();
		for (const cell of cells.rows) {
			const at = String(cell[month] ?? "").slice(0, 7);
			const { covered, days } = cover.share(at);
			if (!days || covered === days) continue;
			const id = idOf(cell);
			if (!lost.has(id)) lost.set(id, new Map());
			for (const key of keys) {
				const value = numberOf(cell[key]);
				if (!Number.isFinite(value)) continue;
				if (covered) seen.add(at);
				lost.get(id).set(key, (lost.get(id).get(key) || 0) + (value * (days - covered)) / days);
			}
		}
		return { ...part, rows: part.rows.map((row) => {
			const taken = lost.get(idOf(row));
			if (!taken) return row;
			const shared = { ...row };
			for (const key of keys) {
				const value = numberOf(row[key]);
				if (adds(key)) { if (Number.isFinite(value)) shared[key] = value - (taken.get(key) || 0); }
				else if (!spread) { blanks ||= Number.isFinite(value); shared[key] = null; }
			}
			return shared;
		}) };
	};
	const out = {
		...answer,
		leaf: sharePart(answer.leaf, [...rows, ...columns]),
		rowTotals: sharePart(answer.rowTotals, rows),
		columnTotals: sharePart(answer.columnTotals, columns),
		grandTotal: sharePart(answer.grandTotal, []),
		...(answer.levelTotals ? { levelTotals: answer.levelTotals.map((level) => ({ ...level, rows: sharePart(level.rows, rows.slice(0, level.depth)), cells: sharePart(level.cells, [...rows.slice(0, level.depth), ...columns]) })) } : {}),
	};
	return { ...out, shared: { months: [...seen].sort(), blanks, tooMany: !whole && !cover.mixed } };
}

const monthName = (month) => new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(timeOf(`${month}-01`)));

const shortDay = (time) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(time));

// coveredBy says what left days of the months out: the date filter, the
// data's own start or end, or both, as the start of a sentence.
function coveredBy(cover, months) {
	let byFilter = false, byStart = false, byEnd = false;
	for (const month of months) {
		const first = timeOf(`${month}-01`);
		for (let time = first; time <= monthEnd(first); time += dayMs) {
			if (!cover.filtered(time)) byFilter = true;
			else if (!cover.outsideData(time)) continue;
			else if (time > cover.dataLast) byEnd = true;
			else byStart = true;
		}
	}
	const runs = byStart && byEnd ? `runs from ${shortDay(cover.dataFirst)} to ${shortDay(cover.dataLast)}` : byEnd ? `ends ${shortDay(cover.dataLast)}` : byStart ? `starts ${shortDay(cover.dataFirst)}` : "";
	if (!runs) return "The date filter covers part of ";
	return byFilter ? `The date filter, and data that ${runs}, cover part of ` : `The data ${runs} and covers part of `;
}

// coverText says how the cut months were shared, given those the compared
// table has a value for: "The date filter covers part of Sep 2026 (16 of 30
// days), so that month's values from SALES_TARGETS are shared by days", or "The
// data ends Oct 27, 2026 and covers part of Oct 2026 (27 of 31 days), ...". A
// file and its email say the same (DateCover.Text).
export function coverText(cover, table, { months = [], blanks = false, tooMany = false } = {}) {
	if (cover.mixed) return `A date filter joined by OR to another field covers months in part, so ${table}'s values, set by month, are blank`;
	const some = `The ${cover.filters ? "date filter" : "data"} covers some months in part`;
	if (tooMany && cover.hides) return `${some}, and ${table} hides its small groups, so its values are blank where they fall: a part of a month beside a whole one could give a small group away`;
	if (tooMany) return `${some}, and ${table} has too many values to share them by days, so its values are blank where they fall`;
	const cut = months.map((month) => ({ month, ...cover.share(month) })).filter(({ covered, days }) => covered !== days);
	const parts = cut.map(({ month, covered, days }) => `${monthName(month)} (${covered} of ${days} days)`);
	if (!parts.length) return "";
	const named = parts.length === 1 ? parts[0] : parts.length <= 3 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : `${parts.length} months`;
	return `${coveredBy(cover, cut.map(({ month }) => month))}${named}, so ${parts.length === 1 ? "that month's" : "those months'"} values from ${table} are shared by days${blanks ? "; a value that does not add up over days (an average, a distinct count) is blank there" : ""}${cover.hides ? "; a total that would take part of a month from a whole one is blank, as it could give a small group away" : ""}`;
}
