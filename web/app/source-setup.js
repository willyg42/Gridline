// "Choose data for this worksheet": the picker shown for a worksheet that has no
// source yet. Pick a database, schema, and table or view, choose which columns
// to load, then open it. The decisions are in source-picker.js; this file does
// the fetching and the DOM.
import { setLiveText } from "./live-text.js";
import { api } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { noNegativeZero } from "./format.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable } from "./workbook-access.js";
import { sharedRestrictions, withSharedRestrictions } from "./restricted-columns.js";
import { renderWorksheetName } from "./worksheets.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";
import { connectionChoices, openConnections } from "./connection-scope.js";
import { newCursorHistory } from "./paging.js";
import { blankSheetPage, blankSheetSource } from "./blank-sheet-model.js";
import {
	addRecentSource, columnMatchesQuery, favoritesThenRecents, isFavoriteSource, readFavoriteSources, toggleFavoriteSource, writeFavoriteSources, columnsSummary, connectedTableNameFor, databaseChoices, keptSelection, readRecentSources,
	schemaChoices, searchSummary, selectionToggle, matchedColumnsText, sourceChangeState, sourceHint, tableChoices, writeRecentSources,
} from "./source-picker.js";

// Recently opened tables are remembered per connection, so a table from one
// account is never offered against another.
const activeConnectionId = () => {
	let id = "demo";
	try { id = localStorage.getItem("gridline:connection-id") || "demo"; } catch { /* the demo key */ }
	// A table on an added connection keeps its own favourites and recents.
	const label = activeConnectedTable()?.connection;
	return label ? `${id}#${label}` : id;
};

// The connection the lists below were loaded for; a worksheet on another
// connection starts from empty lists, never the previous account's tables.
let loadedFor = "";

// renderSourceConnection shows the connection picker only when there is a
// choice: some connection has been added beside the main one.
export function renderSourceConnection() {
	const table = activeConnectedTable();
	const label = table?.connection || "";
	const show = openConnections().length > 0 || Boolean(label);
	elements.sourceConnectionRow.hidden = !show;
	if (!show) return;
	const choices = connectionChoices(label);
	elements.sourceConnection.replaceChildren(...choices.map((choice) => {
		const option = document.createElement("option");
		option.value = choice.value;
		option.textContent = choice.label;
		return option;
	}));
	elements.sourceConnection.value = label;
}

// chooseConnection points the worksheet's picker at another connection.
async function chooseConnection(label) {
	const table = activeConnectedTable();
	if (!table || table.connection === label) return;
	table.connection = label;
	state.sourceSearchController?.abort();
	state.setupColumnsController?.abort();
	elements.sourceSearchInput.value = "";
	searchFound = null;
	await showSourceSetup();
}

// While a search is typed, the tables it found (none until it answers); null
// without one. The table picked before is hidden by a search that does not
// find it, so Open worksheet waits for a choice rather than opening it.
let searchFound = null;

function hiddenBySearch() {
	return Boolean(searchFound) && !searchFound.some((source) => source.identifier === elements.sourceTableSelect.value);
}

function setOpenAvailability(reason = "") {
	setUnavailable(elements.openWorksheet, reason || (hiddenBySearch() ? "Choose one of the tables found, or clear the search" : ""));
}

// clearSearch ends the search, when a table is picked from the lists instead.
function clearSearch() {
	if (!elements.sourceSearchInput.value) return;
	clearTimeout(searchTimer);
	elements.sourceSearchInput.value = "";
	runSourceSearch();
}

// chooseByEnter is Enter in the search box: it chooses the table found, or
// the one named exactly as typed; among several it moves to the first, where
// Enter chooses. Open worksheet has the keyboard next, so Enter opens it.
async function chooseByEnter() {
	const query = elements.sourceSearchInput.value.trim();
	if (query.length < 2) return;
	if (!searchFound?.length || searchTimer) {
		clearTimeout(searchTimer);
		searchTimer = 0;
		await runSourceSearch();
		if (elements.sourceSearchInput.value.trim() !== query) return;
	}
	const found = searchFound || [];
	const exact = found.filter((source) => source.table.toLowerCase() === query.toLowerCase());
	const [only] = found.length === 1 ? found : exact.length === 1 ? exact : [];
	if (!only) return void elements.sourceSearchResults.querySelector(".source-result")?.focus();
	if (await chooseSource(only)) elements.openWorksheet.focus();
}

