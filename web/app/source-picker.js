// The decisions behind the "Choose data for this worksheet" picker. Pure
// functions over plain data; source-setup.js does the fetching and the DOM.
//
// A source is { identifier, database, schema, table, type }. A column is
// { key, label, type }.
import { agoText, compactNumber, number } from "./format.js";
import { columnMatchesQuery } from "./column-layout.js";

// The picker and the Columns panel search columns the same way.
export { columnMatchesQuery };

// databaseChoices lists the databases to offer: the ones the server reported, or,
// when it did not report any (a connection that fixes the database), the ones
// the loaded sources belong to.
export function databaseChoices(databases, sources) {
	return databases.length ? databases : [...new Set(sources.map((source) => source.database))];
}

export function schemaChoices(sources, database) {
	return [...new Set(sources.filter((source) => source.database === database).map((source) => source.schema))];
}

// sourceHint is what the catalog already knows about a table, such as "1.2M rows ·
// changed 3 d ago"; views report neither, and an unknown part is left out.
export function sourceHint(source, nowMs = Date.now()) {
	const parts = [];
	if (Number.isFinite(source.rowCount)) parts.push(`${compactNumber(source.rowCount)} ${source.rowCount === 1 ? "row" : "rows"}`);
	const changed = Date.parse(source.lastAltered);
	if (Number.isFinite(changed)) parts.push(`changed ${agoText(nowMs, changed)}`);
	return parts.join(" · ");
}

// matchedColumnsText says which columns a search found a table by, such as
// "Columns: REGION, SUB_REGION"; empty when the table was found by its name.
export function matchedColumnsText(source) {
	const columns = Array.isArray(source.matchedColumns) ? source.matchedColumns : [];
	return columns.length ? `Columns: ${columns.join(", ")}` : "";
}

// tableChoices are the tables and views in one schema, as select options.
export function tableChoices(sources, database, schema) {
	return sources
		.filter((source) => source.database === database && source.schema === schema)
		.map((source) => {
			const hint = sourceHint(source);
			return { value: source.identifier, label: `${source.table} · ${source.type || "TABLE"}${hint ? ` · ${hint}` : ""}` };
		});
}

// ---- Finding a table by typing, and recently opened tables ----

export const recentSourcesLimit = 8;

export function recentSourcesKey(connectionId) {
	return `gridline:recent-sources:${connectionId || "demo"}`;
}

// addRecentSource puts a source first in the list, once, keeping the newest few.
export function addRecentSource(recents, source, limit = recentSourcesLimit) {
	const entry = { identifier: source.identifier, database: source.database, schema: source.schema, table: source.table, type: source.type || "TABLE" };
	return [entry, ...recents.filter((item) => item.identifier !== entry.identifier)].slice(0, limit);
}

// readRecentSources tolerates anything: a missing, corrupt or foreign value is an empty list.
export function readRecentSources(storage, connectionId) {
	try {
		const parsed = JSON.parse(storage.getItem(recentSourcesKey(connectionId)) || "[]");
		return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.identifier === "string" && typeof item.table === "string").slice(0, recentSourcesLimit) : [];
	} catch {
		return [];
	}
}

export function writeRecentSources(storage, connectionId, recents) {
	try { storage.setItem(recentSourcesKey(connectionId), JSON.stringify(recents)); } catch { /* recents are a courtesy */ }
}

// ---- Favorite tables: starred in the picker, listed first, kept per connection ----

export const favoriteSourcesLimit = 30;

export function favoriteSourcesKey(connectionId) {
	return `gridline:favorite-sources:${connectionId || "demo"}`;
}

const sourceEntry = (source) => ({ identifier: source.identifier, database: source.database, schema: source.schema, table: source.table, type: source.type || "TABLE" });

export function isFavoriteSource(favorites, source) {
	return favorites.some((item) => item.identifier === source.identifier);
}

// toggleFavoriteSource stars a source (newest first, up to the limit) or removes the star.
export function toggleFavoriteSource(favorites, source, limit = favoriteSourcesLimit) {
	if (isFavoriteSource(favorites, source)) return favorites.filter((item) => item.identifier !== source.identifier);
	return [sourceEntry(source), ...favorites].slice(0, limit);
}

export function readFavoriteSources(storage, connectionId) {
	try {
		const parsed = JSON.parse(storage.getItem(favoriteSourcesKey(connectionId)) || "[]");
		return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.identifier === "string" && typeof item.table === "string").slice(0, favoriteSourcesLimit) : [];
	} catch {
		return [];
	}
}

export function writeFavoriteSources(storage, connectionId, favorites) {
	try { storage.setItem(favoriteSourcesKey(connectionId), JSON.stringify(favorites)); } catch { /* stars are a courtesy */ }
}

// favoritesThenRecents is the list shown before anything is typed.
export function favoritesThenRecents(favorites, recents) {
	return [...favorites, ...recents.filter((item) => !isFavoriteSource(favorites, item))];
}

// searchSummary is the line under the search box.
export function searchSummary({ query, count, searched, total, partial }) {
	if (!query) return count ? "Starred and recently opened tables" : "";
	if (!count) return partial ? `No matches in the ${searched} of ${total} databases searched` : "No matching tables or views";
	const matches = `${number.format(count)} match${count === 1 ? "" : "es"}`;
	return partial || searched < total ? `${matches} · searched ${searched} of ${total} databases` : matches;
}

// keptSelection is the previously chosen value if it is still on offer, so
// reloading a list does not reset the user's choice. Otherwise it is undefined
// and the list falls back to its first entry.
export function keptSelection(values, previous) {
	return values.includes(previous) ? previous : undefined;
}

// selectionToggle is what the "Clear all" / "Select all" button does: clear a
// selection that has anything in it, otherwise select every column.
export function selectionToggle(columns, selectedKeys) {
	return selectedKeys.size ? new Set() : new Set(columns.map((column) => column.key));
}

// columnsSummary is the picker's "6 of 8 selected" line and the controls that
// depend on it: nothing selected means there is nothing to open. Columns
// restricted on another sheet, not offered, are named, so none seems missing.
export function columnsSummary(selectedCount, totalCount, restricted = []) {
	const left = restricted.length ? ` · ${restricted.length === 1 ? `${restricted[0]} is` : `${restricted.slice(0, -1).join(", ")} and ${restricted.at(-1)} are`} restricted on another sheet, so not offered` : "";
	return {
		text: `${number.format(selectedCount)} of ${number.format(totalCount)} selected${left}`,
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
// (loaded pages, counts, pivots, cell edits, undo history) cleared.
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
		pivot: { rows: [], columns: [], measures: [] },
		pivotResult: null,
		pivotCollapsed: new Set(),
		formulas: {},
		values: {},
		formats: {},
		notes: {},
		calculatedColumns: [],
		editUndo: [],
		editRedo: [],
		formulaEditing: false,
	};
}
