// The strip above the grid: the connected table's name, source and refresh status.
import { elements } from "./elements.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { state } from "./state.js";
import { shownRead } from "./pivot-steps.js";
import { activeConnectedTable } from "./workbook-access.js";
import { isOpen } from "./connection-scope.js";
import { renderAsOf } from "./as-of.js";
import { renderFrozenBar } from "./frozen-pack.js";
import { renderAutoRefresh } from "./auto-refresh.js";

// connectionBadge says which connection a table is on, when it is not the main
// one: its name, and whether it is signed in.
export function connectionBadge(label, open) {
	if (!label) return { hidden: true, text: "", title: "", error: false };
	return open
		? { hidden: false, text: label, title: `Reading from ${label}`, error: false }
		: { hidden: false, text: `${label} · not signed in`, title: "This connection is closed. Select to sign in to it again.", error: true };
}

// statusStrip says what the strip under the title shows: nothing before a
// table is chosen (the title says so), one line while the first page is read,
// and then its tiles.
// refreshFailureLabel puts the reason next to "Refresh failed" so it can be read
// without hovering; a long reason is cut short here and kept whole in the tooltip.
export function refreshFailureLabel(message, limit = 70) {
	const reason = String(message || "").replace(/\s+/g, " ").trim();
	if (!reason) return "Refresh failed";
	return `Refresh failed: ${reason.length > limit ? `${reason.slice(0, limit - 1).trimEnd()}…` : reason}`;
}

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
	renderAsOf();
	renderFrozenBar();
	renderAutoRefresh();
	if (!table) return;
	// Before a table is chosen the title is empty and says so, rather than
	// showing a made-up name; it can be renamed once there is a table.
	const chosen = Boolean(table.source);
	elements.connectedTableName.readOnly = !chosen;
	elements.connectedTableName.placeholder = "No table chosen";
	// A blank sheet is headed by its worksheet's name, as the tab reads.
	const heading = isBlankSheetSource(table.source) ? state.worksheetName || table.name : table.name;
	if (document.activeElement !== elements.connectedTableName) elements.connectedTableName.value = chosen ? heading : "";
	// The page's heading holds only the name box, so it is named after the
	// table too: a screen reader's list of headings says what is open.
	elements.connectedTableName.closest?.("h1")?.setAttribute("aria-label", chosen ? heading : "No table chosen");
	// A blank sheet's source is a marker, not a table name; say what it is.
	const sourceText = isBlankSheetSource(table.source) ? "Typed in, kept with this workbook" : table.source || "";
	elements.connectedTableSource.textContent = sourceText;
	elements.connectedTableSource.title = sourceText;
	elements.connectedTableSource.hidden = !chosen;
	const badge = connectionBadge(chosen ? table.connection : "", isOpen(table.connection));
	elements.connectedTableConnection.hidden = badge.hidden;
	elements.connectedTableConnection.textContent = badge.text;
	elements.connectedTableConnection.title = badge.title;
	elements.connectedTableConnection.classList.toggle("error", badge.error);
	// A closed connection can be signed in to again from here.
	elements.connectedTableConnection.tabIndex = badge.error ? 0 : -1;
	elements.connectedTableConnection.role = badge.error ? "button" : null;
	elements.connectedTableRefreshState.className = state.connectedTableError ? "error" : "";
	if (state.connectedTableError) {
		// The line has room for "Refresh failed" and no more: the reason is read
		// out with it, and shown over the grid, in the tooltip and in Query history.
		const reason = document.createElement("span");
		reason.className = "visually-hidden";
		reason.textContent = refreshFailureLabel(state.connectedTableError).slice(refreshFailureLabel("").length);
		elements.connectedTableRefreshState.textContent = refreshFailureLabel("");
		elements.connectedTableRefreshState.append?.(reason);
		elements.connectedTableRefreshState.title = refreshFailureLabel(state.connectedTableError, Infinity);
		return;
	}
	const read = shownRead(table);
	if (!read.at) {
		elements.connectedTableRefreshState.textContent = "Not queried yet";
		elements.connectedTableRefreshState.title = "";
		return;
	}
	const refreshed = new Date(read.at);
	// Refreshing by itself, it says how often in queries, so the cost stays in view.
	const every = table.asOf ? 0 : Number(table.autoRefreshMinutes) || 0;
	const time = refreshed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
	const text = `${read.before ? `Read ${time} (${read.before === "some" ? "partly " : ""}cached)` : `Refreshed ${time}`}${autoRefreshText(every)}`;
	elements.connectedTableRefreshState.textContent = text;
	// The line may be cut short in the toolbar; its tooltip has all of it.
	elements.connectedTableRefreshState.title = table.lastQueryId ? `${text}\nSnowflake query ${table.lastQueryId}` : `${text}\n${refreshed.toLocaleString()}`;
}

// autoRefreshText is what the refresh time adds while the table refreshes
// by itself: " · 12 queries an hour".
export function autoRefreshText(minutes) {
	if (!(minutes > 0)) return "";
	const perHour = 60 / minutes;
	return ` · ${perHour} ${perHour === 1 ? "query" : "queries"} an hour`;
}
