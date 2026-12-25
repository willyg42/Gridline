// Automatic refresh: a table can read itself again every few minutes while the
// page is open and showing. It is the same refresh as the button (a new query
// session; edits and layout are kept), so each run costs one query. Nothing runs
// while the window is hidden, while a cell is being edited, or for a table pinned
// to an earlier time (which cannot change).
import { elements } from "./elements.js";
import { isUnavailable, setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { persistWorkbook } from "./workbook-persistence.js";
import { creditsFor, formatCredits } from "./freshness.js";
import { showToast } from "./toast.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";

export const refreshChoices = [0, 5, 15, 30, 60];

// refreshDue says whether the table should read itself again now.
export function refreshDue({ table, nowMs, hidden, editing, busy }) {
	const minutes = Number(table?.autoRefreshMinutes) || 0;
	if (!minutes || !table?.source || table.asOf || hidden || editing || busy) return false;
	const last = Date.parse(table.lastRefreshedAt || "");
	return !Number.isFinite(last) || nowMs - last >= minutes * 60_000;
}

// refreshCostNote says what refreshing every so many minutes costs: how many
// queries an hour and, when the warehouse's rate and the last run's time are
// known, about how many credits. Empty for manual refresh.
export function refreshCostNote(minutes, lastMs, creditsPerHour) {
	if (!(minutes > 0)) return "";
	const perHour = 60 / minutes;
	const runs = `${perHour} ${perHour === 1 ? "query" : "queries"} an hour`;
	const each = creditsFor(lastMs, creditsPerHour);
	const cost = each !== null && lastMs > 0 ? `, about ${formatCredits(each * perHour)} an hour at the last run's ${formatCredits(each)}` : "";
	return `Refreshing every ${minutes} min runs ${runs} on your warehouse while this page is open and showing${cost}. Each run that wakes a suspended warehouse is billed for at least a minute.`;
}

// costNow is the cost note for the current table and its last result.
function costNow(minutes) {
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const active = state.pivotResult?.leaf || state.page;
	return refreshCostNote(minutes, active?.elapsedMs, info?.creditsPerHour || 0);
}

function editingNow() {
	const active = document.activeElement;
	return Boolean(active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable));
}

export function renderAutoRefresh() {
	const select = elements.autoRefreshSelect;
	if (!select) return;
	const table = activeConnectedTable();
	select.hidden = !table?.source;
	// A pinned table cannot change, so there is nothing to refresh.
	setUnavailable(select, table?.asOf ? "A table pinned to a point in time does not change, so it never refreshes" : "");
	select.value = String(table?.asOf ? 0 : table?.autoRefreshMinutes || 0);
	// The cost of the interval chosen stays at hand on the control.
	if (!table?.asOf) select.title = costNow(Number(select.value)) || "Refresh automatically while this page is open. Each refresh runs a query on your warehouse.";
}

function tick() {
	const table = activeConnectedTable();
	const busy = Boolean(state.requestController) || isUnavailable(elements.refresh);
	if (refreshDue({ table, nowMs: Date.now(), hidden: document.hidden, editing: editingNow(), busy })) elements.refresh?.click();
}

export function registerAutoRefreshEvents() {
	if (!elements.autoRefreshSelect) return;
	elements.autoRefreshSelect.addEventListener("change", () => {
		const table = activeConnectedTable();
		if (!table) return;
		table.autoRefreshMinutes = refreshChoices.includes(Number(elements.autoRefreshSelect.value)) ? Number(elements.autoRefreshSelect.value) : 0;
		persistWorkbook();
		renderConnectedTableHeader();
		const note = costNow(table.autoRefreshMinutes);
		elements.autoRefreshSelect.title = note || "Refresh automatically while this page is open. Each refresh runs a query on your warehouse.";
		// Said once as it is chosen, so a recurring cost is never a surprise.
		if (note) showToast(note);
	});
	setInterval(tick, 30_000);
}
