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
// queries an hour and, when the warehouse's rate is known, about how many
// credits. A warehouse is billed while it runs, at least a minute each time it
// wakes, and it stays up for its auto-suspend time after each query: with an
// interval no longer than that, it never suspends and runs the whole hour.
// Empty for manual refresh.
export function refreshCostNote(minutes, lastMs, creditsPerHour, autoSuspendSeconds = 0) {
	if (!(minutes > 0)) return "";
	const perHour = 60 / minutes;
	const runs = `${perHour} ${perHour === 1 ? "query" : "queries"} an hour`;
	const lead = `Refreshing every ${minutes} min runs ${runs} on your warehouse while this page is open and showing`;
	if (!(creditsPerHour > 0)) return `${lead}. Each run that wakes a suspended warehouse is billed for at least a minute.`;
	const idle = autoSuspendSeconds > 0 ? autoSuspendSeconds : 0;
	if (idle && idle >= minutes * 60) {
		return `${lead}. That keeps the warehouse from suspending (it waits ${durationText(idle)} idle first), so it runs the whole hour: ${formatCredits(creditsPerHour, "about")} an hour, unless others use it too.`;
	}
	const queried = lastMs > 0 ? lastMs / 1000 : 0;
	const billed = Math.max(60, queried + idle);
	const cost = creditsFor(billed * 1000 * perHour, creditsPerHour);
	const why = idle
		? `each run wakes the warehouse, which then stays up ${durationText(idle)} before it suspends`
		: "each run that wakes the warehouse is billed for at least a minute, more if it stays up between runs";
	return `${lead}: ${formatCredits(cost, "up to about")} an hour, as ${why}.`;
}

// durationText is a length of time in a few words: "10 min", "45 s".
const durationText = (seconds) => (seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`);

// costNow is the cost note for the current table and its last result.
function costNow(minutes) {
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const active = state.pivotResult?.leaf || state.page;
	if (info?.sample === true) return !(minutes > 0) ? "" : `Refreshes every ${minutes} min while this page is open. This is demo data: nothing is charged.`;
	return refreshCostNote(minutes, active?.elapsedMs, info?.creditsPerHour || 0, info?.autoSuspendSeconds || 0);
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
	if (!refreshDue({ table, nowMs: Date.now(), hidden: document.hidden, editing: editingNow(), busy })) return;
	// Nobody asked just now, so a pivot waiting for Update goes on waiting.
	state.automaticRefresh = true;
	elements.refresh?.click();
	state.automaticRefresh = false;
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
