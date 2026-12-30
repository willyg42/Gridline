// The command registry: every action a person can run by name. Most commands
// press an existing control (target), so a command does exactly what its
// button or menu item does, and is offered only while that control is shown
// and available. A few run an action that has no button (runner). Shortcuts
// are written as the shortcut sheet's combos, and a test checks that the two
// lists agree; alternates are further keys for the same command. These are pure data and pure functions; the palette in
// command-palette.js shows them.

export const commands = [
	// File
	{ id: "new-workbook", name: "New workbook", group: "File", target: "#newWorkbookButton", synonyms: ["create"] },
	{ id: "open-workbook", name: "Open workbook…", group: "File", target: "#openWorkbookButton", shortcut: "Ctrl+O", synonyms: ["load", "file"] },
	{ id: "open-server-workbook", name: "Open from server…", group: "File", target: "#openServerWorkbookButton", synonyms: ["shared", "load"] },
	{ id: "save-workbook", name: "Save", group: "File", target: "#saveWorkbookButton", shortcut: "Ctrl+S", synonyms: ["store", "write"] },
	{ id: "save-workbook-as", name: "Save as…", group: "File", target: "#saveAsWorkbookButton", shortcut: "Ctrl+Shift+S", synonyms: ["copy", "rename"] },
	{ id: "save-server-workbook", name: "Save to server…", group: "File", target: "#saveServerWorkbookButton", synonyms: ["upload", "publish"] },
	{ id: "share-workbook", name: "Share workbook…", group: "File", target: "#shareServerWorkbookButton", synonyms: ["permissions", "access"] },
	{ id: "version-history", name: "Version history…", group: "File", target: "#serverHistoryButton", synonyms: ["restore", "versions", "undo"] },
	{ id: "show-in-folder", name: "Show the workbook in its folder", group: "File", target: "#showInFolderButton", synonyms: ["explorer", "finder", "file"] },
	{ id: "print", name: "Print…", group: "File", target: "#printButton", shortcut: "Ctrl+P", synonyms: ["pdf", "save as pdf", "page setup", "paper"] },
	{ id: "export-view", name: "Export view as CSV", group: "File", target: "#exportButton", synonyms: ["download", "csv", "save rows"] },
	{ id: "export-edits", name: "Export edits as CSV", group: "File", target: "#exportEditsButton", synonyms: ["download", "changes"] },
	{ id: "export-record", name: "Save export record…", group: "File", target: "#exportRecordButton", synonyms: ["audit", "provenance"] },
	{ id: "large-exports", name: "Exports…", group: "File", target: "#largeExportsButton", synonyms: ["download", "all rows", "prepared"] },
	{ id: "scheduled-exports", name: "Scheduled exports and emails…", group: "File", target: "#scheduledExportsButton", synonyms: ["schedule", "email", "send", "every day", "every week", "recurring", "report"] },
	{ id: "pin-to-now", name: "Snapshot all tables at this moment", group: "File", target: "#freezeWorkbookButton", synonyms: ["freeze all tables", "pin every table to now", "pin", "as of"] },
	{ id: "credit-alert", name: "Daily credit alert…", group: "File", target: "#dailyAlertButton", synonyms: ["cost", "budget", "warehouse"] },
	{ id: "open-log-folder", name: "Open log folder", group: "File", target: "#openLogFolderButton", synonyms: ["logs", "diagnostics"] },
	{ id: "support-bundle", name: "Download support bundle", group: "File", target: "#supportBundleButton", synonyms: ["diagnostics", "help", "logs"] },
	{ id: "connect", name: "Connect to Snowflake", group: "File", target: "#connectionButton", synonyms: ["sign in", "account", "connection", "log in"] },

	// Data
	{ id: "columns", name: "Columns: show, hide or freeze", group: "Data", target: "#columnsButton", synonyms: ["columns", "reorder", "pin"] },
	{ id: "filter-column", name: "Open the active column's filter…", group: "Data", runner: "filterColumn", shortcut: "Alt+ArrowDown", synonyms: ["autofilter", "pick values", "list of values", "heading"] },
	{ id: "filter", name: "Filter rows", group: "Data", target: "#filterButton", synonyms: ["where", "condition", "narrow"] },
	{ id: "unique-rows", name: "Unique rows", group: "Data", target: "#uniqueRowsToggle", synonyms: ["remove duplicates", "distinct", "dedupe", "duplicates", "group"] },
	{ id: "sort-ascending", name: "Sort the column ascending", group: "Data", runner: "sortAscending", synonyms: ["a to z", "smallest to largest", "oldest to newest", "order"] },
	{ id: "sort-descending", name: "Sort the column descending", group: "Data", runner: "sortDescending", synonyms: ["z to a", "largest to smallest", "newest to oldest", "order"] },
	{ id: "clear-filters", name: "Clear all filters", group: "Data", target: "#clearAllFiltersButton", synonyms: ["remove filters", "reset"] },
	{ id: "search-rows", name: "Search rows", group: "Data", runner: "search", shortcut: "Ctrl+K", synonyms: ["find", "lookup"] },
	{ id: "count-matches", name: "Count matching rows", group: "Data", target: "#matchingCountButton", synonyms: ["how many", "total rows"] },
	{ id: "add-calculated-column", name: "Add calculated column…", group: "Data", runner: "addCalculatedColumn", synonyms: ["formula column", "new column", "computed column", "derived"] },
	{ id: "pivot", name: "Pivot table", group: "Data", target: "#pivotButton", synonyms: ["summarise", "summarize", "group by", "aggregate"] },
	{ id: "update-pivot", name: "Update pivot", group: "Data", runner: "updatePivot", shortcut: "Alt+F5", synonyms: ["refresh pivot", "out of date", "recalculate", "rebuild"] },
	{ id: "remove-pivot", name: "Remove pivot", group: "Data", target: "#exitPivotButton", synonyms: ["back to rows", "detail"] },
	{ id: "chart", name: "Insert chart", group: "Data", target: "#chartButton", synonyms: ["graph", "plot", "visualise", "visualize"] },
	{ id: "column-statistics", name: "Column statistics", group: "Data", target: "#columnStatsButton", synonyms: ["profile", "distinct", "minimum", "maximum", "totals"] },
	{ id: "refresh", name: "Refresh data", group: "Data", target: "#refreshButton", synonyms: ["reload", "rerun", "requery"] },
	{ id: "as-of", name: "Read the table as of a time…", group: "Data", target: "#asOfButton", synonyms: ["time travel", "history", "snapshot"] },
	{ id: "show-sql", name: "Show the SQL that ran", group: "Data", target: "#sqlButton", synonyms: ["query", "statement"] },

	// Format
	{ id: "conditional-format", name: "Conditional formatting", group: "Format", target: "#conditionalFormatButton", synonyms: ["highlight", "colour rules", "color rules"] },
	{ id: "clear-formatting", name: "Clear formatting", group: "Format", target: "#clearFormattingButton", synonyms: ["reset format"] },
	{ id: "increase-decimals", name: "Increase decimals", group: "Format", target: "#increaseDecimalsButton", synonyms: ["more decimal places", "precision"] },
	{ id: "decrease-decimals", name: "Decrease decimals", group: "Format", target: "#decreaseDecimalsButton", synonyms: ["fewer decimal places", "round"] },

	// Sheet and view
	{ id: "query-history", name: "Query history", group: "View", target: "#runHistoryButton", synonyms: ["recent", "previous views", "runs", "back"] },
	{ id: "go-to", name: "Go to a row or cell", group: "View", runner: "goTo", shortcut: "Ctrl+G", synonyms: ["jump", "navigate", "row number"] },
	{ id: "copy-as-shown", name: "Copy as shown", group: "Edit", runner: "copyAsShown", synonyms: ["copy text", "formatted", "slides", "message", "email"] },
	{ id: "copy-as-shown-headers", name: "Copy as shown with headers", group: "Edit", runner: "copyAsShownWithHeaders", synonyms: ["copy table", "copy text", "formatted", "slides", "message", "email"] },
	{ id: "data-validation", name: "Data validation", group: "Edit", runner: "dataValidation", synonyms: ["allowed values", "dropdown list", "restrict entries", "validate"] },
	{ id: "circle-invalid", name: "Circle invalid data", group: "View", runner: "circleInvalid", synonyms: ["show invalid values", "check rules"] },
	{ id: "clear-circles", name: "Clear validation circles", group: "View", runner: "clearCircles", synonyms: ["hide invalid marks"] },
	{ id: "trace-precedents", name: "Trace precedents", group: "Edit", runner: "tracePrecedents", synonyms: ["where does this come from", "formula inputs", "audit formula"] },
	{ id: "trace-dependents", name: "Trace dependents", group: "Edit", runner: "traceDependents", synonyms: ["what uses this cell", "audit formula"] },
	{ id: "trace-remove", name: "Remove trace", group: "Edit", runner: "traceRemove", synonyms: ["clear trace", "hide arrows"] },
	{ id: "paste-special", name: "Paste Special", group: "Edit", runner: "pasteSpecial", shortcut: "Ctrl+Alt+V", synonyms: ["paste values", "paste formats", "paste formulas", "transpose", "values only"] },
	{ id: "cell-note", name: "New or edit note", group: "Edit", runner: "cellNote", shortcut: "Shift+F2", synonyms: ["comment", "annotate", "add note", "memo"] },
	{ id: "note-list", name: "Show all notes", group: "Edit", runner: "noteList", synonyms: ["comments", "follow-ups", "open notes", "owner", "notes list"] },
	{ id: "go-to-special", name: "Go To Special", group: "View", runner: "goToSpecial", synonyms: ["select blanks", "select formulas", "select errors", "typed values", "empty cells"] },
	{ id: "name-manager", name: "Name Manager", group: "View", runner: "nameManager", shortcut: "Ctrl+F3", synonyms: ["define name", "named range", "names"] },
	{ id: "next-sheet", name: "Next worksheet", group: "View", runner: "nextSheet", shortcut: "Ctrl+PageDown", alternates: ["Ctrl+Shift+PageDown"], synonyms: ["sheet tab", "switch sheet", "tab right"] },
	{ id: "previous-sheet", name: "Previous worksheet", group: "View", runner: "previousSheet", shortcut: "Ctrl+PageUp", alternates: ["Ctrl+Shift+PageUp"], synonyms: ["sheet tab", "switch sheet", "tab left"] },
	{ id: "next-region", name: "Go to the next part of the page", group: "View", runner: "nextRegion", shortcut: "F6", synonyms: ["toolbar", "status bar", "sheet tabs", "leave the grid", "region", "pane"] },
	{ id: "previous-region", name: "Go to the previous part of the page", group: "View", runner: "previousRegion", shortcut: "Shift+F6", synonyms: ["region", "pane"] },
	{ id: "find", name: "Find in the loaded rows", group: "View", runner: "find", shortcut: "Ctrl+F", synonyms: ["search page", "locate"] },
	{ id: "previous-page", name: "Previous page", group: "View", target: "#previousButton", synonyms: ["back", "page up"] },
	{ id: "next-page", name: "Next page", group: "View", target: "#nextButton", synonyms: ["forward", "page down"] },
	{ id: "location-back", name: "Back to the previous location", group: "View", target: "#locationBackButton", synonyms: ["history", "return"] },
	{ id: "location-forward", name: "Forward to the next location", group: "View", target: "#locationForwardButton", synonyms: ["history"] },
	{ id: "freeze-first-column", name: "Freeze first column", group: "View", target: "#freezeFirstColumnButton", synonyms: ["pin", "lock"] },
	{ id: "freeze-to-selection", name: "Freeze through the selected column", group: "View", target: "#freezeToSelectionButton", synonyms: ["pin", "lock"] },
	{ id: "unfreeze", name: "Unfreeze columns", group: "View", target: "#unfreezeColumnsButton", synonyms: ["unpin", "unlock"] },
	{ id: "protect-sheet", name: "Protect or unprotect sheet…", group: "Data", runner: "protectSheet", synonyms: ["lock", "unlock", "read only", "protect worksheet", "unprotect"] },
	{ id: "fill-examples", name: "Fill from examples…", group: "Data", runner: "fillExamples", synonyms: ["pattern", "extract", "combine columns", "split names", "first name", "initials"] },
	{ id: "zoom-in", name: "Zoom in", group: "View", runner: "zoomIn", synonyms: ["bigger", "magnify", "enlarge"] },
	{ id: "zoom-out", name: "Zoom out", group: "View", runner: "zoomOut", synonyms: ["smaller", "shrink", "see more"] },
	{ id: "zoom-reset", name: "Zoom to 100%", group: "View", runner: "zoomReset", synonyms: ["actual size", "reset zoom", "normal size"] },
	{ id: "group-columns", name: "Group the selected columns", group: "View", runner: "groupColumns", synonyms: ["outline", "collapse columns", "fold"] },
	{ id: "ungroup-columns", name: "Ungroup the selected columns", group: "View", runner: "ungroupColumns", synonyms: ["outline", "remove group"] },
	{ id: "clear-outline", name: "Clear the column outline", group: "View", runner: "clearOutline", synonyms: ["remove all groups", "ungroup all"] },
	{ id: "collapse-group", name: "Collapse the active column's group", group: "View", runner: "collapseGroup", synonyms: ["hide detail", "fold", "outline"] },
	{ id: "expand-group", name: "Expand the group beside the active column", group: "View", runner: "expandGroup", synonyms: ["show detail", "unfold", "outline"] },
	{ id: "collapse-pivot-group", name: "Collapse the pivot group", group: "View", runner: "collapsePivotGroup", shortcut: "Alt+Shift+ArrowLeft", synonyms: ["hide detail", "fold", "close group"] },
	{ id: "expand-pivot-group", name: "Expand the pivot group", group: "View", runner: "expandPivotGroup", shortcut: "Alt+Shift+ArrowRight", synonyms: ["show detail", "unfold", "open group"] },
	{ id: "restore-columns", name: "Restore the default columns", group: "View", target: "#resetColumnsButton", synonyms: ["reset layout", "show all columns"] },
	{ id: "row-density", name: "Change row density", group: "View", target: "#densityButton", synonyms: ["compact", "comfortable", "row height", "spacing"] },
	{ id: "theme", name: "Switch light or dark theme", group: "View", target: "#themeButton", synonyms: ["dark mode", "light mode", "appearance"] },
	{ id: "details", name: "Show or hide table details", group: "View", target: "#metricsToggle", synonyms: ["metrics", "credits", "freshness"] },
	{ id: "add-worksheet", name: "New worksheet", group: "View", target: "#addSheetButton", synonyms: ["add sheet", "tab"] },
	{ id: "blank-sheet", name: "New blank sheet", group: "View", runner: "blankSheet", synonyms: ["add sheet", "empty", "type values", "scratch"] },
	{ id: "rename-worksheet", name: "Rename worksheet", group: "View", target: "#renameSheetButton", synonyms: ["sheet name", "tab"] },
	{ id: "delete-worksheet", name: "Delete worksheet", group: "View", target: "#deleteSheetButton", synonyms: ["remove sheet", "tab"] },

	// Help
	{ id: "start-here", name: "Help: start here", group: "Help", runner: "startHere", synonyms: ["help", "how do i", "getting started", "tutorial", "guide", "new"] },
	{ id: "glossary", name: "Help: words used here", group: "Help", runner: "glossary", synonyms: ["glossary", "terms", "meaning", "what is", "warehouse", "credits", "schema"] },
	{ id: "shortcuts", name: "Keyboard shortcuts", group: "Help", runner: "shortcuts", shortcut: "Ctrl+/", alternates: ["?"], synonyms: ["keys", "help", "hotkeys"] },
];