function renderSearchResults(sources, summary) {
	elements.sourceSearchStatus.textContent = summary;
	const favorites = readFavoriteSources(localStorage, activeConnectionId());
	elements.sourceSearchResults.replaceChildren(...sources.map((source) => {
		const row = document.createElement("div");
		row.className = "source-result-row";
		const item = document.createElement("button");
		item.type = "button";
		item.className = "source-result";
		item.setAttribute("role", "option");
		const name = document.createElement("strong");
		name.textContent = source.table;
		const where = document.createElement("span");
		where.textContent = [source.database, source.schema].filter(Boolean).join(" / ");
		const kind = document.createElement("small");
		kind.textContent = [source.type || "TABLE", sourceHint(source), matchedColumnsText(source)].filter(Boolean).join(" · ");
		item.append(name, where, kind);
		item.addEventListener("click", () => chooseSource(source));
		const star = document.createElement("button");
		star.type = "button";
		star.className = "source-star";
		const showStar = (starred) => {
			star.textContent = starred ? "★" : "☆";
			star.title = starred ? "Remove from starred tables" : "Star this table";
			star.setAttribute("aria-label", `${starred ? "Unstar" : "Star"} ${source.table}`);
			star.setAttribute("aria-pressed", String(starred));
		};
		showStar(isFavoriteSource(favorites, source));
		star.addEventListener("click", () => {
			const id = activeConnectionId();
			const updated = toggleFavoriteSource(readFavoriteSources(localStorage, id), source);
			writeFavoriteSources(localStorage, id, updated);
			if (elements.sourceSearchInput.value.trim().length < 2) showRecentSources();
			else showStar(isFavoriteSource(updated, source));
		});
		row.append(item, star);
		return row;
	}));
}

// showRecentSources fills the results with recently opened tables when the box is empty.
export function showRecentSources() {
	const recents = favoritesThenRecents(readFavoriteSources(localStorage, activeConnectionId()), readRecentSources(localStorage, activeConnectionId()));
	renderSearchResults(recents, searchSummary({ query: "", count: recents.length }));
}

let searchTimer = 0;
async function runSourceSearch() {
	const query = elements.sourceSearchInput.value.trim();
	state.sourceSearchController?.abort();
	searchFound = query.length < 2 ? null : [];
	renderOpenAvailability();
	if (query.length < 2) {
		showRecentSources();
		if (query) elements.sourceSearchStatus.textContent = "Keep typing to search";
		return;
	}
	const controller = new AbortController();
	state.sourceSearchController = controller;
	elements.sourceSearchStatus.textContent = "Searching…";
	try {
		const result = await api(`/api/v1/source-search?${new URLSearchParams({ q: query })}`, { signal: controller.signal, fallbackMessage: "Search failed" });
		if (controller.signal.aborted) return;
		searchFound = result.sources || [];
		renderOpenAvailability();
		renderSearchResults(result.sources || [], searchSummary({ query, count: (result.sources || []).length, searched: result.databases, total: result.totalDatabases, partial: result.partial }));
	} catch (error) {
		if (error.name !== "AbortError") renderSearchResults([], error.message);
	} finally {
		if (state.sourceSearchController === controller) state.sourceSearchController = null;
	}
}

// chooseSource points the pickers at a table found by search or from recents.
async function chooseSource(source) {
	try {
		await loadDatabaseSources(source.database);
	} catch (error) {
		elements.sourceSetupStatus.textContent = error.message;
		return false;
	}
	if (!state.sources.some((candidate) => candidate.identifier === source.identifier)) {
		elements.sourceSetupStatus.textContent = "That table is no longer available to you";
		return false;
	}
	renderSourceSelectors();
	elements.sourceDatabase.value = source.database;
	renderSourceSchemas();
	elements.sourceSchema.value = source.schema;
	renderSourceTables();
	elements.sourceTableSelect.value = source.identifier;
	elements.sourceSearchInput.value = "";
	searchFound = null;
	loadSetupColumns();
	showRecentSources();
	elements.sourceSetupStatus.textContent = `Selected ${source.table}`;
	return true;
}

// The table picker covers the sheet: while it shows, the toolbar, panels and
// grid behind it are inert, so Tab stays in the picker rather than reaching
// controls hidden under its blur. The sheet tabs below it stay usable.
let coverWatched = false;
function keepFocusInPicker() {
	if (coverWatched || !elements.sourceSetup || typeof MutationObserver === "undefined") return;
	coverWatched = true;
	const cover = () => {
		const showing = !elements.sourceSetup.hidden;
		for (const sibling of elements.sourceSetup.parentElement?.children || []) {
			if (sibling === elements.sourceSetup || sibling.matches?.(".sheet-footer")) continue;
			sibling.inert = showing;
		}
	};
	new MutationObserver(cover).observe(elements.sourceSetup, { attributes: true, attributeFilter: ["hidden"] });
	cover();
}

