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

export const refreshChoices = [0, 5, 15, 30, 60];

// refreshDue says whether the table should read itself again now.
export function refreshDue({ table, nowMs, hidden, editing, busy }) {
	const minutes = Number(table?.autoRefreshMinutes) || 0;
	if (!minutes || !table?.source || table.asOf || hidden || editing || busy) return false;
	const last = Date.parse(table.lastRefreshedAt || "");
	return !Number.isFinite(last) || nowMs - last >= minutes * 60_000;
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
	});
	setInterval(tick, 30_000);
}
