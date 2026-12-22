// Selecting cells, rows and columns: moving the selection, painting it onto the
// rendered grid, and the count/sum/average summary under the grid.
import { elements } from "./elements.js";
import { errorExplanation } from "./error-hints.js";
import { refreshFormulaHighlight } from "./formula-highlight.js";
import { state, virtualRowHeight, virtualHeaderHeight, gridReservedWidth } from "./state.js";
import { actions } from "./actions.js";
import { columnIndexToLetters } from "./globals.js";
import { formatSummaryNumber, number } from "./format.js";
import { cellCount, clampIndex, rangeReference, selectionBoundsFor } from "./selection.js";
import { formulaForCell, getCellValue } from "./cell-values.js";
import { renderFreezeLabel } from "./columns-panel.js";
import { renderColumnStatsButton } from "./column-stats.js";
import { wholeColumnTotals } from "./column-totals.js";
import { totalsColumns, totalsParts } from "./column-totals-model.js";import { pointAtActiveCell } from "./grid-a11y.js";
import { nameForSelection } from "./name-manager.js";


export function selectCell(row, column, options = {}) {
	if (!state.page?.rows.length) return;
	row = clampRow(row);
	column = clampColumn(column);
	if (options.extend) {
		state.selection.mode = "cells";
		state.selection.focusRow = row;
		state.selection.focusColumn = column;
	} else {
		state.selection = { mode: "cells", anchorRow: row, anchorColumn: column, focusRow: row, focusColumn: column };
	}
	renderSelection(options.scroll !== false);
	if (options.focus !== false) elements.grid.focus({ preventScroll: true });
}

export function extendCellSelection(row, column, scroll = true) {
	delete state.selection.span;
	state.selection.mode = "cells";
	state.selection.focusRow = clampRow(row);
	state.selection.focusColumn = clampColumn(column);
	renderSelection(scroll);
}

