// Whole-page render: the connected table header, the grid in its detail,
// grouped or pivot form, the row count, query stats and side panels.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { compactNumber, number } from "./format.js";
import { renderMatchingCount, renderPagination } from "./row-count.js";
import { renderColumnPanel } from "./columns-panel.js";
import { renderFilterControls } from "./filters-panel.js";
import { renderGroupedGrid } from "./grouped-grid.js";
import { renderPivotGrid } from "./pivot-grid.js";
import { renderCharts } from "./charts.js";
import { renderSelection } from "./grid-selection.js";
import { setFormattingControlsDisabled } from "./format-toolbar.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";
import { renderColumnStatus, renderVirtualRows } from "./grid-render.js";

function renderSourceLabels() {
	const source = state.page.source || {};
	elements.sourceLocation.textContent = [source.database, source.schema].filter(Boolean).join(" / ") || "DATABASE / SCHEMA";
	elements.sourceTable.textContent = source.table || "TABLE";
	elements.sourceTable.title = [source.database, source.schema, source.table].filter(Boolean).join(".");
}

function disableFormattingForSummary() {
	setFormattingControlsDisabled(true);
	elements.formattingStatus.textContent = "Formatting is available in detail rows";
}

function renderGroupedSummary() {
	renderCharts();
	renderGroupedGrid();
	elements.queryTime.textContent = `${state.groupResult.elapsedMs} ms`;
	elements.queryId.textContent = `Query ${state.groupResult.queryId}`;
	elements.warehouse.textContent = state.groupResult.warehouse;
	elements.activeColumnCount.textContent = `${number.format(state.groupResult.rows.length)} grouped results`;
	elements.previous.disabled = true;
	elements.next.disabled = true;
	elements.visibleRows.textContent = `${number.format(state.groupResult.rows.length)} leaf groups${state.groupResult.truncated ? " · first 500 shown" : ""}`;
	elements.selectionSummary.textContent = "Grouped view · expand or collapse rows";
	disableFormattingForSummary();
	renderFilterControls();
}

function renderPivotSummary() {
	renderPivotGrid();
	renderCharts();
	const results = [state.pivotResult.leaf, state.pivotResult.rowTotals, state.pivotResult.columnTotals, state.pivotResult.grandTotal];
	const elapsed = results.reduce((total, result) => total + Number(result?.elapsedMs || 0), 0);
	elements.queryTime.textContent = `${number.format(elapsed)} ms`;
	elements.queryId.textContent = `Query ${state.pivotResult.leaf.queryId}`;
	elements.warehouse.textContent = state.pivotResult.leaf.warehouse;
	elements.activeColumnCount.textContent = `${number.format(state.pivotResult.leaf.rows.length)} pivot cells`;
	elements.previous.disabled = true;
	elements.next.disabled = true;
	elements.visibleRows.textContent = `${number.format(state.pivotResult.leaf.rows.length)} leaf cells${state.pivotResult.leaf.truncated ? " · first 500 shown" : ""}`;
	elements.selectionSummary.textContent = "Pivot table · double-click a value for detail rows";
	disableFormattingForSummary();
	renderFilterControls();
}

export function renderRowCount() {
	if (state.exactCount !== null) {
		elements.rowCount.textContent = number.format(state.exactCount);
		elements.rowCount.title = `${number.format(state.exactCount)} exact rows`;
	} else if (state.page.countMode === "exact") {
		elements.rowCount.textContent = "Counting…";
	} else if (state.page.countMode === "async") {
		elements.rowCount.textContent = state.countState === "queued" ? "Queued…"
			: state.countState === "failed" ? "Unavailable"
			: "Counting…";
		elements.rowCount.title = state.countState === "failed"
			? "The background exact count failed and can be retried shortly"
			: "The full source table is being counted in the background";
	} else {
		elements.rowCount.textContent = state.page.approximateRows > 0
			? compactNumber(state.page.approximateRows)
			: "Unavailable";
		elements.rowCount.title = state.page.approximateRows > 0
			? `${number.format(state.page.approximateRows)} estimated rows in the full source table`
			: "Full source table count is disabled; set SNOWFLAKE_COUNT_MODE=exact or SNOWFLAKE_APPROXIMATE_ROWS";
	}
}

export function render() {
	const { rows } = state.page;
	state.formulaValueCache.clear();
	renderConnectedTableHeader();
	renderSourceLabels();
	renderMatchingCount();
	elements.connectedTableFrame.classList.toggle("summary-view", Boolean(state.groupResult || state.pivotResult));
	elements.groupBanner.hidden = !state.groupResult;
	elements.pivotBanner.hidden = !state.pivotResult;
	if (state.groupResult) {
		renderGroupedSummary();
		return;
	}
	if (state.pivotResult) {
		renderPivotSummary();
		return;
	}
	elements.dataGrid.setAttribute("aria-rowcount", String(rows.length + 1));
	elements.dataGrid.setAttribute("aria-colcount", String(state.page.columns.length + 1));
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualColumnWindow = { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" };
	renderVirtualRows(true);
	renderRowCount();
	elements.queryTime.textContent = `${state.page.elapsedMs} ms`;
	elements.queryId.textContent = `Query ${state.page.queryId}`;
	elements.warehouse.textContent = state.page.warehouse;
	renderColumnStatus();
	renderPagination();
	renderFilterControls();
	if (!elements.columnsPanel.hidden) renderColumnPanel();
	renderSelection(false);
	renderCharts();
}
