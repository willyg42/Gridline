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

export function searchScopeNote(columns) {
	const count = Array.isArray(columns) ? columns.length : 0;
	if (!count) return "Searching the table's default columns (its first text columns). Tick columns to search only those.";
	return `Searching ${count === 1 ? "1 column" : `${count} columns`}. Each column adds work for Snowflake on a large table.`;
}
