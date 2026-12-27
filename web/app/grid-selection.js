// Selecting cells, rows and columns: moving the selection, painting it onto the
// rendered grid, and the count/sum/average summary under the grid.
import { elements } from "./elements.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { keepListPickerAt, renderListButton } from "./validation.js";
import { errorExplanation, formulaProblem } from "./error-hints.js";
import { refreshFormulaHighlight } from "./formula-highlight.js";
import { state, virtualRowHeight, virtualHeaderHeight } from "./state.js";
import { actions } from "./actions.js";
import { revealingScrollLeft, rowNumberWidth } from "./column-layout.js";
import { columnIndexToLetters } from "./globals.js";
import { booleanText, formatNumericValue, formatSummaryNumber, number } from "./format.js";
import { formatWithCode } from "./number-format-code.js";
import { activeCellOf, cellCount, clampIndex, rangeReference, selectionBoundsFor } from "./selection.js";
import { calculatedFormulaForCell, columnFormatFor, formatForCell, formulaForCell, getCellValue, hiddenColumnReason, overlayForCell } from "./cell-values.js";
import { renderFreezeLabel } from "./columns-panel.js";
import { renderColumnStatsButton } from "./column-stats.js";
import { wholeColumnTotals } from "./column-totals.js";
import { totalsColumns, totalsParts, typedCountText } from "./column-totals-model.js";
import { overlayKeysOfColumn } from "./calculated-column-model.js";
import { pointAtActiveCell } from "./grid-a11y.js";
import { nameForSelection } from "./name-manager.js";
import { renderProtection } from "./protection.js";
import { setLiveText } from "./live-text.js";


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

