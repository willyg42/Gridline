// The decisions behind the "Choose data for this worksheet" picker. Pure
// functions over plain data; source-setup.js does the fetching and the DOM.
//
// A source is { identifier, database, schema, table, type }. A column is
// { key, label, type }.
import { number } from "./format.js";

// databaseChoices lists the databases to offer: the ones the server reported, or,
// when it did not report any (a connection that fixes the database), the ones
// the loaded sources belong to.
export function databaseChoices(databases, sources) {
	return databases.length ? databases : [...new Set(sources.map((source) => source.database))];
}

export function schemaChoices(sources, database) {
	return [...new Set(sources.filter((source) => source.database === database).map((source) => source.schema))];
}

// tableChoices are the tables and views in one schema, as select options.
export function tableChoices(sources, database, schema) {
	return sources
		.filter((source) => source.database === database && source.schema === schema)
		.map((source) => ({ value: source.identifier, label: `${source.table} · ${source.type || "TABLE"}` }));
}

// keptSelection is the previously chosen value if it is still on offer, so
// reloading a list does not reset the user's choice. Otherwise it is undefined
// and the list falls back to its first entry.
export function keptSelection(values, previous) {
	return values.includes(previous) ? previous : undefined;
}

// columnMatchesQuery is the picker's column search: a case-insensitive match on
// the label, key, or type. `query` is expected trimmed and lower-case.
export function columnMatchesQuery(column, query) {
	return !query || `${column.label} ${column.key} ${column.type}`.toLowerCase().includes(query);
}

// selectionToggle is what the "Clear all" / "Select all" button does: clear a
// selection that has anything in it, otherwise select every column.
export function selectionToggle(columns, selectedKeys) {
	return selectedKeys.size ? new Set() : new Set(columns.map((column) => column.key));
}

// columnsSummary is the picker's "6 of 8 selected" line and the controls that
// depend on it: nothing selected means there is nothing to open.
export function columnsSummary(selectedCount, totalCount) {
	return {
		text: `${number.format(selectedCount)} of ${number.format(totalCount)} selected`,
		openDisabled: selectedCount === 0,
		toggleLabel: selectedCount ? "Clear all" : "Select all",
	};
}

// columnLayoutFor is the layout a worksheet starts with: every column in source
// order, with the ones left unselected hidden (still available in the Columns panel).
export function columnLayoutFor(columns, selectedKeys) {
	return {
		order: columns.map((column) => column.key),
		hidden: columns.filter((column) => !selectedKeys.has(column.key)).map((column) => column.key),
		pinned: [],
		widths: {},
	};
}

// connectedTableNameFor names the table after its source, but only the first
// time (while it still has the placeholder name or no source): later, the name
// the user chose is kept.
export function connectedTableNameFor(table, selectedSource, source) {
	if (!table.source || /^Connected table \d+$/.test(table.name)) {
		return selectedSource?.table || source.split(".").at(-1) || table.name;
	}
	return table.name;
}

// sourceChangeState is the worksheet state to apply when a source is opened:
// the new source and layout, and everything that belonged to the previous data
// (loaded pages, counts, grouping, pivots, cell edits, undo history) cleared.
// The search, filters, and page size are kept.
export function sourceChangeState({ source, columns, selectedKeys }) {
	return {
		source,
		columnLayout: columnLayoutFor(columns, selectedKeys),
		layoutReady: true,
		sort: "",
		exactCount: null,
		countState: "idle",
		pageCache: new Map(),
		pageSegments: [],
		pageRowNumbers: [],
		querySession: null,
		grouping: { dimensions: [], measures: [] },
		groupResult: null,
		groupCollapsed: new Set(),
		pivot: { rows: [], columns: [], measures: [] },
		pivotResult: null,
		pivotCollapsed: new Set(),
		formulas: {},
		values: {},
		formats: {},
		calculatedColumns: [],
		editUndo: [],
		editRedo: [],
		formulaEditing: false,
	};
}