export const commandById = new Map(commands.map((command) => [command.id, command]));

// Ranking: every word typed must match the start of a word in the name or a
// synonym; failing that, its letters must appear in order in one word of the
// name that starts with the same letter. Earlier,
// tighter matches rank higher, and a recent command breaks ties upwards.
const words = (text) => String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function subsequence(needle, haystack) {
	let at = 0;
	for (const letter of haystack) if (letter === needle[at]) at += 1;
	return at === needle.length;
}

function termScore(term, command) {
	const nameWords = words(command.name);
	const index = nameWords.findIndex((word) => word.startsWith(term));
	if (index === 0) return 100;
	if (index > 0) return 80 - index;
	if ((command.synonyms || []).some((synonym) => words(synonym).some((word) => word.startsWith(term)))) return 50;
	// Letters in order within one word that starts with the same letter: "frz" finds "freeze".
	if (term.length > 1 && nameWords.some((word) => word[0] === term[0] && subsequence(term, word))) return 20;
	return 0;
}

export function matchScore(query, command) {
	const terms = words(query);
	if (!terms.length) return 1;
	let total = 0;
	for (const term of terms) {
		const score = termScore(term, command);
		if (!score) return 0;
		total += score;
	}
	return total;
}

// rankCommands lists the commands that match, best first. A recent command
// goes first only among equal matches, so "Columns" finds the Columns panel
// even right after Unfreeze columns ran. With no query, every command matches
// equally: the recent ones come first, then the rest in registry order.
export function rankCommands(query, list = commands, recent = []) {
	const recency = new Map(recent.map((id, index) => [id, recent.length - index]));
	return list
		.map((command, order) => ({ command, order, score: matchScore(query, command), recent: recency.get(command.id) || 0 }))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score || b.recent - a.recent || a.order - b.order)
		.map((entry) => entry.command);
}

