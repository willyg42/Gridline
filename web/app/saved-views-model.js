// Named views of a table: a saved sort, filters, search, unique-rows setting
// and hidden columns, kept with the table in the workbook, to switch between on one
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
		// The columns it hides, as a custom view keeps them; null for a view
		// saved before views kept columns, which leaves them as they are.
		hidden: Array.isArray(from.hidden) ? keysIn(from.hidden) : null,
		// The calculated columns made since it was saved, which it leaves out
		// (`newer`), and those put into it later (`added`).
		...(keysIn(from.newer).length ? { newer: keysIn(from.newer) } : {}),
		...(keysIn(from.added).length ? { added: keysIn(from.added) } : {}),
	};
}

const keysIn = (value) => [...new Set((Array.isArray(value) ? value : []).filter((key) => typeof key === "string"))].sort();

// hiddenBy are the columns a view leaves out: those it hides, and those made
// since it was saved. Null for a view that keeps no columns.
export function hiddenBy(definition) {
	const { hidden, newer = [] } = viewDefinition(definition);
	return hidden && keysIn([...hidden, ...newer]);
}

// printedView is the part of a view a schedule remembers it by. A column made
// since is left out of what the view shows, so it is no change of the view;
// one put into it is.
export function printedView(definition) {
	const { newer, ...rest } = viewDefinition(definition);
	void newer;
	return rest;
}

// withNewColumns has every view that keeps its columns leave out `keys`, just
// made: a column made for one view does not show in the others, nor in what
// is sent of them.
export const withNewColumns = (views, keys) => (views || []).map((view) => (viewDefinition(view.definition).hidden ? { ...view, definition: viewDefinition({ ...view.definition, newer: [...(view.definition.newer || []), ...keys] }) } : view));

// withColumnsAdded is a view's definition with `keys`, made since, put into it.
export function withColumnsAdded(definition, keys) {
	const { newer = [], added = [], ...rest } = viewDefinition(definition);
	return viewDefinition({ ...rest, newer: newer.filter((key) => !keys.includes(key)), added: [...added, ...keys.filter((key) => newer.includes(key))] });
}

// sameDefinition says whether two definitions show the same rows in the same
// order, and hide the same columns where both say which.
export function sameDefinition(a, b) {
	const left = viewDefinition(a);
	const right = viewDefinition(b);
	const either = left.hidden === null || right.hidden === null;
	for (const side of [left, right]) {
		side.hidden = either ? null : hiddenBy(side);
		delete side.newer;
		delete side.added;
	}
	return JSON.stringify(left) === JSON.stringify(right);
}

// columnsToChange are the columns to show and to hide to put a view's hidden
// columns on screen, among the table's columns (`known`). A view that keeps
// no columns changes none.
export function columnsToChange(definition, hiddenNow, known) {
	const wanted = hiddenBy(definition);
	if (!wanted) return { show: [], hide: [] };
	const keys = new Set(known);
	const now = new Set(hiddenNow || []);
	const target = new Set(wanted.filter((key) => keys.has(key)));
	return { show: [...now].filter((key) => !target.has(key)), hide: [...target].filter((key) => !now.has(key)) };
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
// when it still matches, otherwise the first that does, or null. A column
// `restricted` since a view was saved is hidden whatever the view says, and
// left out of the columns searched, so neither makes it another view.
export function currentView(views, definition, chosenId = "", restricted = []) {
	const asShown = (source) => {
		const { search, searchColumns, ...rest } = viewDefinition(source);
		const hidden = hiddenBy(source);
		const kept = searchColumns.filter((key) => !restricted.includes(key));
		return { ...rest, search, searchColumns: search ? kept : [], hidden: hidden && [...hidden, ...restricted] };
	};
	const now = asShown(definition);
	const matching = (views || []).filter((view) => sameDefinition(asShown(view.definition), now));
	return matching.find((view) => view.id === chosenId) || matching[0] || null;
}

// scopeName names the rows a search and filters select: the saved view that has
// them, "all rows" without any, or `otherwise`.
function scopeName(views, scope, otherwise) {
	const of = (view) => { const { search, searchColumns, filters } = viewDefinition(view); return JSON.stringify([search, search ? searchColumns : [], filters]); };
	const view = (views || []).find((candidate) => of(candidate.definition) === of(scope));
	return view ? `view “${view.name}”` : of(scope) === of({}) ? "all rows" : otherwise;
}

// pivotViewNote says which view's rows a pivot was built from and which Update
// will use, when either is a saved view and they differ; "" otherwise. `built`
// and `now` are the search and filters of each.
export function pivotViewNote(views, built, now) {
	if (!built || !views?.length) return "";
	const from = scopeName(views, built, "other filters");
	const next = scopeName(views, now, "the filters now set");
	return from !== next && [from, next].some((name) => name.startsWith("view ")) ? `built from ${from}, and Update will use ${next}` : "";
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
// updatedView is `definition` in the place of the view's own. A column made
// since the view was saved, and now shown, has been put into it.
export const updatedView = (views, id, definition) => (views || []).map((view) => {
	if (view.id !== id) return view;
	const { newer = [], added = [] } = viewDefinition(view.definition);
	const next = viewDefinition(definition);
	const left = hiddenBy(next) || newer;
	return { ...view, definition: viewDefinition({ ...next, added: [...(next.added || []), ...added, ...newer].filter((key) => !left.includes(key)) }) };
});
export const withoutView = (views, id) => (views || []).filter((view) => view.id !== id);

// viewSummary says in a few words what a view shows, for its menu entry. A
// column restricted for the table (`restricted`) is called so, not hidden:
// the view cannot show it.
export function viewSummary(definition, columnLabel = (key) => key, restricted = new Set()) {
	const view = viewDefinition(definition);
	const parts = [];
	if (view.filters.length) parts.push(view.filters.length === 1 ? "1 filter" : `${view.filters.length} filters`);
	if (view.search) parts.push(`search “${view.search}”`);
	if (view.sort) parts.push(`sorted by ${columnLabel(view.sort)}${view.direction === "desc" ? " (descending)" : ""}`);
	if (view.unique) parts.push("unique rows");
	const held = (view.hidden || []).filter((key) => restricted.has(key)).length;
	const hidden = (view.hidden?.length || 0) - held;
	if (hidden) parts.push(hidden === 1 ? "1 hidden column" : `${hidden} hidden columns`);
	if (held) parts.push(held === 1 ? "1 restricted column" : `${held} restricted columns`);
	if (view.newer) parts.push(`without ${view.newer.map(columnLabel).join(", ")}, made since`);
	return parts.length ? parts.join(" · ") : "all rows";
}
