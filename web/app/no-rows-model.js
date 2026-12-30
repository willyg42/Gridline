import { describeFilter } from "./filter-model.js";

// noRowsView explains an empty result. When a search or filters caused it,
// it lists each one so it can be removed, and offers to clear what narrows it; when
// nothing narrows the table, the table itself is empty.
// `latest` is the table's last day, when known: a date filter that falls after
// it is a common cause, so it is said.
export function noRowsView({ search = "", filters = [], columns = [], latest = "" } = {}) {
	const items = [];
	if (search) items.push({ kind: "search", text: `Search: “${search}”` });
	filters.forEach((filter, index) => {
		const column = columns.find((item) => item.key === filter.column);
		items.push({ kind: "filter", index, text: describeFilter(filter, column) });
	});
	if (!items.length) return { title: "This table has no rows", detail: "Snowflake returned no rows for this table.", items, canClear: false };
	const what = [search ? "search" : "", filters.length === 1 ? "filter" : filters.length ? `${filters.length} filters` : ""].filter(Boolean).join(" and ");
	const ends = dateFilterColumn(filters, columns) ? dataEndsOn(latest) : "";
	return { title: "No rows match", detail: `No rows meet the ${what}.${ends} ${items.length > 1 ? "Remove one, or clear them all." : `Remove the ${search ? "search" : "filter"} to see rows.`}`, items, canClear: true, clearLabel: items.length > 1 ? "Clear all" : search ? "Clear search" : "Clear filter" };
}

// dateFilterColumn is the date column of the first date filter, or "".
export const dateFilterColumn = (filters = [], columns = []) => filters.find((filter) => columns.find((column) => column.key === filter.column)?.type === "date")?.column || "";

// dataEndsOn says where a table's data ends as a sentence, from its last day
// or, for monthly figures, its last month (endDay); "" when not known.
function dataEndsOn(latest) {
	if (!/^\d{4}-\d{2}(-\d{2}|$)/.test(latest)) return "";
	const monthly = latest.length === 7;
	const shown = new Date(`${monthly ? `${latest}-01` : latest.slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", monthly ? { month: "short", year: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
	return ` The data ends ${monthly ? "with " : ""}${shown}.`;
}

// readNoData says whether an empty pivot's filters keep no data at all, rather
// than its value filter keeping none of what they do. The grand total covers
// every row the filters keep: with none, its dates are empty and its values
// are blank, or a count of 0.
export function readNoData(result) {
	const grand = result?.grandTotal;
	if (!grand) return false;
	if (grand.spans?.length) return grand.spans.every((span) => !span?.last);
	const row = grand.rows?.[0];
	const measures = grand.measures || [];
	const keys = (grand.columns || []).map((column) => column.key);
	return !row || (keys.length > 0 && keys.every((key, index) => row[key] === null || row[key] === undefined || (["count", "distinct"].includes(measures[index]?.function) && Number(row[key]) === 0)));
}

// emptyPivotText says why a pivot has no rows: the search and filters it lists keep none
// of the data, and, when known, where the data ends ("Last week" after the
// data stops is a common cause). A value filter is the cause only when there
// was data for it to check (noData false): late data is not a clean week.
export function emptyPivotText({ search = "", filters = [], columns = [], latest = "", valueFilter = "", noData = false } = {}) {
	const columnOf = (filter) => columns.find((column) => column.key === filter.column);
	const named = filters.map((filter) => describeFilter(filter, columnOf(filter)));
	const listed = [search ? `the search “${search}”` : "", named.length ? `the ${named.length === 1 ? "filter" : "filters"}: ${named.join("; ")}` : ""].filter(Boolean).join(" and ");
	// A value filter keeps no row: it is the cause, not where the data ends.
	if (valueFilter && !noData) return `No rows have ${valueFilter}, the pivot's value filter${listed ? `, under ${listed}` : ""}. Change it in Pivot settings to see rows.`;
	const dates = !search && filters.length > 0 && filters.every((filter) => columnOf(filter)?.type === "date");
	const why = dates ? `There is no data at all for ${named.join("; ")}` : listed ? `No rows match ${listed}` : "No rows to summarize";
	return `${why}.${dataEndsOn(latest)}${valueFilter ? ` The value filter (${valueFilter}) had nothing to check.` : ""}`;
}