// helpTopics are Help's answers that match a search, at most three: a question
// or a word explained there that has every term, or, with `deep` (no command
// matched), one whose answer has them. Each opens Help at that answer.
export function helpTopics(query, { questions, terms, deep = false }) {
	const wanted = words(query);
	if (!wanted.length || String(query).trim().length < 3) return [];
	const has = (text) => {
		const found = words(text);
		return wanted.every((term) => found.some((word) => word.startsWith(term)));
	};
	const topics = [
		...questions.map(({ question, steps }) => ({ title: question, body: steps.join(" "), tab: "start" })),
		...terms.map(({ term, meaning }) => ({ title: term, body: meaning, tab: "words" })),
	];
	const named = topics.filter((topic) => has(topic.title));
	const shown = named.length || !deep ? named : topics.filter((topic) => has(`${topic.title} ${topic.body}`));
	return shown.slice(0, 3).map(({ title, tab }) => ({ id: `help-${tab}-${words(title).join("-")}`, name: title, group: "Help", help: { tab, title } }));
}

export const recentLimit = 5;

// withRecent puts a command at the front of the recent list.
export const withRecent = (recent, id) => [id, ...recent.filter((other) => other !== id)].slice(0, recentLimit);

// shortcutText is a combo as shown to a person: Ctrl+Shift+S, or ⌘⇧S on Apple.
export function shortcutText(combo, apple = false) {
	if (!combo) return "";
	if (!apple) return combo;
	const parts = combo.split("+");
	const key = parts.pop();
	return parts.map((part) => ({ Ctrl: "⌘", Shift: "⇧", Alt: "⌥" }[part] || part)).join("") + key;
}

// isPaletteKey: Ctrl+Shift+P, or Command+Shift+P on a Mac.
export function isPaletteKey(event) {
	return Boolean((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && (event.key?.toLowerCase() === "p" || event.code === "KeyP"));
}
