// The column statistics panel: with one whole column selected, a footer button
// opens a panel that asks Snowflake for the column's row, blank and distinct
// counts, its minimum and maximum, and a small distribution. It runs only on
// request, because it scans the table. The answer belongs to one column and
// query definition; when either changes the panel offers to compute again
// rather than showing numbers for something else.
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { noteDistinct } from "./unique-fields.js";
import { currentMatchingKey, matchingFiltered, noteKnownMatching } from "./row-count.js";
import { api } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { closeOtherPanels, registerPanel } from "./panels.js";
import { formatStatisticValue, statisticsBars, statisticsColumn, statisticsDefinition, statisticsSummary, statisticsTotals, wholeTableDefinition } from "./column-stats-model.js";
import { expectWholeColumnTotals, wholeColumnTotalKnown } from "./column-totals.js";
// A cycle (the summary shows this panel's button); used only once both have loaded.
import { renderSelectionSummary, selectionTotalQuestion } from "./grid-selection.js";
import { controlComparison } from "./control-total.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { overlayKeysOfColumn } from "./calculated-column-model.js";

let controller = null;
// { key, source, column, status: "loading" | "ready" | "failed", result, error }
let shown = null;
// What the person typed to check a column against, by source and column; kept while the page is open.
const expectedFigures = new Map();
// Whole-table totals fetched on request: { key, status, sum, error }.
let tableTotal = null;
let tableController = null;
// The selection summary's whole-column total this profile will answer.
let sharing = null;

// A pivot worksheet, built or not, has no table column to describe: the
// selection of the worksheet before it does not count.
const selectedColumn = () => (elements.connectedTableFrame?.classList?.contains?.("summary-view") ? null : statisticsColumn(state.selection, state.page, state.pivotResult));
const keyFor = (column) => JSON.stringify(statisticsDefinition({ ...state, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }, column));

export function renderColumnStatsButton() {
	if (!elements.columnStatsButton) return;
	// A blank sheet has no Snowflake table to profile.
	const column = isBlankSheetSource(state.source) ? null : selectedColumn();
	// Some of the selected rows are not loaded: the button totals them all.
	const rowsTotal = !column && Boolean(selectedRowsQuestion());
	elements.columnStatsButton.hidden = !column && !rowsTotal;
	const partial = Boolean(state.page?.nextCursor || state.page?.previousCursor);
	// Once the summary shows the column's total over every row, the button
	// offers the rest of its statistics rather than the total again.
	const totalling = column && partial && ["number", "currency", "percent"].includes(column.type) && !wholeColumnTotalKnown([column.key]);
	elements.columnStatsButton.textContent = rowsTotal ? "Total selected rows" : totalling ? "Total all rows" : "Column statistics";
	renderColumnStatsPanel();
}

const selectedRowsQuestion = () => (elements.connectedTableFrame?.classList?.contains?.("summary-view") ? null : selectionTotalQuestion());

export async function openColumnStats() {
	const column = selectedColumn();
	const rowsQuestion = column ? null : selectedRowsQuestion();
	// Once agreed to, the summary totals the selection by itself.
	if (rowsQuestion && await askLargeScan(rowsQuestion)) renderSelectionSummary();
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
	tableController?.abort();
	tableController = null;
	tableTotal = null;
	const share = sharing;
	sharing = null;
	shown = null;
	elements.columnStatsPanel.hidden = true;
	share?.settle(null);
}

// sharesTotals is whether this column's profile can stand for the selection
// summary's whole-column total: the table has rows beyond those loaded, and
// Snowflake can total the column (not one worked out only in the browser).
function sharesTotals(column) {
	if (!(state.page?.nextCursor || state.page?.previousCursor)) return false;
	return !column.calculated || state.page.supportsWarehouseFormulas === true;
}

async function loadColumnStats(column) {
	controller?.abort();
	sharing?.settle(null);
	const current = new AbortController();
	controller = current;
	const key = keyFor(column);
	shown = { key, source: state.source, column, status: "loading" };
	// The profile answers the status bar's total too, so it is not asked twice.
	const share = sharesTotals(column) ? expectWholeColumnTotals([column.key], () => renderSelectionSummary()) : null;
	sharing = share;
	if (share) renderSelectionSummary();
	renderColumnStatsPanel();
	// The profile counts the rows of the search and filters it was asked with.
	const matching = matchingFiltered() ? currentMatchingKey() : "";
	try {
		const result = await api("/api/v1/column-statistics", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(statisticsDefinition({ ...state, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }, column)),
			signal: current.signal,
			fallbackMessage: "Could not compute column statistics",
		});
		if (current.signal.aborted) return;
		shown = { ...shown, status: "ready", result };
		if (!column.calculated) noteDistinct(state.source, column.key, { distinct: result.distinct, rows: result.rows });
		if (matching) noteKnownMatching(matching, Number(result.rows), "from the column profile");
		share?.settle(statisticsTotals(result));
	} catch (error) {
		if (error.name === "AbortError" || current.signal.aborted) return;
		shown = { ...shown, status: "failed", error: error.message };
	} finally {
		if (controller === current) controller = null;
		// Aborted or failed: the summary keeps to the loaded rows, as before.
		share?.settle(null);
		if (sharing === share) sharing = null;
	}
	renderColumnStatsPanel();
}

// The most characters a figure fits half the panel with.
const longestCardValue = 20;

