// "Choose data for this worksheet": the picker shown for a worksheet that has no
// source yet. Pick a database, schema, and table or view, choose which columns
// to load, then open it. The decisions are in source-picker.js; this file does
// the fetching and the DOM.
import { api } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable } from "./workbook-access.js";
import { renderWorksheetName } from "./worksheets.js";
import { newCursorHistory } from "./paging.js";
import {
	columnMatchesQuery, columnsSummary, connectedTableNameFor, databaseChoices, keptSelection, schemaChoices,
	selectionToggle, sourceChangeState, tableChoices,
} from "./source-picker.js";

export async function showSourceSetup() {
	actions.closeColumnsPanel();
	actions.closeFilterPanel();
	elements.chartCards.replaceChildren();
	elements.chartDock.hidden = true;
	elements.sourceSetup.hidden = false;
	renderWorksheetName();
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
async function loadDatabaseSources(database) {
	if (!database || state.sources.some((source) => source.database === database)) return;
	elements.sourceSetupStatus.textContent = `Loading tables in ${database}…`;
	const { sources = [] } = await api(`/api/v1/sources?${new URLSearchParams({ database })}`, { fallbackMessage: "Could not load sources" });
	state.sources = state.sources.concat(sources);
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

async function loadSetupColumns() {
	const source = elements.sourceTableSelect.value;
	state.setupColumnsController?.abort();
	const controller = new AbortController();
	state.setupColumnsController = controller;
	state.setupColumns = [];
	state.setupSelectedColumns = new Set();
	elements.openWorksheet.disabled = true;
	elements.sourceColumnList.innerHTML = '<div class="source-column-empty">Discovering columns…</div>';
	if (!source) {
		elements.sourceSetupStatus.textContent = "No accessible tables or views found";
		return;
	}
	try {
		const { columns = [] } = await api(`/api/v1/source-columns?${new URLSearchParams({ source })}`, { signal: controller.signal, fallbackMessage: "Could not discover columns" });
		if (controller.signal.aborted || source !== elements.sourceTableSelect.value) return;
		state.setupColumns = columns;
		state.setupSelectedColumns = new Set(state.setupColumns.map((column) => column.key));
		renderSetupColumns();
		elements.sourceSetupStatus.textContent = "Ready to query Snowflake";
	} catch (error) {
		if (error.name !== "AbortError" && source === elements.sourceTableSelect.value) {
			elements.sourceSetupStatus.textContent = error.message;
			renderSetupColumns();
		}
	} finally {
		if (state.setupColumnsController === controller) state.setupColumnsController = null;
	}
}

function renderSetupColumns() {
	const query = elements.sourceColumnSearch.value.trim().toLowerCase();
	elements.sourceColumnList.replaceChildren();
	state.setupColumns.forEach((column) => {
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
	const summary = columnsSummary(state.setupSelectedColumns.size, state.setupColumns.length);
	elements.sourceColumnsSummary.textContent = summary.text;
	elements.openWorksheet.disabled = summary.openDisabled;
	elements.toggleSourceColumns.textContent = summary.toggleLabel;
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
	state.calculatedColumnCache.clear();
	const table = activeConnectedTable();
	const selectedSource = state.sources.find((candidate) => candidate.identifier === state.source);
	table.name = connectedTableNameFor(table, selectedSource, state.source);
	// Saving the workbook writes the source, layout, and cell overlays onto the table.
	actions.persistWorkbook();
	elements.sourceSetup.hidden = true;
	actions.loadPage("", { pageIndex: 1, history: newCursorHistory(), message: "Opening worksheet in Snowflake…" });
}

export function registerSourceSetupEvents() {
	elements.sourceDatabase.addEventListener("change", async () => {
		try {
			await loadDatabaseSources(elements.sourceDatabase.value);
		} catch (error) {
			elements.sourceSetupStatus.textContent = error.message;
			actions.showToast(error.message);
		}
		renderSourceSchemas();
	});
	elements.sourceSchema.addEventListener("change", renderSourceTables);
	elements.sourceTableSelect.addEventListener("change", loadSetupColumns);
	elements.sourceColumnSearch.addEventListener("input", renderSetupColumns);
	elements.toggleSourceColumns.addEventListener("click", () => {
		state.setupSelectedColumns = selectionToggle(state.setupColumns, state.setupSelectedColumns);
		renderSetupColumns();
	});
	elements.openWorksheet.addEventListener("click", openSelectedSource);
}