export async function showSourceSetup() {
	actions.closeColumnsPanel();
	actions.closeFilterPanel();
	elements.chartCards.replaceChildren();
	elements.chartDock.hidden = true;
	elements.sourceSetup.hidden = false;
	// The keyboard starts in the search box, each time the picker opens, unless
	// it is on something still shown (a sheet tab that was chosen).
	const focused = document.activeElement;
	if (!focused || focused === document.body) elements.sourceSearchInput?.focus?.({ preventScroll: true });
	renderWorksheetName();
	renderConnectedTableHeader();
	// The footer belongs to the table; with none chosen it has nothing to report.
	elements.visibleRows.textContent = "";
	setLiveText(elements.selectionSummary, "", { quiet: true });
	setUnavailable(elements.previous, "Open a worksheet first");
	setUnavailable(elements.next, "Open a worksheet first");
	const label = activeConnectedTable()?.connection || "";
	if (loadedFor !== label) {
		state.databases = [];
		state.sources = [];
		loadedFor = label;
	}
	renderSourceConnection();
	searchFound = null;
	showRecentSources();
	if (state.sources.length || state.databases.length) {
		renderSourceSelectors();
		return;
	}
	elements.sourceSetupStatus.textContent = "Loading accessible Snowflake sources…";
	try {
		const databases = await api("/api/v1/databases").then((payload) => payload.databases || [], () => null);
		if (databases) {
			state.databases = databases;
			await loadDatabaseSources(state.databases[0]);
		} else {
			state.sources = (await api("/api/v1/sources", { fallbackMessage: "Could not load sources" })).sources || [];
		}
		renderSourceSelectors();
	} catch (error) {
		elements.sourceSetupStatus.textContent = error.message;
		actions.showToast(error.message);
	}
}

// loadDatabaseSources fetches a database's tables the first time it is chosen.
async function loadDatabaseSources(database, { refresh = false } = {}) {
	if (!database || (!refresh && state.sources.some((source) => source.database === database))) return;
	elements.sourceSetupStatus.textContent = `Loading tables in ${database}…`;
	const query = new URLSearchParams({ database });
	if (refresh) query.set("refresh", "1");
	const { sources = [] } = await api(`/api/v1/sources?${query}`, { fallbackMessage: "Could not load sources" });
	state.sources = state.sources.filter((source) => source.database !== database).concat(sources);
}

// refreshSourceList reloads the chosen database's tables, keeping the choice.
export async function refreshSourceList() {
	const database = elements.sourceDatabase.value;
	const schema = elements.sourceSchema.value;
	const table = elements.sourceTableSelect.value;
	setUnavailable(elements.sourceRefresh, "Refreshing the list of tables…");
	try {
		await loadDatabaseSources(database, { refresh: true });
		renderSourceSelectors();
		elements.sourceDatabase.value = database;
		renderSourceSchemas();
		if ([...elements.sourceSchema.options].some((option) => option.value === schema)) {
			elements.sourceSchema.value = schema;
			renderSourceTables();
			if ([...elements.sourceTableSelect.options].some((option) => option.value === table)) elements.sourceTableSelect.value = table;
		}
		elements.sourceSetupStatus.textContent = `Refreshed the tables in ${database}`;
	} catch (error) {
		elements.sourceSetupStatus.textContent = error.message;
		actions.showToast(error.message);
	} finally {
		setUnavailable(elements.sourceRefresh, "");
	}
}

function renderSourceSelectors() {
	fillSourceSelect(elements.sourceDatabase, databaseChoices(state.databases, state.sources));
	renderSourceSchemas();
}

function renderSourceSchemas() {
	fillSourceSelect(elements.sourceSchema, schemaChoices(state.sources, elements.sourceDatabase.value));
	renderSourceTables();
}

function renderSourceTables() {
	elements.sourceTableSelect.replaceChildren();
	for (const choice of tableChoices(state.sources, elements.sourceDatabase.value, elements.sourceSchema.value)) {
		const option = document.createElement("option");
		option.value = choice.value;
		option.textContent = choice.label;
		elements.sourceTableSelect.append(option);
	}
	loadSetupColumns();
}

function fillSourceSelect(select, values) {
	const previous = select.value;
	select.replaceChildren();
	values.forEach((value) => {
		const option = document.createElement("option");
		option.value = value;
		option.textContent = value;
		select.append(option);
	});
	const kept = keptSelection(values, previous);
	if (kept !== undefined) select.value = kept;
}

