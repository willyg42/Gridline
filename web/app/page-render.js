// Whole-page render: the connected table header, the grid in its detail
// or pivot form, the row count, query stats and side panels.
import { renewFormulaValues } from "./cell-values.js";
import { renderColumnStatsButton } from "./column-stats.js";
import { renderViewsMenu } from "./saved-views.js";
import { applyOutlineDepth } from "./row-density.js";
import { renderBlankSheetControls } from "./blank-sheet.js";
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { compactNumber, number } from "./format.js";
import { currentResultSize, renderMatchingCount, renderPagination } from "./row-count.js";
import { describeGrid, nameGrid } from "./grid-a11y.js";
import { renderColumnPanel } from "./columns-panel.js";
import { renderFilterControls } from "./filters-panel.js";
import { renderPivotGrid, renderPivotPending, showPivotUpdating } from "./pivot-grid.js";
import { paintPivotCells } from "./conditional-format.js";
import { isPivotActive } from "./worksheet-state.js";
import { pivotCellCount } from "./pivot-draft.js";
import { activeConnectedTable } from "./workbook-access.js";
import { checkChartRequest, renderCharts } from "./charts.js";
import { renderSelection } from "./grid-selection.js";
import { setFormattingControlsDisabled } from "./format-toolbar.js";
import { renderPivotFormatting } from "./pivot-value-format.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";
import { renderColumnStatus, renderVirtualRows } from "./grid-render.js";
import { renderFreshness } from "./freshness.js";
import { renderNoRows } from "./no-rows.js";
import { renderPivotSelection } from "./pivot-selection.js";
import { renderUniqueRowsButton } from "./unique-rows.js";
import { pivotTimeText } from "./pivot-timing.js";
import { setLiveText } from "./live-text.js";
import { updateFollowBar } from "./follow-bar.js";
import { windowedPivot } from "./pivot-window.js";

function disableFormattingForSummary() {
	setFormattingControlsDisabled("Formatting is available in detail rows, not in a pivot");
	setLiveText(elements.formattingStatus, "Formatting is available in detail rows", { quiet: true });
}

// renderPivotTime shows only the queries that ran now: a part reused from the
// cache keeps no old time.
export function renderPivotTime() {
	const time = pivotTimeText(state.pivotResult, (value) => number.format(value));
	elements.queryTime.textContent = time.text;
	elements.queryTime.title = time.title;
}

// clearPivotFigures empties the tiles on a pivot sheet with no pivot to show,
// which would keep the figures of the sheet shown before.
function clearPivotFigures() {
	elements.queryTime.textContent = "—";
	elements.queryTime.title = "";
	elements.activeColumnCount.textContent = "No pivot yet";
	elements.visibleRows.title = "";
	showQueryId("");
	renderFreshness();
}

function renderPivotSummary() {
	renderPivotGrid();
	paintPivotCells();
	renderCharts();
	renderPivotTime();
	showQueryId(state.pivotResult.leaf.queryId);
	renderFreshness();
	// The cells drawn: every value of every row shown (an Other row too), not
	// the groups read, so a second value doubles it. The totals are not counted.
	// The tooltip says how many have rows, which is what the cell limit and the
	// banner count.
	const truncated = Boolean(state.pivotResult.leaf.truncated);
	const count = pivotCellCount(state.pivot, state.pivotResult, drawnPivotCells(elements.body));
	elements.activeColumnCount.textContent = `${number.format(count.rows)} ${count.rows === 1 ? "value" : "values"} in the pivot`;
	setUnavailable(elements.previous, "A pivot table is one page");
	setUnavailable(elements.next, "A pivot table is one page");
	elements.visibleRows.textContent = truncated ? `${count.cells} · cell limit reached` : count.cells;
	elements.visibleRows.title = truncated
		? "Cells counted here are the combinations of the row and column fields that have rows, whatever the values shown for each"
		: count.withRows ? `Every value shown, with empty ones and subtotals but not grand totals. ${number.format(count.withRows)} ${count.withRows === 1 ? "combination" : "combinations"} of the row and column fields ${count.withRows === 1 ? "has" : "have"} rows, which is what the cell limit counts` : "Every value in the pivot's rows and columns; totals are not counted";
	renderPivotSelection();
	renderPivotFormatting();
	renderColumnStatsButton();
	renderFilterControls();
}

