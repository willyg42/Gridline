// The search and filters a pivot is built over (its scope): how two are told
// apart, and how the bar above the pivot names them. Pure helpers.
import { describeFilter, normalizedFilter } from "./filter-model.js";

// scopeOf is the search and filters of a view, a request or the open sheet.
export const scopeOf = (view) => ({ search: view?.search || "", searchColumns: [...(view?.searchColumns || [])], filters: structuredClone(view?.filters || []) });

// rowsKeyOf tells apart the rows two scopes keep. The columns a search reads
// count only with a search: restricting a column changes them, not the rows.
export const rowsKeyOf = (scope) => JSON.stringify({ search: scope?.search || "", searchColumns: scope?.search ? scope.searchColumns || [] : [], filters: scope?.filters || [] });

// shownScope is the scope of the figures on screen: a pivot out of date still
// shows the rows it was built over, not those now searched and filtered.
export const shownScope = (state) => (state.pivotStale && state.pivotResult?.builtOver ? scopeOf(state.pivotResult.builtOver) : scopeOf(state));

const maximumNamed = 3;

// narrowingParts are a scope's search and filters in words, one for each part
// that every row has to meet. `filters` may be lists of their own (the rows'
// and the pivot's): a group named in both is two groups.
export function narrowingParts({ search = "", filters = [], pivotFilters = [] } = {}, columns = []) {
	const words = (list) => {
		const groups = new Map();
		for (const filter of list.map(normalizedFilter)) groups.set(filter.group, [...(groups.get(filter.group) || []), filter]);
		return [...groups.values()].flatMap((group) => {
			const named = group.map((filter) => describeFilter(filter, columns.find((column) => column.key === filter.column)));
			return group[0].groupLogic === "or" && named.length > 1 ? [`(${named.join(" or ")})`] : named;
		});
	};
	return [...(search ? [`the search “${search}”`] : []), ...words(filters), ...words(pivotFilters)];
}

// narrowedText says which rows a pivot is of when they are not the whole
// table: "Only rows matching the search “18500” and Region Equals West". A
// long list is cut, and told as such.
export function narrowedText(scope, columns = []) {
	const parts = narrowingParts(scope, columns);
	if (!parts.length) return "";
	const shown = parts.slice(0, maximumNamed);
	const left = parts.length - shown.length;
	const list = left ? [...shown, `${left} more ${left === 1 ? "filter" : "filters"}`] : shown;
	return `Only rows matching ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]}`;
}

// heldAnswer passes an answer of the server's on, or throws when the request
// took only what is held (heldOnly) and nothing was.
export function heldAnswer(answer) {
	if (answer?.notHeld) throw Object.assign(new Error("The pivot's figures are no longer held"), { notHeld: true });
	return answer;
}
