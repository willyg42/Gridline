// What the right-click menu offers. A plain list of entries, so it can be
// tested without a page; null is a separator. context-menu.js draws and runs it.
const numericTypes = ["number", "currency", "percent"];

function sortLabels(type) {
	if (numericTypes.includes(type)) return ["Sort smallest to largest", "Sort largest to smallest"];
	if (type === "date") return ["Sort oldest to newest", "Sort newest to oldest"];
	return ["Sort A to Z", "Sort Z to A"];
}

// item is one menu entry. An unavailable entry carries the reason it gives
// instead of a plain flag: pass a sentence, or "" when it is available.
const item = (id, label, unavailable = "") => (unavailable ? { id, label, disabled: true, reason: unavailable } : { id, label, disabled: false });
const when = (condition, reason) => (condition ? reason : "");

const clipboardItems = () => [item("cut", "Cut"), item("copy", "Copy"), item("copy-headers", "Copy with headers"), item("copy-shown", "Copy as shown"), item("copy-shown-headers", "Copy as shown with headers"), item("paste", "Paste"), item("paste-special", "Paste special…"), item("clear", "Clear contents")];

function sortItems({ column, sort, direction, thenBy = [], custom = false, orderable = false }) {
	if (!column.sortable) return [];
	const [ascending, descending] = custom ? ["Sort in custom order", "Sort in reverse custom order"] : sortLabels(column.type);
	const sorted = sort === column.key;
	const further = thenBy.find((key) => key.column === column.key);
	const canAdd = Boolean(sort) && !sorted;
	const full = !further && thenBy.length >= 3;
	return [
		item("sort-asc", ascending, when(sorted && direction === "asc", "Already sorted this way")),
		item("sort-desc", descending, when(sorted && direction === "desc", "Already sorted this way")),
		...(canAdd ? [item("sort-then-asc", ascending.replace(/^Sort/, "Then sort"), full ? "Sort by at most four columns" : when(further?.direction === "asc", "Already sorted this way")), item("sort-then-desc", descending.replace(/^Sort/, "Then sort"), full ? "Sort by at most four columns" : when(further?.direction === "desc", "Already sorted this way"))] : []),
		...(further ? [item("sort-remove", "Remove from sort")] : []),
		...(sorted ? [item("sort-clear", "Clear sort")] : []),
		...(orderable ? [item("sort-custom", "Custom order…")] : []),
	];
}

// joined puts a separator between the groups that have anything in them.
const joined = (groups) => groups.filter((group) => group.length).flatMap((group, index) => (index ? [null, ...group] : group));

export function contextMenuItems(context) {
	const { kind, column } = context;
	if (kind === "row") return clipboardItems();
	const calculated = Boolean(column.calculated);
	// What acts on every column selected says how many; with more than this one
	// selected, what acts on it alone names it.
	const { together = 1 } = context;
	const alone = together > 1 || context.several;
	const hide = item("hide", together > 1 ? `Hide ${together} columns` : context.several ? `Hide ${column.label}` : "Hide column", when(context.visibleColumns <= together, "At least one column must stay visible"));
	if (kind === "cell") {
		const filter = calculated || context.edited ? [] : [item("filter-value", context.blank ? "Filter to blank cells" : "Filter by this value", context.filtersFull ? "The table has as many filters as it can take" : when(context.alreadyFiltered, "Already filtered to this value"))];
		const layout = [hide, item("freeze", "Freeze up to this column", when(context.index >= context.maximumPinned, `Freeze at most ${context.maximumPinned} columns`)), ...(context.anyFrozen ? [item("unfreeze", "Unfreeze columns")] : [])];
		const note = [item("note-edit", context.note ? "Edit note…" : "New note…"), ...(context.note ? [item("note-delete", "Delete note")] : []), ...(context.hasNotes ? [item("note-list", "All notes…")] : [])];
		const trace = [
			...(context.formula ? [item("trace-precedents", "Trace precedents")] : []),
			item("trace-dependents", "Trace dependents"),
			...(context.tracing ? [item("trace-remove", "Remove trace")] : []),
		];
		const restore = context.typedOver ? [item("restore-value", "Restore Snowflake value")] : [];
		return joined([[...clipboardItems(), ...restore], note, trace, filter, sortItems(context), layout]);
	}
	// A calculated column can be filtered when Snowflake works out its formula.
	const filtering = calculated && !context.warehouseFormulas ? [] : [
		item("filter", "Filter this column…"),
		...(context.filtered ? [item("filter-clear", "Clear filters on this column")] : []),
	];
	return joined([
		[item("copy", "Copy")],
		sortItems(context),
		filtering,
		[item("fit", together > 1 ? `Fit ${together} column widths` : "Fit column width"), hide, item("restrict", alone ? `Restrict ${column.label} in this workbook only…` : "Restrict column in this workbook…", when(context.visibleColumns <= 1, "At least one column must stay visible")), ...(context.mayRestrictForAll && !calculated ? [item("restrict-all", `Restrict ${column.label} for everyone…`)] : []), item("freeze", "Freeze up to this column", when(context.index >= context.maximumPinned, `Freeze at most ${context.maximumPinned} columns`)), ...(context.anyFrozen ? [item("unfreeze", "Unfreeze columns")] : [])],
		[
			item("move-left", alone ? `Move ${column.label} left` : "Move column left", when(context.canMoveLeft === false, "It is the first column here")),
			item("move-right", alone ? `Move ${column.label} right` : "Move column right", when(context.canMoveRight === false, "It is the last column here")),
		],
		[item("group", "Group columns"), ...(context.grouped ? [item("ungroup", "Ungroup columns")] : [])],
		context.blankSheet ? [] : [item("statistics", alone ? `Statistics of ${column.label}` : context.partial && numericTypes.includes(column.type) ? "Total all rows" : "Column statistics")],
		[
			...(calculated ? [item("calculated-edit", "Edit calculated column…")] : []),
			item("calculated-add", "Add calculated column…"),
			...(["text", "status"].includes(column.type) ? [item("split", "Text to columns…"), item("fill-examples", "Fill from examples…")] : []),
			...(calculated ? [] : [item("validation", context.validated ? "Edit data validation…" : "Data validation…")]),
		],
	]);
}
