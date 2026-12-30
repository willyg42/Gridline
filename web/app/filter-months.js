// Ticking years and months of a date column, as a spreadsheet's filter does.
// It is a way to fill in the panel, not a condition of its own: months ticked
// in a row are one Between, and several runs are Betweens in a group that keeps
// rows matching any of them, so pivots, schedules, files and the server see
// conditions they already know. Pure functions; filters-panel.js uses them.
import { nextFilterGroup, normalizedFilter } from "./filter-model.js";
import { periodBounds } from "./partial-periods.js";

export const monthsOperator = "months";
export const monthsLabel = "Years and months";
// Forty years: fewer than a list may tick, so Select all ticks every one.
export const maximumMonths = 480;
// As many conditions as the server takes.
export const maximumFilters = 24;

// Months are counted, so that the one after December is January.
const placeOf = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthAt = (place) => `${String(Math.floor(place / 12)).padStart(4, "0")}-${String((place % 12) + 1).padStart(2, "0")}`;
const lastDay = (month) => periodBounds(`${month}-01`, "month").last;

// monthRuns joins ticked months ("2026-08") that follow one another into the
// first and last day of each run, earliest first.
export function monthRuns(months) {
	const runs = [];
	for (const month of [...new Set(months)].sort()) {
		const run = runs.at(-1);
		if (run && placeOf(month) === placeOf(run.last) + 1) run.last = month;
		else runs.push({ first: month, last: month });
	}
	return runs.map(({ first, last }) => ({ value: `${first}-01`, valueTo: lastDay(last) }));
}

// monthsOf are the months a condition keeps, when it is a Between of whole
// months; otherwise null.
export function monthsOf({ operator, value = "", valueTo = "" }) {
	if (operator !== "between" || !/^\d{4}-\d{2}-01$/.test(value) || !/^\d{4}-\d{2}-\d{2}$/.test(valueTo) || valueTo !== lastDay(valueTo.slice(0, 7))) return null;
	const [first, last] = [placeOf(value), placeOf(valueTo)];
	if (last < first || last - first >= maximumMonths) return null;
	return Array.from({ length: last - first + 1 }, (_, index) => monthAt(first + index));
}

// tickedMonths finds a column's months among the filters, to be shown ticked
// and replaced: the whole of an "or" group of whole months, or the column's
// one condition on them. Null when there are none.
export function tickedMonths(filters, column) {
	const all = filters.map(normalizedFilter);
	const at = all.findIndex((filter) => filter.column === column && monthsOf(filter));
	if (at < 0) return null;
	const together = all.map((filter, index) => ({ filter, index })).filter(({ filter }) => filter.group === all[at].group);
	const either = all[at].groupLogic === "or" && together.length > 1;
	if (either && !together.every(({ filter }) => filter.column === column && monthsOf(filter))) return null;
	const mine = either ? together : [{ filter: all[at], index: at }];
	return { indexes: mine.map(({ index }) => index), group: all[at].group, months: [...new Set(mine.flatMap(({ filter }) => monthsOf(filter)))] };
}

// monthFilters are the conditions that keep the ticked months, beside the
// `others`: one Between in the group chosen, or several in a group where any
// of them will do, which is a new one if the group chosen wants them all.
export function monthFilters({ column, months, group, groupLogic, others = [] }) {
	const runs = monthRuns(months);
	const shared = others.some((filter) => normalizedFilter(filter).group === group);
	const several = runs.length > 1;
	const into = several && shared && groupLogic !== "or" ? nextFilterGroup(others) : group;
	return runs.map((run) => ({ column, operator: "between", ...run, group: into, groupLogic: several ? "or" : groupLogic }));
}
