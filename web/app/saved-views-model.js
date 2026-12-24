// Named views of a table: a saved sort, filters, search and unique-rows
// setting, kept with the table in the workbook, to switch between on one
// worksheet instead of keeping a worksheet for each. A view is
// { id, name, definition }, the definition as query-history.js keeps it.
// Pure functions over plain data.
export const maximumSavedViews = 20;
export const maximumViewName = 60;

const copy = (value) => structuredClone(value);

// viewDefinition is the part of a query a view keeps.
export function viewDefinition(source) {
	const from = source && typeof source === "object" ? source : {};
	return {
		sort: typeof from.sort === "string" ? from.sort : "",
		direction: from.direction === "desc" ? "desc" : "asc",
		thenBy: Array.isArray(from.thenBy) ? copy(from.thenBy) : [],
		search: typeof from.search === "string" ? from.search : "",
		searchColumns: Array.isArray(from.searchColumns) ? copy(from.searchColumns) : [],
		filters: Array.isArray(from.filters) ? copy(from.filters) : [],
		unique: from.unique === true,
	};
}

// sameDefinition says whether two definitions show the same rows in the same order.
export function sameDefinition(a, b) {
	return JSON.stringify(viewDefinition(a)) === JSON.stringify(viewDefinition(b));
}

// normalizeSavedViews keeps well-formed views, each name once, up to the limit.
export function normalizeSavedViews(source) {
	if (!Array.isArray(source)) return [];
	const seen = new Set();
	const views = [];
	for (const view of source) {
		const name = typeof view?.name === "string" ? view.name.trim().slice(0, maximumViewName) : "";
		const id = typeof view?.id === "string" && view.id ? view.id : "";
		if (!name || !id || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		views.push({ id, name, definition: viewDefinition(view.definition) });
		if (views.length >= maximumSavedViews) break;
	}
	return views;
}

// viewNameProblem is why a name cannot be used, or "" when it can. `except`
// is the id of the view being renamed, whose own name is allowed.
export function viewNameProblem(views, name, except = "") {
	const trimmed = String(name || "").trim();
	if (!trimmed) return "Give the view a name.";
	if (trimmed.length > maximumViewName) return `A view name can be up to ${maximumViewName} characters.`;
	if ((views || []).some((view) => view.id !== except && view.name.toLowerCase() === trimmed.toLowerCase())) return `There is already a view called “${trimmed}”.`;
	return "";
}

// currentView is the view whose definition is on screen: the one last chosen
// when it still matches, otherwise the first that does, or null.
export function currentView(views, definition, chosenId = "") {
	const matching = (views || []).filter((view) => sameDefinition(view.definition, definition));
	return matching.find((view) => view.id === chosenId) || matching[0] || null;
}

// withSavedView adds a view of `definition` named `name`, or replaces the
// definition of the view already called that.
export function withSavedView(views, { id, name, definition }) {
	const trimmed = String(name || "").trim().slice(0, maximumViewName);
	const list = views || [];
	const existing = list.find((view) => view.name.toLowerCase() === trimmed.toLowerCase());
	if (existing) return list.map((view) => (view === existing ? { ...view, definition: viewDefinition(definition) } : view));
	if (list.length >= maximumSavedViews) return list;
	return [...list, { id, name: trimmed, definition: viewDefinition(definition) }];
}

export const renamedView = (views, id, name) => (views || []).map((view) => (view.id === id ? { ...view, name: String(name).trim().slice(0, maximumViewName) } : view));
export const updatedView = (views, id, definition) => (views || []).map((view) => (view.id === id ? { ...view, definition: viewDefinition(definition) } : view));
export const withoutView = (views, id) => (views || []).filter((view) => view.id !== id);

// viewSummary says in a few words what a view shows, for its menu entry.
export function viewSummary(definition, columnLabel = (key) => key) {
	const view = viewDefinition(definition);
	const parts = [];
	if (view.filters.length) parts.push(view.filters.length === 1 ? "1 filter" : `${view.filters.length} filters`);
	if (view.search) parts.push(`search “${view.search}”`);
	if (view.sort) parts.push(`sorted by ${columnLabel(view.sort)}${view.direction === "desc" ? " (descending)" : ""}`);
	if (view.unique) parts.push("unique rows");
	return parts.length ? parts.join(" · ") : "all rows";
}
