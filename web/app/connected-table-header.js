// The strip above the grid: the connected table's name, source and refresh status.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { activeConnectedTable } from "./workbook-access.js";

export function renderConnectedTableHeader() {
	const table = activeConnectedTable();
	if (!table) return;
	if (document.activeElement !== elements.connectedTableName) elements.connectedTableName.value = table.name;
	elements.connectedTableSource.textContent = table.source || "Choose a Snowflake source";
	elements.connectedTableSource.title = table.source || "";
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