// showQueryId offers, under Query time, the details of the query: what
// Snowflake ran and its ID, to give a Snowflake admin, in the SQL dialog.
// The ID itself is in the tooltip, not spelled out in the header.
function showQueryId(id) {
	const text = String(id || "");
	elements.queryId.textContent = text ? "Query details" : "Waiting to query";
	elements.queryId.disabled = !text;
	elements.queryId.title = text ? `See what Snowflake ran for this, with its query ID for your Snowflake admin (${text}). Query history lists every query.` : "";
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
	// Nothing to draw before a page has arrived (clearing a pivot while a page
	// loads, say); the page renders when it comes.
	if (!state.page) return;
	const { rows } = state.page;
	renewFormulaValues();
	renderConnectedTableHeader();
	updateFollowBar();
	renderBlankSheetControls();
	renderViewsMenu();
	nameGrid(elements.connectedTableName?.value);
	renderMatchingCount();
	// Every worksheet shows its own table's count, a pivot's included; left
	// alone it would keep the last worksheet's (a blank sheet's 1,000).
	renderRowCount();
	renderUniqueRowsButton();
	const pivotPending = !state.pivotResult && isPivotActive(state.pivot);
	// A sheet made for a pivot shows a prompt, not its rows, until fields are chosen.
	const pivotUnbuilt = !state.pivotResult && !pivotPending && Boolean(activeConnectedTable()?.pivotSheet);
	elements.connectedTableFrame.classList.toggle("summary-view", Boolean(state.pivotResult) || pivotPending || pivotUnbuilt);
	elements.connectedTableFrame.classList.toggle("pivot-stale", Boolean(state.pivotResult && state.pivotStale));
	// The old pivot stays, greyed and at rest, while the new one is built.
	const updating = pivotPending && showPivotUpdating();
	elements.connectedTableFrame.classList.toggle("pivot-updating", updating || Boolean(state.pivotResult && state.pivotStale && state.pivotStatus === "building"));
	elements.head.inert = updating;
	elements.body.inert = updating;
	elements.pivotBanner.hidden = !state.pivotResult && !pivotPending && !pivotUnbuilt;
	// The Pivot button is lit only for a pivot on screen or its panel open, not
	// on a worksheet of rows after leaving a pivot worksheet.
	elements.pivotButton?.classList.toggle("active", !elements.pivotBanner.hidden || !elements.pivotPanel?.hidden);
	renderNoRows();
	if (pivotPending || pivotUnbuilt) checkChartRequest();
	// The rows behind a pivot are not what a pivot worksheet shows, so until the
	// pivot arrives the grid says it is building rather than showing them.
	if (updating) {
		renderColumnStatsButton();
		renderFilterControls();
		return;
	}
	if (pivotPending || pivotUnbuilt) {
		applyOutlineDepth(0);
		clearPivotFigures();
		renderPivotPending(pivotUnbuilt ? "unbuilt" : state.pivotStatus);
		renderColumnStatsButton();
		disableFormattingForSummary();
		// The chips show this worksheet's filters, not the last one's.
		renderFilterControls();
		return;
	}
	if (state.pivotResult) {
		// A pivot has no column outline above its headings.
		applyOutlineDepth(0);
		renderPivotSummary();
		return;
	}
	elements.visibleRows.title = "";
	describeGrid({ rows: currentResultSize()?.exact ? currentResultSize().rows : null, columns: state.page.columns.length + 1 });
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualColumnWindow = { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" };
	renderVirtualRows(true);
	elements.queryTime.textContent = `${state.page.elapsedMs} ms`;
	elements.queryTime.title = "";
	showQueryId(state.page.queryId);
	renderFreshness();
	renderColumnStatus();
	renderPagination();
	renderFilterControls();
	if (!elements.columnsPanel.hidden) renderColumnPanel();
	renderSelection(false);
	renderCharts();
}

// drawnPivotCells counts a pivot's value cells as drawn: its rows, the grand
// total left out, times the values in each, which are the column cells or,
// with no column field, the row's own totals.
export function drawnPivotCells(body) {
	const whole = body === elements.body ? windowedPivot() : null;
	if (whole) {
		// Every row has the same value cells, so one tells for all of them.
		const rows = whole.plan.length + whole.tail.filter((row) => !row.classList.contains("pivot-total-row") && row.querySelector("td.pivot-value")).length;
		const valued = (whole.lines[0] || []).filter((cell) => cell.classList.contains("pivot-value"));
		return rows * (valued.filter((cell) => !cell.classList.contains("pivot-total-cell")).length || valued.length);
	}
	const rows = [...(body?.querySelectorAll?.("tr:not(.pivot-total-row)") || [])].filter((row) => row.querySelector("td.pivot-value"));
	if (!rows.length) return 0;
	const values = rows[0].querySelectorAll("td.pivot-value:not(.pivot-total-cell)").length || rows[0].querySelectorAll("td.pivot-value").length;
	return rows.length * values;
}
