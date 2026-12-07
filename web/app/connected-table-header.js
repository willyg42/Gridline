// The strip above the grid: the connected table's name, source and refresh status.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { activeConnectedTable } from "./workbook-access.js";

// statusStrip says what the strip under the title shows: nothing before a
// table is chosen (the title says so), one line while the first page is read,
// and then its tiles.
export function statusStrip({ source, page }) {
	if (!source) return { hidden: true, message: "" };
	if (!page) return { hidden: false, message: "Reading the table…" };
	return { hidden: false, message: "" };
}

function renderStatusStrip(table) {
	if (!elements.datasetMetrics) return;
	const strip = statusStrip({ source: table?.source, page: state.page });
	elements.datasetMetrics.hidden = strip.hidden;
	elements.datasetMetrics.classList.toggle("empty", Boolean(strip.message));
	if (elements.metricsEmpty) elements.metricsEmpty.textContent = strip.message;
}

export function renderConnectedTableHeader() {
	const table = activeConnectedTable();
	renderStatusStrip(table);
	if (!table) return;
	// Before a table is chosen the title is empty and says so, rather than
	// showing a made-up name; it can be renamed once there is a table.
	const chosen = Boolean(table.source);
	elements.connectedTableName.readOnly = !chosen;
	elements.connectedTableName.placeholder = "No table chosen";
	if (document.activeElement !== elements.connectedTableName) elements.connectedTableName.value = chosen ? table.name : "";
	elements.connectedTableSource.textContent = table.source || "";
	elements.connectedTableSource.title = table.source || "";
	elements.connectedTableSource.hidden = !chosen;
	elements.connectedTableRefreshState.className = state.connectedTableError ? "error" : "";
	if (state.connectedTableError) {
		elements.connectedTableRefreshState.textContent = "Refresh failed";
		elements.connectedTableRefreshState.title = state.connectedTableError;
		return;
	}
	if (!table.lastRefreshedAt) {
		elements.connectedTableRefreshState.textContent = "Not queried yet";
		elements.connectedTableRefreshState.title = "";
		return;
	}
	const refreshed = new Date(table.lastRefreshedAt);
	const elapsed = Number.isFinite(table.lastElapsedMS) ? ` · ${number.format(table.lastElapsedMS)} ms` : "";
	elements.connectedTableRefreshState.textContent = `Refreshed ${refreshed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${elapsed}`;
	elements.connectedTableRefreshState.title = table.lastQueryId ? `Snowflake query ${table.lastQueryId}` : refreshed.toLocaleString();
}
