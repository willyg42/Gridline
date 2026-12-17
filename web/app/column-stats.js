// The column statistics panel: with one whole column selected, a footer button
// opens a panel that asks Snowflake for the column's row, blank and distinct
// counts, its minimum and maximum, and a small distribution. It runs only on
// request, because it scans the table. The answer belongs to one column and
// query definition; when either changes the panel offers to compute again
// rather than showing numbers for something else.
import { api } from "./globals.js";
import { askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import { statisticsBars, statisticsColumn, statisticsDefinition, statisticsSummary } from "./column-stats-model.js";

let controller = null;
// { key, source, column, status: "loading" | "ready" | "failed", result, error }
let shown = null;

const selectedColumn = () => statisticsColumn(state.selection, state.page, state.pivotResult);
const keyFor = (column) => JSON.stringify(statisticsDefinition(state, column));

export function renderColumnStatsButton() {
	if (!elements.columnStatsButton) return;
	const column = selectedColumn();
	elements.columnStatsButton.hidden = !column;
	const partial = Boolean(state.page?.nextCursor || state.page?.previousCursor);
	elements.columnStatsButton.textContent = column && partial && ["number", "currency", "percent"].includes(column.type) ? "Total all rows" : "Column statistics";
	renderColumnStatsPanel();
}

export async function openColumnStats() {
	const column = selectedColumn();
	if (!column) return;
	const label = elements.columnStatsButton.textContent === "Total all rows" ? "Totalling a column" : "Column statistics";
	const question = largeScanQuestion(label);
	if (question && !(await askLargeScan(question))) return;
	closeOtherPanels("column-stats");
	elements.columnStatsPanel.hidden = false;
	loadColumnStats(column);
}

export function closeColumnStats() {
	controller?.abort();
	controller = null;
	shown = null;
	elements.columnStatsPanel.hidden = true;
}

async function loadColumnStats(column) {
	controller?.abort();
	const current = new AbortController();
	controller = current;
	const key = keyFor(column);
	shown = { key, source: state.source, column, status: "loading" };
	renderColumnStatsPanel();
	try {
		const result = await api("/api/v1/column-statistics", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(statisticsDefinition(state, column)),
			signal: current.signal,
			fallbackMessage: "Could not compute column statistics",
		});
		if (current.signal.aborted) return;
		shown = { ...shown, status: "ready", result };
	} catch (error) {
		if (error.name === "AbortError" || current.signal.aborted) return;
		shown = { ...shown, status: "failed", error: error.message };
	} finally {
		if (controller === current) controller = null;
	}
	renderColumnStatsPanel();
}

function summaryRow({ label, value, title }) {
	const row = document.createElement("div");
	const name = document.createElement("dt");
	const amount = document.createElement("dd");
	name.textContent = label;
	amount.textContent = value;
	if (title) amount.title = title;
	row.append(name, amount);
	return row;
}

function bar({ label, count, width }) {
	const row = document.createElement("div");
	row.className = "column-stats-bar";
	row.title = `${label}: ${number.format(count)} rows`;
	const name = document.createElement("span");
	name.className = "column-stats-bar-label";
	name.textContent = label;
	const track = document.createElement("span");
	track.className = "column-stats-bar-track";
	const fill = document.createElement("span");
	fill.className = "column-stats-bar-fill";
	fill.style.width = `${Math.round(width * 1000) / 10}%`;
	track.append(fill);
	const amount = document.createElement("span");
	amount.className = "column-stats-bar-count";
	amount.textContent = number.format(count);
	row.append(name, track, amount);
	return row;
}

export function renderColumnStatsPanel() {
	if (!elements.columnStatsPanel || elements.columnStatsPanel.hidden || !shown) return;
	if (shown.source !== state.source) {
		closeColumnStats();
		return;
	}
	const target = selectedColumn() || shown.column;
	const stale = keyFor(target) !== shown.key;
	elements.columnStatsTitle.textContent = target.label || target.key;
	elements.columnStatsSummary.replaceChildren();
	elements.columnStatsBars.replaceChildren();
	elements.refreshColumnStats.disabled = shown.status === "loading" && !stale;
	if (stale) {
		elements.columnStatsStatus.textContent = target.key !== shown.column.key ? "Not computed for this column yet" : "The search, filters or columns changed";
		elements.refreshColumnStats.textContent = "Compute";
		return;
	}
	elements.refreshColumnStats.textContent = "Recompute";
	if (shown.status === "loading") {
		elements.columnStatsStatus.textContent = "Computing in Snowflake…";
		return;
	}
	if (shown.status === "failed") {
		elements.columnStatsStatus.textContent = shown.error;
		return;
	}
	const { result } = shown;
	const scope = state.search || state.filters.length ? "Rows matching the search and filters" : "All rows";
	elements.columnStatsStatus.textContent = `${scope} · ${number.format(result.elapsedMs)} ms in Snowflake`;
	elements.columnStatsSummary.append(...statisticsSummary(result, target).map(summaryRow));
	const chart = statisticsBars(result, target);
	if (!chart.bars.length) return;
	const heading = document.createElement("strong");
	heading.textContent = chart.title;
	elements.columnStatsBars.append(heading, ...chart.bars.map(bar));
}

export function registerColumnStatsEvents() {
	registerPanel("column-stats", closeColumnStats);
	elements.columnStatsButton.addEventListener("click", openColumnStats);
	elements.closeColumnStats.addEventListener("click", closeColumnStats);
	elements.refreshColumnStats.addEventListener("click", () => {
		const column = selectedColumn() || shown?.column;
		if (column) loadColumnStats(column);
	});
}
