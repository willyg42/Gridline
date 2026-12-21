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