// restrictedHere is the columns of the chosen table restricted on another
// sheet of the workbook: the picker does not offer them or show their values,
// and the new sheet keeps them restricted.
const restrictedHere = (source = elements.sourceTableSelect.value) => sharedRestrictions(state.worksheets, source, activeConnectedTable());
const offeredSetupColumns = () => {
	const restricted = restrictedHere();
	return restricted.size ? state.setupColumns.filter((column) => !restricted.has(column.key)) : state.setupColumns;
};

async function loadSetupColumns() {
	const source = elements.sourceTableSelect.value;
	state.setupColumnsController?.abort();
	const controller = new AbortController();
	state.setupColumnsController = controller;
	state.setupColumns = [];
	state.setupSelectedColumns = new Set();
	setUnavailable(elements.openWorksheet, "Finding the table's columns…");
	elements.sourceColumnList.innerHTML = '<div class="source-column-empty">Discovering columns…</div>';
	if (!source) {
		elements.sourceSetupStatus.textContent = "No accessible tables or views found";
		return;
	}
	try {
		const { columns = [] } = await api(`/api/v1/source-columns?${new URLSearchParams({ source })}`, { signal: controller.signal, fallbackMessage: "Could not discover columns" });
		if (controller.signal.aborted || source !== elements.sourceTableSelect.value) return;
		state.setupColumns = columns;
		state.setupSamples = {};
		state.setupSelectedColumns = new Set(offeredSetupColumns().map((column) => column.key));
		renderSetupColumns();
		elements.sourceSetupStatus.textContent = document.querySelector("#demoBadge")?.hidden === false ? "Ready to open the demo data" : "Ready to query Snowflake";
		loadSetupSamples(source, controller);
	} catch (error) {
		if (error.name !== "AbortError" && source === elements.sourceTableSelect.value) {
			elements.sourceSetupStatus.textContent = error.message;
			renderSetupColumns();
		}
	} finally {
		if (state.setupColumnsController === controller) state.setupColumnsController = null;
	}
}

// loadSetupSamples adds an example value beside each column once the table
// answers. It is best effort and never delays or blocks opening the table.
async function loadSetupSamples(source, controller) {
	try {
		const { samples = {} } = await api(`/api/v1/source-sample?${new URLSearchParams({ source })}`, { signal: controller.signal, fallbackMessage: "" });
		if (controller.signal.aborted || source !== elements.sourceTableSelect.value) return;
		state.setupSamples = samples;
		renderSetupColumns();
	} catch { /* the picker works the same without examples */ }
}

function renderSetupColumns() {
	const query = elements.sourceColumnSearch.value.trim().toLowerCase();
	elements.sourceColumnList.replaceChildren();
	offeredSetupColumns().forEach((column) => {
		if (!columnMatchesQuery(column, query)) return;
		const label = document.createElement("label");
		label.className = "source-column-option";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.checked = state.setupSelectedColumns.has(column.key);
		checkbox.addEventListener("change", () => {
			if (checkbox.checked) state.setupSelectedColumns.add(column.key);
			else state.setupSelectedColumns.delete(column.key);
			renderSetupColumnSummary();
		});
		const name = document.createElement("strong");
		name.textContent = column.label;
		const type = document.createElement("span");
		type.textContent = column.type;
		label.append(checkbox, name, type);
		const sample = state.setupSamples?.[column.key];
		let example = null;
		if (sample) {
			example = document.createElement("small");
			example.className = "source-column-sample";
			example.textContent = `e.g. ${sampleText(sample, column.type)}`;
			example.title = sample;
			label.append(example);
		}
		// The box is named by its column, with its type and example after a
		// pause, not "Order IDtexte.g. ORD-1".
		checkbox.setAttribute("aria-label", [column.label, column.type, example?.textContent].filter(Boolean).join(", "));
		elements.sourceColumnList.append(label);
	});
	if (!elements.sourceColumnList.children.length) {
		const empty = document.createElement("div");
		empty.className = "source-column-empty";
		empty.textContent = state.setupColumns.length ? "No matching columns" : "No columns available";
		elements.sourceColumnList.append(empty);
	}
	renderSetupColumnSummary();
}

function renderSetupColumnSummary() {
	const restricted = restrictedHere();
	const names = restricted.size ? state.setupColumns.filter((column) => restricted.has(column.key)).map((column) => column.label || column.key) : [];
	const summary = columnsSummary(state.setupSelectedColumns.size, offeredSetupColumns().length, names);
	elements.sourceColumnsSummary.textContent = summary.text;
	setOpenAvailability(summary.openDisabled ? "Choose at least one column" : "");
	elements.toggleSourceColumns.textContent = summary.toggleLabel;
}