export function selectRow(row, extend = false) {
	row = clampRow(row);
	const anchorRow = extend ? state.selection.anchorRow : row;
	state.selection = { mode: "rows", anchorRow, anchorColumn: 0, focusRow: row, focusColumn: Math.max(0, state.page.columns.length - 1) };
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

export function selectColumn(column, extend = false) {
	column = clampColumn(column);
	const anchorColumn = extend ? state.selection.anchorColumn : column;
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn, focusRow: Math.max(0, state.page.rows.length - 1), focusColumn: column };
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

export function selectAllCells() {
	if (!state.page?.rows.length || !state.page.columns.length) return;
	state.selection = {
		mode: "all", anchorRow: 0, anchorColumn: 0,
		focusRow: state.page.rows.length - 1, focusColumn: state.page.columns.length - 1,
	};
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

export function clampRow(row) {
	return clampIndex(row, state.page.rows.length);
}

export function clampColumn(column) {
	return clampIndex(column, state.page.columns.length);
}

export function selectionBounds() {
	return selectionBoundsFor(state.selection, state.page.rows.length, state.page.columns.length, state.selection.span ? state.pageRowNumbers : null);
}

function scrollColumnIntoView(columnIndex) {
	const column = state.page.columns[columnIndex];
	if (!column || column.pinned) return false;
	const pinnedWidth = state.page.columns.filter((candidate) => candidate.pinned).reduce((total, candidate) => total + candidate.width, 0);
	const availableWidth = Math.max(1, elements.grid.clientWidth - gridReservedWidth - pinnedWidth);
	let offset = 0;
	for (let index = 0; index < columnIndex; index += 1) {
		if (!state.page.columns[index].pinned) offset += state.page.columns[index].width;
	}
	const columnEnd = offset + column.width;
	let nextScrollLeft = elements.grid.scrollLeft;
	if (offset < nextScrollLeft) nextScrollLeft = offset;
	else if (columnEnd > nextScrollLeft + availableWidth) nextScrollLeft = columnEnd - availableWidth;
	if (Math.abs(nextScrollLeft - elements.grid.scrollLeft) < 1) return false;
	elements.grid.scrollLeft = Math.max(0, nextScrollLeft);
	actions.renderVirtualRows(true);
	return true;
}

export function renderSelection(scroll = false, options = {}) {
	if (!state.page?.rows.length || !state.page.columns.length) {
		elements.selectionSummary.textContent = "No cells selected";
		renderColumnStatsButton();
		return;
	}
	state.selection.anchorRow = clampRow(state.selection.anchorRow);
	state.selection.focusRow = clampRow(state.selection.focusRow);
	state.selection.anchorColumn = clampColumn(state.selection.anchorColumn);
	state.selection.focusColumn = clampColumn(state.selection.focusColumn);
	if (elements.columnsPanel?.hidden === false) renderFreezeLabel();
	if (scroll && (state.selection.focusRow < state.virtualWindow.start || state.selection.focusRow >= state.virtualWindow.end)) {
		elements.grid.scrollTop = Math.max(0, virtualHeaderHeight + (state.selection.focusRow * virtualRowHeight) - (elements.grid.clientHeight / 2));
		state.lastGridScrollTop = elements.grid.scrollTop;
		actions.renderVirtualRows(true);
	}
	if (scroll && !state.virtualColumnWindow.renderedIndices.includes(state.selection.focusColumn)) scrollColumnIntoView(state.selection.focusColumn);
	document.querySelectorAll("#dataGrid .fill-handle").forEach((element) => element.remove());
	document.querySelectorAll("#dataGrid .range-selected, #dataGrid .active-cell, #dataGrid .range-top, #dataGrid .range-bottom, #dataGrid .range-left, #dataGrid .range-right, #dataGrid .range-fill-corner, #dataGrid .fill-preview, #dataGrid .header-selected")
		.forEach((element) => element.classList.remove("range-selected", "active-cell", "range-top", "range-bottom", "range-left", "range-right", "range-fill-corner", "fill-preview", "header-selected"));
	const bounds = selectionBounds();
	const renderedStart = Math.max(bounds.startRow, state.virtualWindow.start);
	const renderedEnd = Math.min(bounds.endRow, Math.max(state.virtualWindow.start - 1, state.virtualWindow.end - 1));
	const renderedColumns = state.virtualColumnWindow.renderedIndices.filter((column) => column >= bounds.startColumn && column <= bounds.endColumn);
	for (let row = renderedStart; row <= renderedEnd; row += 1) {
		for (const column of renderedColumns) {
			const cell = elements.body.querySelector(`td[data-row="${row}"][data-column="${column}"]`);
			if (!cell) continue;
			cell.classList.add("range-selected");
			if (row === bounds.startRow) cell.classList.add("range-top");
			if (row === bounds.endRow) cell.classList.add("range-bottom");
			if (column === bounds.startColumn) cell.classList.add("range-left");
			if (column === bounds.endColumn) cell.classList.add("range-right");
		}
	}
	for (let row = renderedStart; row <= renderedEnd; row += 1) {
		elements.body.querySelector(`[data-row-header="${row}"]`)?.classList.add("header-selected");
	}
	for (const column of renderedColumns) {
		elements.head.querySelector(`th[data-column="${column}"]`)?.classList.add("header-selected");
	}
	const activeRow = clampRow(state.selection.focusRow);
	const activeColumn = clampColumn(state.selection.focusColumn);
	const activeCell = elements.body.querySelector(`td[data-row="${activeRow}"][data-column="${activeColumn}"]`);
	activeCell?.classList.add("active-cell");
	// Screen readers follow the active cell; the selected cells say so.
	elements.body.querySelectorAll?.('[aria-selected="true"]').forEach((cell) => cell.setAttribute("aria-selected", "false"));
	elements.body.querySelectorAll?.("td.range-selected").forEach((cell) => cell.setAttribute("aria-selected", "true"));
	pointAtActiveCell(activeCell);
	if (state.selection.mode === "cells") {
		const cornerCell = elements.body.querySelector(`td[data-row="${bounds.endRow}"][data-column="${bounds.endColumn}"]`);
		if (cornerCell) {
			cornerCell.classList.add("range-fill-corner");
			const handle = document.createElement("span");
			handle.className = "fill-handle";
			handle.title = "Drag to fill selection";
			// A mouse handle; Ctrl+D and Ctrl+R fill from the keyboard. Left out of
			// the cell's accessible name, which is its value.
			handle.setAttribute("aria-hidden", "true");
			cornerCell.append(handle);
		}
	}
	if (scroll) activeCell?.scrollIntoView({ block: "nearest", inline: "nearest" });
	actions.renderFormattingToolbar(bounds);
	if (options.updateInspector === false) return;
	const formula = formulaForCell(activeRow, activeColumn);
	const value = getCellValue(activeRow, activeColumn);
	elements.reference.value = nameForSelection() || currentSelectionReference();
	elements.formula.value = formula?.expression || (value === null || value === undefined ? "" : String(value));
	elements.formula.classList.toggle("has-formula", Boolean(formula));
	renderFormulaError(value);
	state.formulaEditing = false;
	refreshFormulaHighlight();
	renderSelectionSummary(bounds);
}

// renderFormulaError explains an error in the active cell at the end of the
// formula bar, so the reason is on screen without hovering.
function renderFormulaError(value) {
	const target = elements.formulaError;
	if (!target) return;
	const explanation = errorExplanation(value, { first: state.pageRowNumbers?.[0], last: state.pageRowNumbers?.at(-1) });
	target.hidden = !explanation;
	target.textContent = explanation ? `${explanation.code} ${explanation.summary}` : "";
	target.title = explanation?.full || "";
}

export function renderSelectionSummary(bounds = selectionBounds()) {
	if (state.selection.span && renderSpanSummary(bounds)) return;
	const partial = coversLoadedRowsOnly(bounds) || Boolean(state.selection.span);
	const columns = partial ? totalsColumns({ mode: state.selection.mode, startColumn: bounds.startColumn, endColumn: bounds.endColumn, columns: state.page.columns, supportsWarehouseFormulas: state.page.supportsWarehouseFormulas === true }) : null;
	const whole = columns ? wholeColumnTotals(columns, () => renderSelectionSummary()) : null;
	if (whole?.status === "ready") {
		elements.selectionSummary.textContent = totalsParts(whole.totals, (value) => number.format(value), formatSummaryNumber).join("  ·  ");
		renderColumnStatsButton();
		return;
	}
	let count = 0;
	const numericValues = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const value = getCellValue(row, column);
			if (value !== null && value !== undefined && value !== "") count += 1;
			const type = state.page.columns[column].type;
			if (value !== null && value !== undefined && value !== "" && ["number", "currency", "percent"].includes(type)) {
				const numeric = typeof value === "number" ? value : Number(value);
				if (Number.isFinite(numeric)) numericValues.push(numeric);
			}
		}
	}
	const parts = [`Count ${number.format(count)}`];
	if (numericValues.length) {
		const sum = numericValues.reduce((total, value) => total + value, 0);
		parts.push(`Sum ${formatSummaryNumber(sum)}`);
		parts.push(`Average ${formatSummaryNumber(sum / numericValues.length)}`);
		parts.push(`Min ${formatSummaryNumber(Math.min(...numericValues))}`);
		parts.push(`Max ${formatSummaryNumber(Math.max(...numericValues))}`);
	}
	if (partial) parts.unshift(`Loaded rows only (${number.format(state.page.rows.length)})${whole?.status === "loading" ? ", totalling all rows…" : ""}`);
	if (whole?.status === "failed") parts.push(whole.error);
	elements.selectionSummary.textContent = parts.join("  ·  ");
	renderColumnStatsButton();
}

