import { describeFilter } from "./filter-model.js";

// noRowsView explains an empty result. When a search or filters caused it,
// it lists each one so it can be removed, and offers to clear them all; when
// nothing narrows the table, the table itself is empty.
export function noRowsView({ search = "", filters = [], columns = [] } = {}) {
	const items = [];
	if (search) items.push({ kind: "search", text: `Search: “${search}”` });
	filters.forEach((filter, index) => {
		const column = columns.find((item) => item.key === filter.column);
		items.push({ kind: "filter", index, text: describeFilter(filter, column) });
	});
	if (!items.length) return { title: "This table has no rows", detail: "Snowflake returned no rows for this table.", items, canClear: false };
	const what = [search ? "search" : "", filters.length === 1 ? "filter" : filters.length ? `${filters.length} filters` : ""].filter(Boolean).join(" and ");
	return { title: "No rows match", detail: `No rows meet the ${what}. Remove one, or clear them all.`, items, canClear: true };
}

// emptyPivotText says why a pivot has no rows: the filters it lists keep none
// of the data, and, when known, where the data ends ("Last week" after the
// data stops is a common cause).
export function emptyPivotText({ filters = [], columns = [], latest = "", valueFilter = "" } = {}) {
	const named = filters.map((filter) => describeFilter(filter, columns.find((column) => column.key === filter.column)));
	// A value filter keeps no row: it is the cause, not where the data ends.
	if (valueFilter) return `No rows have ${valueFilter}, the pivot's value filter${named.length ? `, under ${named.length === 1 ? "the filter" : "the filters"}: ${named.join("; ")}` : ""}. Change it in Pivot settings to see rows.`;
	const why = named.length ? `No rows match the ${named.length === 1 ? "filter" : "filters"}: ${named.join("; ")}` : "No rows to summarize";
	const day = /^\d{4}-\d{2}-\d{2}/.test(latest) ? new Date(`${latest.slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
	return `${why}.${day ? ` The latest data is ${day}.` : ""}`;
}