function summaryRow({ label, value, title }) {
	const row = document.createElement("div");
	const name = document.createElement("dt");
	const amount = document.createElement("dd");
	name.textContent = label;
	amount.textContent = value;
	if (title) amount.title = title;
	// A large total takes the panel's width rather than wrap onto two lines.
	if (String(value).length > longestCardValue) row.className = "wide";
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

const expectedKey = (column) => `${state.source}\u001f${column.key}`;
const filtered = () => Boolean(state.search) || (state.filters || []).length > 0;

function describeComparison(label, total, expected, column) {
	const comparison = controlComparison(total, expected);
	if (comparison.status === "match") return { className: "match", text: `Matches the ${label}` };
	if (comparison.status !== "differs") return { className: comparison.status, text: "" };
	const sign = comparison.difference.startsWith("-") ? "" : "+";
	return { className: "differs", text: `The ${label} is ${sign}${formatStatisticValue(comparison.difference, "number", column)} from your figure` };
}

// renderControlTotal shows the check beside a number column's sum: the total of the
// matching rows, and on request the total of the whole table, each compared with the
// figure typed in.
function renderControlTotal(result, column) {
	const box = elements.controlTotal;
	if (!box) return;
	const hasSum = result.sum !== null && result.sum !== undefined;
	box.hidden = !hasSum;
	if (!hasSum) return;
	const expected = expectedFigures.get(expectedKey(column)) ?? "";
	if (elements.controlExpected.value !== expected) elements.controlExpected.value = expected;
	const lines = [];
	const matching = describeComparison(filtered() ? "sum of the matching rows" : "sum of the table", result.sum, expected, column);
	const typed = expected.trim() !== "";
	if (typed && controlComparison(result.sum, expected).status === "invalid") {
		elements.controlResult.className = "invalid";
		elements.controlResult.textContent = "Type the figure as a number, for example 1,234,567.89";
	} else {
		elements.controlResult.className = typed ? matching.className : "";
		elements.controlResult.textContent = typed ? matching.text : "Type a figure to see how far the sum is from it.";
	}
	const table = tableTotal && tableTotal.key === keyFor(column) && tableTotal.column === column.key ? tableTotal : null;
	elements.controlTableButton.hidden = !filtered() || Boolean(table && table.status === "ready");
	setUnavailable(elements.controlTableButton, table?.status === "loading" ? "Totalling the whole table in Snowflake…" : "");
	if (table?.status === "loading") lines.push("Totalling the whole table…");
	if (table?.status === "failed") lines.push(table.error);
	if (table?.status === "ready") {
		lines.push(`Whole table sum: ${formatStatisticValue(table.sum, "number", column)}`);
		if (typed && controlComparison(table.sum, expected).status !== "invalid") lines.push(describeComparison("whole-table sum", table.sum, expected, column).text);
	}
	elements.controlTableTotal.textContent = lines.join(" · ");
}

async function loadTableTotal() {
	const column = selectedColumn() || shown?.column;
	if (!column) return;
	const question = largeScanQuestion("Totalling the whole table");
	if (question && !(await askLargeScan(question))) return;
	tableController?.abort();
	const current = new AbortController();
	tableController = current;
	const key = keyFor(column);
	tableTotal = { key, column: column.key, status: "loading" };
	renderColumnStatsPanel();
	try {
		const result = await api("/api/v1/column-statistics", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(wholeTableDefinition({ ...state, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }, column)),
			signal: current.signal,
			fallbackMessage: "Could not total the whole table",
		});
		if (current.signal.aborted) return;
		tableTotal = { ...tableTotal, status: "ready", sum: result.sum };
	} catch (error) {
		if (error.name === "AbortError" || current.signal.aborted) return;
		tableTotal = { ...tableTotal, status: "failed", error: error.message };
	} finally {
		if (tableController === current) tableController = null;
	}
	renderColumnStatsPanel();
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
	if (elements.controlTotal) elements.controlTotal.hidden = true;
	setUnavailable(elements.refreshColumnStats, shown.status === "loading" && !stale ? "Statistics are being computed in Snowflake…" : "");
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
	// Snowflake works these out from the table's values, without what was typed over them.
	const typed = overlayKeysOfColumn(state.values || {}, target.key).length + overlayKeysOfColumn(state.formulas || {}, target.key).length;
	const without = typed ? ` · Snowflake values: ${number.format(typed)} typed ${typed === 1 ? "value" : "values"} on this sheet not included` : "";
	elements.columnStatsStatus.textContent = `${scope} · ${number.format(result.elapsedMs)} ms in Snowflake${without}`;
	elements.columnStatsSummary.append(...statisticsSummary(result, target).map(summaryRow));
	renderControlTotal(result, target);
	const chart = statisticsBars(result, target);
	if (!chart.bars.length) return;
	const heading = document.createElement("strong");
	heading.textContent = chart.title;
	elements.columnStatsBars.className = `column-stats-bars${result.kind === "text" ? "" : " bands"}`;
	elements.columnStatsBars.append(heading, ...chart.bars.map(bar));
}

export function registerColumnStatsEvents() {
	registerPanel("column-stats", closeColumnStats);
	elements.columnStatsButton.addEventListener("click", openColumnStats);
	elements.closeColumnStats.addEventListener("click", closeColumnStats);
	elements.controlExpected?.addEventListener("input", () => {
		const column = selectedColumn() || shown?.column;
		if (!column) return;
		expectedFigures.set(expectedKey(column), elements.controlExpected.value);
		renderColumnStatsPanel();
	});
	elements.controlTableButton?.addEventListener("click", loadTableTotal);
	// Compute, once the search was cleared, reads more than was agreed to.
	elements.refreshColumnStats.addEventListener("click", async () => {
		const column = selectedColumn() || shown?.column;
		const question = column ? largeScanQuestion("Column statistics") : null;
		if (question && !(await askLargeScan(question))) return;
		if (column && shown) loadColumnStats(column);
	});
}