// renderOpenAvailability says again whether Open worksheet can be used, when
// the search changes; while the columns are read, it already says it cannot.
function renderOpenAvailability() {
	if (state.setupColumns.length) renderSetupColumnSummary();
}

// openBlankSheet makes this worksheet a blank sheet to type into: nothing is
// read from the warehouse, and what is typed is kept with the workbook.
export async function openBlankSheet() {
	actions.invalidateAsyncRequests();
	const page = blankSheetPage();
	Object.assign(state, sourceChangeState({ source: blankSheetSource, columns: page.columns, selectedKeys: new Set(page.columns.map((column) => column.key)) }), { search: "", searchColumns: [], filters: [] });
	state.calculatedColumnCache.clear();
	const table = activeConnectedTable();
	// It has no table to be named after: the heading is the worksheet's name.
	table.name = state.worksheetName || "Blank sheet";
	actions.persistWorkbook();
	elements.sourceSetup.hidden = true;
	await actions.loadPage("", { pageIndex: 1, history: newCursorHistory() });
	// The Blank sheet button has gone with the picker; typing goes to A1, as in a new sheet.
	if (state.source === blankSheetSource) elements.grid.focus({ preventScroll: true });
}

// openSelectedSource applies the choice to the worksheet: the new source and
// column layout replace everything that belonged to the previous data, then the
// first page is loaded.
function openSelectedSource() {
	if (!elements.sourceTableSelect.value || state.setupSelectedColumns.size === 0) return;
	actions.invalidateAsyncRequests();
	Object.assign(state, sourceChangeState({
		source: elements.sourceTableSelect.value,
		columns: state.setupColumns,
		selectedKeys: state.setupSelectedColumns,
	}));
	// Columns restricted on another sheet of this table stay restricted here.
	const shared = withSharedRestrictions(state.columnLayout, restrictedHere(state.source));
	if (shared) state.columnLayout = shared;
	state.calculatedColumnCache.clear();
	const table = activeConnectedTable();
	const selectedSource = state.sources.find((candidate) => candidate.identifier === state.source);
	table.name = connectedTableNameFor(table, selectedSource, state.source);
	if (selectedSource) {
		const id = activeConnectionId();
		writeRecentSources(localStorage, id, addRecentSource(readRecentSources(localStorage, id), selectedSource));
	}
	// Saving the workbook writes the source, layout, and cell overlays onto the table.
	actions.persistWorkbook();
	elements.sourceSetup.hidden = true;
	actions.loadPage("", { pageIndex: 1, history: newCursorHistory(), message: "Opening worksheet in Snowflake…" });
}

export function registerSourceSetupEvents() {
	keepFocusInPicker();
	elements.blankSheetButton.addEventListener("click", openBlankSheet);
	elements.sourceConnection.addEventListener("change", () => chooseConnection(elements.sourceConnection.value));
	elements.sourceDatabase.addEventListener("change", async () => {
		clearSearch();
		try {
			await loadDatabaseSources(elements.sourceDatabase.value);
		} catch (error) {
			elements.sourceSetupStatus.textContent = error.message;
			actions.showToast(error.message);
		}
		renderSourceSchemas();
	});
	elements.sourceSearchInput.addEventListener("input", () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => { searchTimer = 0; runSourceSearch(); }, 250);
		// What was found is for the text before: nothing is, until it answers.
		searchFound = elements.sourceSearchInput.value.trim().length < 2 ? null : [];
		renderOpenAvailability();
	});
	elements.sourceSearchInput.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.isComposing) return;
		event.preventDefault();
		chooseByEnter();
	});
	elements.sourceRefresh.addEventListener("click", refreshSourceList);
	elements.sourceSchema.addEventListener("change", () => { clearSearch(); renderSourceTables(); });
	elements.sourceTableSelect.addEventListener("change", () => { clearSearch(); loadSetupColumns(); });
	elements.sourceColumnSearch.addEventListener("input", renderSetupColumns);
	elements.toggleSourceColumns.addEventListener("click", () => {
		state.setupSelectedColumns = selectionToggle(offeredSetupColumns(), state.setupSelectedColumns);
		renderSetupColumns();
	});
	elements.openWorksheet.addEventListener("click", openSelectedSource);
}

// sampleText is a column's example value as its cells show it: a number in
// scientific notation (5.02e+11) is written out (502,000,000,000).
export function sampleText(sample, type) {
	const text = String(sample);
	if (!/e[+-]?\d+$/i.test(text) || !Number.isFinite(Number(text))) return text;
	const value = Number(text);
	return new Intl.NumberFormat("en-US", { ...noNegativeZero, maximumFractionDigits: 2, ...(type === "currency" ? { style: "currency", currency: "USD" } : {}) }).format(value);
}