// The whole-row, whole-column and select-all choices keep an active cell as a
// spreadsheet does: the first cell of a clicked row or column, or the cell
// that was active for Shift+Space, Ctrl+Space and Ctrl+A. The selection's
// bounds come from its mode, so only the active cell (focus) moves.
export function selectRow(row, extend = false, activeColumn = 0) {
	row = clampRow(row);
	const anchorRow = extend ? state.selection.anchorRow : row;
	state.selection = { mode: "rows", anchorRow, anchorColumn: Math.max(0, state.page.columns.length - 1), focusRow: row, focusColumn: clampColumn(activeColumn) };
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

export function selectColumn(column, extend = false, activeRow = 0) {
	column = clampColumn(column);
	const anchorColumn = extend ? state.selection.anchorColumn : column;
	state.selection = { mode: "columns", anchorRow: Math.max(0, state.page.rows.length - 1), anchorColumn, focusRow: clampRow(activeRow), focusColumn: column };
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

export function selectAllCells() {
	if (!state.page?.rows.length || !state.page.columns.length) return;
	const { row: focusRow, column: focusColumn } = activeCell();
	state.selection = {
		mode: "all", anchorRow: state.page.rows.length - 1, anchorColumn: state.page.columns.length - 1,
		focusRow: clampRow(focusRow), focusColumn: clampColumn(focusColumn),
	};
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

export function clampRow(row) {
	return clampIndex(row, state.page.rows.length);
}

// activeCell is the cell typing goes into, by loaded row and column index.
export function activeCell() {
	const { row, column } = activeCellOf(state.selection, state.pageRowNumbers);
	return { row: clampRow(row), column: clampColumn(column) };
}

export function clampColumn(column) {
	return clampIndex(column, state.page.columns.length);
}

export function selectionBounds() {
	return selectionBoundsFor(state.selection, state.page.rows.length, state.page.columns.length, state.selection.span ? state.pageRowNumbers : null);
}

// Separate cells, as Go To Special selects them, are kept by row number and
// column key, so they survive pages loading around them. The active cell is
// the first of them; once it moves they are no longer selected.
export function selectSeparateCells(cells) {
	if (!state.page?.rows.length || !cells.length) return;
	const [first] = cells;
	state.selection = {
		mode: "cells", anchorRow: first.row, anchorColumn: first.column, focusRow: first.row, focusColumn: first.column,
		picked: {
			row: actions.globalRowNumber(first.row), key: state.page.columns[first.column].key,
			cells: cells.map(({ row, column }) => ({ row: actions.globalRowNumber(row), key: state.page.columns[column].key })),
		},
	};
	renderSelection(true);
	elements.grid.focus({ preventScroll: true });
}

// pickedCells lists the separate cells selected that are loaded, by row and
// column index, or null when the selection is one block.
export function pickedCells() {
	const { picked, anchorRow, anchorColumn, focusRow, focusColumn } = state.selection;
	if (!picked || !state.page?.rows.length) return null;
	const active = state.page.columns[focusColumn]?.key;
	if (anchorRow !== focusRow || anchorColumn !== focusColumn || active !== picked.key || actions.globalRowNumber(focusRow) !== picked.row) {
		delete state.selection.picked;
		return null;
	}
	const rows = new Map(state.page.rows.map((_, row) => [actions.globalRowNumber(row), row]));
	const columns = new Map(state.page.columns.map((column, index) => [column.key, index]));
	return picked.cells
		.filter((cell) => rows.has(cell.row) && columns.has(cell.key))
		.map((cell) => ({ row: rows.get(cell.row), column: columns.get(cell.key) }));
}

// selectedCells lists every selected cell by row and column index: the
// separate cells Go To Special selected, or each cell of the block.
export function selectedCells(bounds = selectionBounds()) {
	const picked = pickedCells();
	if (picked) return picked;
	const cells = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) cells.push({ row, column });
	}
	return cells;
}

// refuseSeparateCells explains, and returns true, when a command that needs
// one block of cells is used on separate cells.
export function refuseSeparateCells(command) {
	if (!pickedCells()) return false;
	actions.showToast(`${command} works on one block of cells. Select a block, or use Delete, formatting or Ctrl+Enter on these cells.`);
	return true;
}

// revealFocusColumn scrolls across, and only across, until the active
// column is wholly in view past any frozen columns: a heading pressed or
// right-clicked at the grid's edge comes into view as a spreadsheet's does.
export function revealFocusColumn() {
	if (!state.page?.columns?.length) return false;
	return scrollColumnIntoView(clampColumn(state.selection.focusColumn));
}

// scrollColumnIntoView brings a column wholly into view past the row numbers
// and any frozen columns, from the widths alone, so a column drawn ahead of
// the right edge (or a calculated one) is measured the same as any other.
// With frozen columns it lands on a column's start, as the wheel does.
function scrollColumnIntoView(columnIndex) {
	const column = state.page.columns[columnIndex];
	if (!column || column.pinned) return false;
	const scrollLeft = Number(elements.grid.scrollLeft) || 0;
	const nextScrollLeft = revealingScrollLeft(state.page.columns, columnIndex, {
		scrollLeft, viewportWidth: Number(elements.grid.clientWidth) || 0, gutter: rowNumberWidth(state.pageRowNumbers?.at?.(-1)), maxScroll: elements.grid.scrollWidth - elements.grid.clientWidth,
	});
	if (Math.abs(nextScrollLeft - scrollLeft) < 1) return false;
	elements.grid.scrollLeft = Math.max(0, nextScrollLeft);
	actions.renderVirtualRows(true);
	return true;
}

// revealFirstColumns scrolls back to the first columns, for Home and Ctrl+Home
// onto a frozen column: that cell is always in view, so nothing else would
// bring the first column past the frozen ones back.
export function revealFirstColumns() {
	if (!state.page?.columns?.[0]?.pinned || !(elements.grid.scrollLeft > 0)) return false;
	elements.grid.scrollLeft = 0;
	actions.renderVirtualRows(true);
	return true;
}

export function renderSelection(scroll = false, options = {}) {
	if (!state.page?.rows.length || !state.page.columns.length) {
		setLiveText(elements.selectionSummary, "No cells selected", { quiet: true });
		// With no rows there is no cell: the name box and formula bar do not
		// keep the last result's range and value.
		if (state.page && !(state.pivotResult && !elements.pivotBanner.hidden) && document.activeElement !== elements.reference && document.activeElement !== elements.formula) {
			elements.reference.value = "";
			elements.formula.value = "";
			elements.formula.classList?.remove?.("has-formula");
			renderFormulaError(null, "");
		}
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
	// Sideways the grid scrolls itself, even to a column already drawn past
	// the right edge: the browser's own scrolling would stop part-way across a
	// column, which the frozen-column snap then rounds back out of view.
	if (scroll) scrollColumnIntoView(state.selection.focusColumn);
	document.querySelectorAll("#dataGrid .fill-handle").forEach((element) => element.remove());
	document.querySelectorAll("#dataGrid .range-selected, #dataGrid .active-cell, #dataGrid .range-top, #dataGrid .range-bottom, #dataGrid .range-left, #dataGrid .range-right, #dataGrid .range-fill-corner, #dataGrid .fill-preview, #dataGrid .header-selected")
		.forEach((element) => element.classList.remove("range-selected", "active-cell", "range-top", "range-bottom", "range-left", "range-right", "range-fill-corner", "fill-preview", "header-selected"));
	const bounds = selectionBounds();
	const picked = pickedCells();
	if (picked) renderPickedCells(picked);
	const renderedStart = Math.max(bounds.startRow, state.virtualWindow.start);
	const renderedEnd = picked ? -1 : Math.min(bounds.endRow, Math.max(state.virtualWindow.start - 1, state.virtualWindow.end - 1));
	const renderedColumns = picked ? [] : state.virtualColumnWindow.renderedIndices.filter((column) => column >= bounds.startColumn && column <= bounds.endColumn);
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
	// The active cell, which typing goes into, is where a range began; the view
	// follows its far end, which Shift and the arrows move.
	const { row: activeRow, column: activeColumn } = activeCell();
	const farCell = elements.body.querySelector(`td[data-row="${clampRow(state.selection.focusRow)}"][data-column="${clampColumn(state.selection.focusColumn)}"]`);
	const activeElement = elements.body.querySelector(`td[data-row="${activeRow}"][data-column="${activeColumn}"]`);
	activeElement?.classList.add("active-cell");
	elements.body.querySelectorAll?.(".validation-list-button").forEach((button) => button.remove());
	elements.body.querySelectorAll?.(".has-list-button").forEach((cell) => {
		cell.classList.remove("has-list-button");
		cell.removeAttribute("aria-haspopup");
		cell.removeAttribute("aria-keyshortcuts");
	});
	keepListPickerAt(activeRow, activeColumn);
	renderListButton(activeElement, activeRow, activeColumn);
	// Screen readers follow the cell the keys move; the selected cells say so.
	elements.body.querySelectorAll?.('[aria-selected="true"]').forEach((cell) => cell.setAttribute("aria-selected", "false"));
	elements.body.querySelectorAll?.("td.range-selected").forEach((cell) => cell.setAttribute("aria-selected", "true"));
	pointAtActiveCell(farCell);
	if (state.selection.mode === "cells" && !picked) {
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
	if (scroll && farCell) {
		// Up and down only: across was settled above.
		const scrollLeft = elements.grid.scrollLeft;
		farCell.scrollIntoView({ block: "nearest", inline: "nearest" });
		if (elements.grid.scrollLeft !== scrollLeft) elements.grid.scrollLeft = scrollLeft;
	}
	actions.renderFormattingToolbar(bounds);
	if (options.updateInspector === false) {
		// Redrawn rows leave the formula bar alone, but the note beside it follows
		// the cell, so a #BUSY! answered from Snowflake does not linger there.
		if (!(state.pivotResult && !elements.pivotBanner.hidden)) {
			const value = getCellValue(activeRow, activeColumn);
			renderFormulaError(value, value === "#REF!" ? hiddenColumnReason(formulaForCell(activeRow, activeColumn)) : formulaProblem(value, formulaForCell(activeRow, activeColumn)?.expression));
		}
		return;
	}
	renderProtection();
	// A pivot on screen fills the formula bar from its own active cell.
	if (state.pivotResult && !elements.pivotBanner.hidden) return;
	const formula = formulaForCell(activeRow, activeColumn);
	const value = getCellValue(activeRow, activeColumn);
	elements.reference.value = nameForSelection() || currentSelectionReference();
	// A calculated column's cell holds the column's formula, as a spreadsheet's
	// formula cell does; the grid shows its value.
	const expression = formula?.expression || calculatedFormulaForCell(activeRow, activeColumn);
	elements.formula.value = expression || (value === null || value === undefined ? "" : booleanText(value));
	elements.formula.classList.toggle("has-formula", Boolean(expression));
	renderFormulaError(value, value === "#REF!" ? hiddenColumnReason(formula) : formulaProblem(value, formula?.expression));
	state.formulaEditing = false;
	refreshFormulaHighlight();
	// The first summary of a sheet that loads or comes back is written
	// quietly: its rows are said once, by the grid's announcer. A selection
	// the person then makes is read out.
	const shown = elements.selectionSummary?.textContent || "";
	quietSummary = !shown || shown === initialSummary;
	try {
		renderSelectionSummary(bounds);
	} finally {
		quietSummary = false;
	}
}

const initialSummary = "Select cells to summarize";
let quietSummary = false;
// One cell's figures only repeat its value, which the screen reader has just
// read, so they are shown but not said; a range's are said.
const oneCell = () => state.selection.mode === "cells" && !state.selection.span && selectedCellCount() === 1;
const writeSummary = (text) => setLiveText(elements.selectionSummary, text, { quiet: quietSummary || oneCell() });

// renderPickedCells outlines each of the separate cells that are drawn, and
// marks their row and column headings.
function renderPickedCells(cells) {
	const rows = new Set();
	const columns = new Set();
	for (const { row, column } of cells) {
		if (row < state.virtualWindow.start || row >= state.virtualWindow.end) continue;
		const cell = elements.body.querySelector(`td[data-row="${row}"][data-column="${column}"]`);
		if (!cell) continue;
		cell.classList.add("range-selected", "range-top", "range-bottom", "range-left", "range-right");
		rows.add(row);
		columns.add(column);
	}
	for (const row of rows) elements.body.querySelector(`[data-row-header="${row}"]`)?.classList.add("header-selected");
	for (const column of columns) elements.head.querySelector(`th[data-column="${column}"]`)?.classList.add("header-selected");
}

// renderFormulaError explains an error in the active cell at the end of the
// formula bar, so the reason is on screen without hovering.
export function renderFormulaError(value, reason = "") {
	const target = elements.formulaError;
	if (!target) return;
	const explanation = errorExplanation(value, { first: state.pageRowNumbers?.[0], last: state.pageRowNumbers?.at(-1) }, reason);
	target.hidden = !explanation;
	target.replaceChildren();
	if (!explanation) return void (target.title = "");
	// A declined whole-table read can be asked again here: what F2 then Enter does.
	if (explanation.code === "#BLOCKED!") {
		const ask = document.createElement("button");
		ask.type = "button";
		ask.className = "formula-error-action";
		ask.dataset.askAgain = "";
		ask.textContent = "Ask again";
		ask.title = "Ask again whether to read the whole table for this formula";
		target.append(ask);
	}
	const text = document.createElement("span");
	text.textContent = `${explanation.code} ${explanation.summary}`;
	target.append(text);
	target.title = explanation?.full || "";
}

// shownFormatKey names how a cell shows a number, so a selection can tell
// whether all its numbers look alike.
function shownFormatKey(column, cellFormat) {
	return JSON.stringify([column.type, column.format || "", cellFormat?.numberFormat || "", cellFormat?.decimals ?? "", cellFormat?.code || "", Boolean(column.calculated)]);
}

// summaryFormatter shows a selection's sum, average, minimum and maximum the
// way its cells show numbers (currency, percent, a chosen number of decimals
// or a format code) when they all show them alike, as other spreadsheets do.
// Plain numbers, or a mix, keep the summary's own decimals.
export function summaryFormatter(sample) {
	if (!sample) return formatSummaryNumber;
	const { column, cellFormat } = sample;
	const plain = column.type === "number" && !cellFormat?.numberFormat && !Number.isInteger(cellFormat?.decimals);
	// A calculated number is shown rounded (0.33, not 0.333333), and so is its
	// sum and average, as a sheet's status bar follows the cells' format.
	if (plain && column.calculated) return (value) => formatNumericValue(value, "number", undefined, true);
	if (plain) return formatSummaryNumber;
	if (cellFormat?.numberFormat === "custom") return (value) => formatWithCode(value, cellFormat.code)?.text ?? formatSummaryNumber(value);
	const kind = cellFormat?.numberFormat || column.type;
	if (!["currency", "number", "percent"].includes(kind)) return formatSummaryNumber;
	// The cell's own rule: chosen decimals, or two for a column set to Number.
	const decimals = Number.isInteger(cellFormat?.decimals) ? cellFormat.decimals : cellFormat?.numberFormat === "number" ? 2 : undefined;
	return (value) => formatNumericValue(value, kind, decimals, Boolean(column.calculated));
}

// totalsFormatter shows whole-column totals the way the selected columns show
// their numbers (each column's type and the format set on it), when they all
// show them alike, as the loaded rows' summary does.
function totalsFormatter(bounds) {
	let sample = null;
	for (let index = bounds.startColumn; index <= bounds.endColumn; index += 1) {
		const column = state.page.columns[index];
		if (!column || !["number", "currency", "percent"].includes(column.type)) continue;
		const shown = { column, cellFormat: columnFormatFor(column.key) };
		if (!sample) sample = shown;
		else if (shownFormatKey(sample.column, sample.cellFormat) !== shownFormatKey(shown.column, shown.cellFormat)) return summaryFormatter(null);
	}
	return summaryFormatter(sample);
}

export function renderSelectionSummary(bounds) {
	// A whole-column total can finish after the grid's page has gone (a pivot
	// or another worksheet is shown); there is nothing to describe then.
	if (!state.page) return;
	// The rows asked for could not be read: the ones behind the message are the
	// view before, and their figures are not this search's or these filters'.
	if (state.connectedTableError) {
		setLiveText(elements.selectionSummary, "", { quiet: true });
		return;
	}
	bounds ??= selectionBounds();
	if (state.selection.span && renderSpanSummary(bounds)) return;
	const picked = pickedCells();
	// A blank sheet's rows are all loaded, so there is nothing more to total.
	const partial = !picked && !isBlankSheetSource(state.source) && (coversLoadedRowsOnly(bounds) || Boolean(state.selection.span));
	const columns = partial ? totalsColumns({ mode: state.selection.mode, startColumn: bounds.startColumn, endColumn: bounds.endColumn, columns: state.page.columns, supportsWarehouseFormulas: state.page.supportsWarehouseFormulas === true }) : null;
	const whole = columns ? wholeColumnTotals(columns, () => renderSelectionSummary()) : null;
	if (whole?.status === "ready") {
		writeSummary(totalsParts(whole.totals, (value) => number.format(value), totalsFormatter(bounds), null, typedIn(columns)).join("  ·  "));
		renderColumnStatsButton();
		return;
	}
	let count = 0;
	const numericValues = [];
	let sample = null;
	let mixed = false;
	// Typed values in a sum of loaded cells are in it, and it says so.
	const anyTyped = !isBlankSheetSource(state.source) && [state.values, state.formulas].some((store) => Object.keys(store || {}).length);
	let typed = 0;
	for (const { row, column } of selectedCells(bounds)) {
		const value = getCellValue(row, column);
		if (anyTyped && overlayForCell(row, column)) typed += 1;
		if (value !== null && value !== undefined && value !== "") count += 1;
		const type = state.page.columns[column].type;
		// A blank sheet's general cells add up when they hold a number.
		const numericCell = ["number", "currency", "percent"].includes(type) || (type === "general" && typeof value === "number");
		if (value !== null && value !== undefined && value !== "" && numericCell) {
			const numeric = typeof value === "number" ? value : Number(value);
			if (Number.isFinite(numeric)) {
				numericValues.push(numeric);
				const shown = { column: state.page.columns[column], cellFormat: formatForCell(row, column) };
				if (!sample) sample = shown;
				else if (!mixed && shownFormatKey(sample.column, sample.cellFormat) !== shownFormatKey(shown.column, shown.cellFormat)) mixed = true;
			}
		}
	}
	const formatValue = summaryFormatter(mixed ? null : sample);
	const parts = [`Count ${number.format(count)}`];
	if (picked) parts.unshift(picked.length === 1 ? "1 cell" : `${number.format(picked.length)} separate cells`);
	if (typed && !oneCell()) parts.push(`Includes ${typedCountText(typed)}`);
	if (numericValues.length) {
		const sum = numericValues.reduce((total, value) => total + value, 0);
		parts.push(`Sum ${formatValue(sum)}`);
		parts.push(`Average ${formatValue(sum / numericValues.length)}`);
		parts.push(`Min ${formatValue(Math.min(...numericValues))}`);
		parts.push(`Max ${formatValue(Math.max(...numericValues))}`);
	}
	if (partial) parts.unshift(`Loaded rows only (${number.format(state.page.rows.length)})${whole?.status === "loading" ? ", totalling all rows…" : ""}`);
	if (whole?.status === "failed") parts.push(whole.error);
	writeSummary(parts.join("  ·  "));
	renderColumnStatsButton();
}

// typedIn counts the values and formulas typed over cells of these columns
// on this sheet, which a Snowflake total does not hold.
function typedIn(columnKeys) {
	let count = 0;
	for (const key of columnKeys) count += overlayKeysOfColumn(state.values || {}, key).length + overlayKeysOfColumn(state.formulas || {}, key).length;
	return count;
}

// renderSpanSummary sums a selection that runs past the loaded rows over the
// rows it covers, in Snowflake. Returns false where that cannot be asked, so
// the loaded rows are summed instead, and say so.
function renderSpanSummary(bounds) {
	const { span } = state.selection;
	const columns = totalsColumns({ mode: "columns", startColumn: bounds.startColumn, endColumn: bounds.endColumn, columns: state.page.columns, supportsWarehouseFormulas: state.page.supportsWarehouseFormulas === true });
	const whole = columns ? wholeColumnTotals(columns, () => renderSelectionSummary(), { rows: { from: span.from, to: span.to } }) : null;
	if (whole?.status === "ready") {
		writeSummary(totalsParts(whole.totals, (value) => number.format(value), totalsFormatter(bounds), span, typedIn(columns)).join("  ·  "));
		renderColumnStatsButton();
		return true;
	}
	if (whole?.status === "loading") {
		writeSummary(`Rows ${number.format(span.from)}–${number.format(span.to)}  ·  totalling in Snowflake…`);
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
	return pickedCells()?.length ?? cellCount(bounds);
}

// currentSelectionReference names the selected range the way a spreadsheet does ("B3:D9").
export function currentSelectionReference() {
	if (!state.page?.rows.length || !state.page.columns.length) return "A1";
	const bounds = selectionBounds();
	const { span } = state.selection;
	if (span) return `${columnIndexToLetters(bounds.startColumn)}${span.from}:${columnIndexToLetters(bounds.endColumn)}${span.to}`;
	return rangeReference(bounds, columnIndexToLetters, actions.globalRowNumber);
}
