// What the right-click menu offers. A plain list of entries, so it can be
// tested without a page; null is a separator. context-menu.js draws and runs it.
const numericTypes = ["number", "currency", "percent"];

function sortLabels(type) {
	if (numericTypes.includes(type)) return ["Sort smallest to largest", "Sort largest to smallest"];
	if (type === "date") return ["Sort oldest to newest", "Sort newest to oldest"];
	return ["Sort A to Z", "Sort Z to A"];
}

const item = (id, label, disabled = false) => ({ id, label, disabled });

const clipboardItems = () => [item("cut", "Cut"), item("copy", "Copy"), item("paste", "Paste"), item("clear", "Clear contents")];

function sortItems({ column, sort, direction, thenBy = [] }) {
	if (!column.sortable) return [];
	const [ascending, descending] = sortLabels(column.type);
	const sorted = sort === column.key;
	const further = thenBy.find((key) => key.column === column.key);
	const canAdd = Boolean(sort) && !sorted;
	const full = !further && thenBy.length >= 3;
	return [
		item("sort-asc", ascending, sorted && direction === "asc"),
		item("sort-desc", descending, sorted && direction === "desc"),
		...(canAdd ? [item("sort-then-asc", ascending.replace(/^Sort/, "Then sort"), full || further?.direction === "asc"), item("sort-then-desc", descending.replace(/^Sort/, "Then sort"), full || further?.direction === "desc")] : []),
		...(further ? [item("sort-remove", "Remove from sort")] : []),
		...(sorted ? [item("sort-clear", "Clear sort")] : []),
	];
}

// joined puts a separator between the groups that have anything in them.
const joined = (groups) => groups.filter((group) => group.length).flatMap((group, index) => (index ? [null, ...group] : group));

export function contextMenuItems(context) {
	const { kind, column } = context;
	if (kind === "row") return clipboardItems();
	const calculated = Boolean(column.calculated);
	const hide = item("hide", "Hide column", context.visibleColumns <= 1);
	if (kind === "cell") {
		const filter = calculated || context.edited ? [] : [item("filter-value", context.blank ? "Filter to blank cells" : "Filter by this value", context.filtersFull || context.alreadyFiltered)];
		const layout = [hide, item("freeze", "Freeze up to this column", context.index >= context.maximumPinned), ...(context.anyFrozen ? [item("unfreeze", "Unfreeze columns")] : [])];
		return joined([clipboardItems(), filter, sortItems(context), layout]);
	}
	const filtering = calculated ? [] : [
		item("filter", "Filter this column…"),
		...(context.filtered ? [item("filter-clear", "Clear filters on this column")] : []),
	];
	return joined([
		[item("copy", "Copy")],
		sortItems(context),
		filtering,
		[hide, item("freeze", "Freeze up to this column", context.index >= context.maximumPinned), ...(context.anyFrozen ? [item("unfreeze", "Unfreeze columns")] : [])],
		[item("statistics", context.partial && numericTypes.includes(column.type) ? "Total all rows" : "Column statistics")],
		[...(calculated ? [item("calculated-edit", "Edit calculated column…")] : []), item("calculated-add", "Add calculated column…")],
	]);
}