// renderSpanSummary sums a selection that runs past the loaded rows over the
// rows it covers, in Snowflake. Returns false where that cannot be asked, so
// the loaded rows are summed instead, and say so.
function renderSpanSummary(bounds) {
	const { span } = state.selection;
	const columns = totalsColumns({ mode: "columns", startColumn: bounds.startColumn, endColumn: bounds.endColumn, columns: state.page.columns, supportsWarehouseFormulas: state.page.supportsWarehouseFormulas === true });
	const whole = columns ? wholeColumnTotals(columns, () => renderSelectionSummary(), { rows: { from: span.from, to: span.to } }) : null;
	if (whole?.status === "ready") {
		elements.selectionSummary.textContent = totalsParts(whole.totals, (value) => number.format(value), formatSummaryNumber, span).join("  ·  ");
		renderColumnStatsButton();
		return true;
	}
	if (whole?.status === "loading") {
		elements.selectionSummary.textContent = `Rows ${number.format(span.from)}–${number.format(span.to)}  ·  totalling in Snowflake…`;
		renderColumnStatsButton();
		return true;
	}
	return false;
}

// A column selection looks like the whole column. When the table has more rows
// than the browser holds, the summary says what it covers.
export function coversLoadedRowsOnly(bounds = selectionBounds()) {
	const page = state.page;
	if (!page?.rows.length || !(page.nextCursor || page.previousCursor)) return false;
	if (state.selection.mode === "columns" || state.selection.mode === "all") return true;
	return page.rows.length > 1 && bounds.startRow === 0 && bounds.endRow === page.rows.length - 1;
}

export function selectedCellCount(bounds = selectionBounds()) {
	return cellCount(bounds);
}

// currentSelectionReference names the selected range the way a spreadsheet does ("B3:D9").
export function currentSelectionReference() {
	if (!state.page?.rows.length || !state.page.columns.length) return "A1";
	const bounds = selectionBounds();
	const { span } = state.selection;
	if (span) return `${columnIndexToLetters(bounds.startColumn)}${span.from}:${columnIndexToLetters(bounds.endColumn)}${span.to}`;
	return rangeReference(bounds, columnIndexToLetters, actions.globalRowNumber);
}
