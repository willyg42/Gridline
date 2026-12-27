// Which columns the search box covers. By default the server searches the
// table's own first text columns; a person can name their own instead. Pure
// helpers here; the panel is in search-scope-panel.js.
export const maximumSearchColumns = 16;

// toggleSearchColumn adds or removes one column, in the order they were ticked,
// and refuses a seventeenth.
export function toggleSearchColumn(columns, key, checked) {
	const current = Array.isArray(columns) ? columns : [];
	if (!checked) return { columns: current.filter((item) => item !== key) };
	if (current.includes(key)) return { columns: current };
	if (current.length >= maximumSearchColumns) return { columns: current, refused: `A search can cover at most ${maximumSearchColumns} columns` };
	return { columns: [...current, key] };
}

// pruneSearchColumns drops chosen columns that the table no longer has.
export function pruneSearchColumns(columns, available) {
	const keys = new Set((available || []).map((column) => column.key));
	return (Array.isArray(columns) ? columns : []).filter((key) => keys.has(key));
}

export function searchPlaceholder(columns) {
	const count = Array.isArray(columns) ? columns.length : 0;
	if (!count) return "Search rows";
	return count === 1 ? "Search 1 column" : `Search ${count} columns`;
}

// defaultSearch is what a search that names no column reads, as the page of
// rows says (`keys`): { every: true }, { labels } naming the columns, or null
// when it does not say.
export function defaultSearch(keys, available) {
	if (!keys?.length) return null;
	const read = new Set(keys);
	const own = (available || []).filter((column) => !column.calculated);
	if (own.length && own.every((column) => read.has(column.key))) return { every: true };
	const labels = own.filter((column) => read.has(column.key)).map((column) => column.label || column.key);
	return labels.length ? { labels } : null;
}

export function searchScopeNote(columns, defaults = null) {
	const count = Array.isArray(columns) ? columns.length : 0;
	if (!count) {
		const what = defaults?.every ? "every column, numbers and dates included" : `the table's default columns${defaults?.labels ? `: ${defaults.labels.join(", ")}` : ""}`;
		return `Searching ${what}. Tick columns to search only those.`;
	}
	return `Searching ${count === 1 ? "1 column" : `${count} columns`}. Each column adds work for Snowflake on a large table.`;
}

// Column types a search is meant for. Number, date and similar columns can be
// searched too, but are offered only on request, so the list stays short.
export const textTypes = new Set(["text", "status"]);

// automaticSearchColumnLimit is how many of its first text columns the table's
// own search covers, as the server takes them.
export const automaticSearchColumnLimit = 8;

// searchableColumns lists the columns the picker offers: the text ones, plus any
// already chosen so a saved choice never disappears, or every column when asked.
export function searchableColumns(columns, chosen, showAll) {
	const picked = new Set(chosen || []);
	const list = Array.isArray(columns) ? columns : [];
	return showAll ? list : list.filter((column) => textTypes.has(column.type) || picked.has(column.key));
}

// How many columns are hidden from the picker until "Show all columns" is used.
export function hiddenColumnCount(columns, chosen) {
	const list = Array.isArray(columns) ? columns : [];
	return list.length - searchableColumns(list, chosen, false).length;
}

export const wideSearchColumns = 4;
export const largeTableRows = 100_000_000;

// searchCostNote warns before a wide search over a very large table: Snowflake
// scans every chosen column for each row. Empty when the search is modest or the
// table's size is not known.
export function searchCostNote(columns, rows) {
	const count = Array.isArray(columns) ? columns.length : 0;
	if (count < wideSearchColumns || !(rows >= largeTableRows)) return "";
	const size = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(rows);
	return `${count} columns over about ${size} rows can run for a while and use warehouse credits. Fewer columns are cheaper.`;
}
