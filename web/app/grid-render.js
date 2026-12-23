// Drawing the grid: the virtualized header and body rows, spacers for the rows
// and columns that are not rendered, and how one cell's value is shown.
import { calculateColumnWindow, calculateVirtualWindow, columnIndexToLetters } from "./globals.js";
import { elements } from "./elements.js";
import { showsNullMarker } from "./loading-model.js";
import { state, virtualRowHeight, virtualHeaderHeight, virtualOverscan, virtualColumnOverscan, gridReservedWidth } from "./state.js";
import { actions } from "./actions.js";
import { formatDateValue, formatNumericValue, number } from "./format.js";
import { formatWithCode } from "./number-format-code.js";
import { showToast } from "./toast.js";
import { sortArrow } from "./sort-model.js";
import { columnPinnedOffsets, hiddenRuns, rowNumberWidth } from "./column-layout.js";
import { errorHint } from "./error-hints.js";
import { applyReferenceColour } from "./formula-highlight.js";
import { highlightCell, searchesColumn } from "./search-highlight.js";
import { applyColumnLayoutToPage, applyPinnedCellStyle, showColumns, startColumnResize } from "./columns-panel.js";
import { fitNewColumns } from "./column-fit.js";
import { openFilterPanel } from "./filters-panel.js";
import { calculatedColumnDefinition, openCalculatedColumnDialog } from "./calculated-columns.js";
import { formatForCell, formulaForCell, getCellValue, noteForCell, valueForCell } from "./cell-values.js";
import { invalidMark } from "./validation.js";
import { traceClasses } from "./trace.js";
import { renderSelection, selectAllCells, selectColumn } from "./grid-selection.js";
import { conditionalPainter } from "./conditional-format.js";
import { labelGridRoles } from "./grid-a11y.js";

function gutterWidth() {
	return rowNumberWidth(state.pageRowNumbers?.at(-1));
}

export function renderVirtualRows(force = false) {
	if (!state.page || state.pivotResult) return;
	elements.grid.style.setProperty?.("--row-number-width", `${gutterWidth()}px`);
	// Frozen columns stay at the left, so a cell scrolled into view clears them.
	elements.grid.style.setProperty?.("--frozen-width", `${state.page.columns.filter((column) => column.pinned).reduce((total, column) => total + Number(column.width || 0), 0)}px`);
	const nextRowWindow = calculateVirtualWindow({
		rowCount: state.page.rows.length,
		rowHeight: virtualRowHeight,
		scrollTop: elements.grid.scrollTop,
		viewportHeight: elements.grid.clientHeight,
		overscan: virtualOverscan,
		headerHeight: virtualHeaderHeight,
	});
	const nextColumnWindow = calculateColumnWindow({
		columns: state.page.columns,
		scrollLeft: elements.grid.scrollLeft,
		viewportWidth: elements.grid.clientWidth,
		reservedWidth: gridReservedWidth,
		overscanPixels: virtualColumnOverscan,
	});
	const rowsChanged = nextRowWindow.start !== state.virtualWindow.start || nextRowWindow.end !== state.virtualWindow.end;
	const columnsChanged = nextColumnWindow.signature !== state.virtualColumnWindow.signature;
	if (!force && !rowsChanged && !columnsChanged) return;
	state.virtualWindow = nextRowWindow;
	state.virtualColumnWindow = nextColumnWindow;
	if (force || columnsChanged) elements.head.replaceChildren(buildHeader(nextColumnWindow));
	if (force || columnsChanged) renderColumnStatus();
	const fragment = document.createDocumentFragment();
	const paint = conditionalPainter();
	if (nextRowWindow.topSpacer > 0) fragment.append(buildVirtualSpacer(nextRowWindow.topSpacer));
	for (let rowIndex = nextRowWindow.start; rowIndex < nextRowWindow.end; rowIndex += 1) {
		fragment.append(buildRow(state.page.rows[rowIndex], rowIndex, nextColumnWindow, paint));
	}
	if (nextRowWindow.bottomSpacer > 0) fragment.append(buildVirtualSpacer(nextRowWindow.bottomSpacer));
	elements.body.replaceChildren(fragment);
	labelGridRoles();
	renderSelection(false, { updateInspector: false });
	// Columns drawn for the first time are widened if their name or values are cut off.
	if (force || columnsChanged) fitNewColumns(elements.grid, () => {
		applyColumnLayoutToPage();
		actions.render();
	});
}

export function renderColumnStatus() {
	const renderedColumns = state.virtualColumnWindow.renderedIndices.length;
	const renderStatus = renderedColumns < state.page.columns.length ? `${number.format(renderedColumns)} rendered` : "live data";
	const hiddenCount = state.columnLayout.hidden.filter((key) => state.availableColumns.some((column) => column.key === key)).length;
	elements.activeColumnCount.textContent = `${number.format(state.page.columns.length)} of ${number.format(state.availableColumns.length)} columns${hiddenCount ? ` · ${number.format(hiddenCount)} hidden` : ""} · ${renderStatus}`;
}

function buildVirtualSpacer(height) {
	const row = document.createElement("tr");
	row.className = "virtual-spacer";
	row.setAttribute("aria-hidden", "true");
	const cell = document.createElement("td");
	cell.colSpan = Math.max(2, state.virtualColumnWindow.renderedIndices.length + 4);
	cell.style.height = `${height}px`;
	row.append(cell);
	return row;
}

function buildVirtualColumnSpacer(tagName, width) {
	const cell = document.createElement(tagName);
	cell.className = "virtual-column-spacer";
	cell.setAttribute("aria-hidden", "true");
	cell.style.width = `${width}px`;
	cell.style.minWidth = `${width}px`;
	cell.style.maxWidth = `${width}px`;
	return cell;
}

function appendVirtualizedColumns(row, window, tagName, createCell) {
	window.pinnedIndices.forEach((columnIndex) => row.append(createCell(columnIndex)));
	if (window.leftSpacer > 0) row.append(buildVirtualColumnSpacer(tagName, window.leftSpacer));
	window.visibleIndices.forEach((columnIndex) => row.append(createCell(columnIndex)));
	if (window.rightSpacer > 0) row.append(buildVirtualColumnSpacer(tagName, window.rightSpacer));
}

function buildHeader(window) {
	const columns = state.page.columns;
  const row = document.createElement("tr");
	row.setAttribute("aria-rowindex", "1");
  const corner = document.createElement("th");
  corner.className = "row-number";
	corner.setAttribute("aria-colindex", "1");
  corner.textContent = "#";
	corner.title = "Select all cells on this page";
	corner.addEventListener("mousedown", (event) => {
		if (event.button > 0) return;
		event.preventDefault();
		selectAllCells();
	});
  row.append(corner);
  const pinnedOffsets = columnPinnedOffsets(columns, gutterWidth());
	const runs = hiddenRuns(state.columnLayout, columns.map((column) => column.key));
	const labelOf = (key) => state.availableColumns.find((column) => column.key === key)?.label || key;
  const createCell = (columnIndex) => {
	const column = columns[columnIndex];
    const cell = document.createElement("th");
	// A marker where columns are hidden: before this column, or after the last one.
	for (const [edge, keys] of [["before", runs.before.get(column.key) || []], ["after", columnIndex === columns.length - 1 ? runs.after : []]]) {
		if (!keys.length) continue;
		const marker = document.createElement("button");
		marker.type = "button";
		marker.className = `hidden-columns-marker hidden-columns-${edge}`;
		const names = keys.map(labelOf).join(", ");
		marker.title = `${keys.length} hidden: ${names}. Click to show ${keys.length === 1 ? "it" : "them"}.`;
		marker.setAttribute("aria-label", `Show ${keys.length} hidden column${keys.length === 1 ? "" : "s"}: ${names}`);
		marker.addEventListener("mousedown", (event) => event.stopPropagation());
		marker.addEventListener("click", (event) => {
			event.stopPropagation();
			showColumns(keys);
		});
		cell.append(marker);
	}
    cell.style.width = `${column.width}px`;
	cell.style.minWidth = `${column.width}px`;
	cell.style.maxWidth = `${column.width}px`;
	cell.dataset.columnKey = column.key;
	cell.dataset.column = columnIndex;
	cell.setAttribute("aria-colindex", String(columnIndex + 2));
	// The heading is read by its name and sort, not by its buttons.
	cell.setAttribute("aria-label", column.label);
	const sorted = state.sort === column.key ? state.direction : "";
	if (sorted) cell.setAttribute("aria-sort", sorted === "desc" ? "descending" : "ascending");
	applyReferenceColour(cell, columnIndex);
    if (column.sortable) cell.classList.add("sortable");
	if (column.calculated) cell.classList.add("calculated-column");
	// Number headings line up with the right-aligned values beneath them.
	if (["number", "currency", "percent"].includes(column.type)) cell.classList.add("numeric-heading");
	applyPinnedCellStyle(cell, column, pinnedOffsets);
	const heading = document.createElement("div");
	heading.className = "column-heading";
	const selector = document.createElement("button");
	selector.type = "button";
	selector.className = "column-select-handle";
	selector.textContent = columnIndexToLetters(columnIndex);
	selector.title = `Select ${column.label} column`;
	selector.setAttribute("aria-label", `Select ${column.label} column`);
	selector.addEventListener("mousedown", (event) => {
		if (event.button > 0) return;
		event.preventDefault();
		event.stopPropagation();
		selectColumn(columnIndex, event.shiftKey);
	});
	const label = document.createElement("span");
	label.className = "column-label";
    const arrow = sortArrow(state, column.key);
	label.textContent = column.label + arrow;
	label.title = column.calculated ? column.expression : column.label;
	// Pressing a heading selects its column, as in other spreadsheets; Shift
	// extends, and dragging across headings selects each one passed. Sorting is
	// in the column's ⌁ panel and its right-click menu.
	cell.addEventListener("mousedown", (event) => {
		if (event.button > 0 || event.target.closest?.("button, .column-resizer")) return;
		event.preventDefault();
		selectColumn(columnIndex, event.shiftKey);
		state.draggingColumns = true;
	});
	cell.addEventListener("mouseover", () => {
		if (state.draggingColumns) selectColumn(columnIndex, true);
	});
	const filterButton = document.createElement("button");
	filterButton.type = "button";
	filterButton.className = "column-filter-button";
	if (column.calculated) {
		filterButton.classList.add("calculated-edit-button");
		filterButton.textContent = "fx";
		filterButton.title = `Edit ${column.label}`;
		filterButton.setAttribute("aria-label", `Edit calculated column ${column.label}`);
		filterButton.dataset.calculatedColumnKey = column.key;
		filterButton.addEventListener("click", (event) => {
			event.stopPropagation();
			const definition = calculatedColumnDefinition(event.currentTarget.dataset.calculatedColumnKey);
			if (!definition) {
				showToast(`Could not find calculated column ${column.label}`);
				return;
			}
			openCalculatedColumnDialog(definition);
		});
	} else {
		if (state.filters.some((filter) => filter.column === column.key)) filterButton.classList.add("active");
		filterButton.textContent = "⌁";
		filterButton.title = `Filter ${column.label}`;
		filterButton.setAttribute("aria-label", `Filter ${column.label}`);
		filterButton.addEventListener("click", (event) => {
		  event.stopPropagation();
		  openFilterPanel(column.key);
		});
	}
	heading.append(selector, label, filterButton);
	cell.append(heading);
	const resizer = document.createElement("span");
	resizer.className = "column-resizer";
	resizer.title = `Resize ${column.label}`;
	resizer.addEventListener("mousedown", (event) => startColumnResize(event, column));
	cell.append(resizer);
	return cell;
	};
	appendVirtualizedColumns(row, window, "th", createCell);
	const addColumn = document.createElement("th");
	addColumn.className = "calculated-add-header";
	const addButton = document.createElement("button");
	addButton.type = "button";
	addButton.textContent = "+ Add calculated column";
	addButton.addEventListener("click", () => {
		if (!elements.calculatedColumnDialog.open) openCalculatedColumnDialog();
	});
	addColumn.append(addButton);
	row.append(addColumn);
  return row;
}

function buildRow(rowData, rowIndex, window, paint = null) {
	const columns = state.page.columns;
  const row = document.createElement("tr");
	// Counted from the start of the result, the header being row 1.
	row.setAttribute("aria-rowindex", String(actions.globalRowNumber(rowIndex) + 1));
  const numberCell = document.createElement("td");
  numberCell.className = "row-number";
	numberCell.setAttribute("aria-colindex", "1");
	numberCell.dataset.rowHeader = rowIndex;
	numberCell.textContent = number.format(actions.globalRowNumber(rowIndex));
	numberCell.title = `Select row ${numberCell.textContent}`;
  row.append(numberCell);
  const pinnedOffsets = columnPinnedOffsets(columns, gutterWidth());
  const createCell = (columnIndex) => {
	const column = columns[columnIndex];
    const cell = document.createElement("td");
    cell.dataset.row = rowIndex;
    cell.dataset.column = columnIndex;
	applyReferenceColour(cell, columnIndex, rowIndex);
	const traced = traceClasses(rowIndex, columnIndex);
	if (traced.length) cell.classList.add(...traced);
	cell.setAttribute("aria-colindex", String(columnIndex + 2));
    cell.classList.add(column.type);
    cell.style.width = `${column.width}px`;
	cell.style.minWidth = `${column.width}px`;
	cell.style.maxWidth = `${column.width}px`;
	cell.dataset.columnKey = column.key;
	applyPinnedCellStyle(cell, column, pinnedOffsets);
	const formula = formulaForCell(rowIndex, columnIndex);
	const overlay = valueForCell(rowIndex, columnIndex);
	if (formula) {
		cell.classList.add("formula-cell");
		cell.title = formula.expression;
	} else if (overlay.found) {
		cell.classList.add("overlay-cell");
		cell.title = "Worksheet value overlay · Snowflake source unchanged";
	}
	const cellFormat = formatForCell(rowIndex, columnIndex);
	const value = getCellValue(rowIndex, columnIndex);
	const note = noteForCell(rowIndex, columnIndex);
	if (note) {
		cell.classList.add("has-note");
		cell.setAttribute("aria-description", `Note: ${note}`);
	}
	if (state.showFormulas && formula) {
		cell.classList.add("showing-formula");
		cell.textContent = formula.expression;
	} else {
		setCellContent(cell, value, column.type, column.format, cellFormat, Boolean(column.calculated));
	}
	// A NULL in Snowflake reads "null", so it is never mistaken for an empty text.
	if (showsNullMarker(value, { formula: Boolean(formula), overlay: overlay.found, calculated: Boolean(column.calculated), showingFormula: state.showFormulas && Boolean(formula) })) {
		cell.classList.add("null-value");
		cell.textContent = "null";
		if (!cell.title) cell.title = "No value (NULL) in Snowflake";
	}
	if (state.search && searchesColumn(state.searchColumns, column.key)) highlightCell(cell, state.search, () => document.createElement("mark"));
	const invalid = invalidMark(column, value, overlay.found && !formula);
	if (invalid) {
		cell.classList.add("invalid-value");
		cell.title = invalid;
	}
	const hint = errorHint(value, { first: state.pageRowNumbers?.[0], last: state.pageRowNumbers?.at(-1) });
	if (hint) {
		cell.title = formula ? `${hint}\n${formula.expression}` : hint;
		cell.classList.add("error-value");
	}
	paint?.(cell, column, value);
	return cell;
	};
	appendVirtualizedColumns(row, window, "td", createCell);
	const addColumnSpacer = document.createElement("td");
	addColumnSpacer.className = "calculated-add-cell";
	row.append(addColumnSpacer);
  return row;
}

// Passing decimal text straight to the formatter keeps digits a number would lose.
const plainDecimal = /^-?\d+(\.\d+)?$/;

// Choosing Number gives two decimals, as in other spreadsheets, until the user
// picks a count; Automatic keeps the value as it arrived.
function numberDecimals(numberFormat, cellFormat) {
	if (Number.isInteger(cellFormat?.decimals)) return cellFormat.decimals;
	return cellFormat?.numberFormat === "number" && numberFormat === "number" ? 2 : undefined;
}

// setCustomContent shows a number through its format code and colours it when the code says
// so. A value the code cannot show (text, or a code that no longer parses) is shown as it is.
function setCustomContent(cell, value, code) {
	const shown = formatWithCode(value, code);
	cell.textContent = shown ? shown.text : String(value);
	if (shown?.color) cell.classList.add(`format-color-${shown.color}`);
}

export function setCellContent(cell, value, type, format = "", cellFormat = null, calculated = false) {
	if (cellFormat?.alignment) cell.classList.add(`cell-align-${cellFormat.alignment}`);
	const numberFormat = cellFormat?.numberFormat || (format === "plain" ? "text" : type);
	if (value === null || value === undefined || value === "") cell.textContent = "";
	else if (typeof value === "string" && value.startsWith("#")) cell.textContent = value;
	else if (numberFormat === "text") cell.textContent = String(value);
	else if (cellFormat?.numberFormat === "date") cell.textContent = formatDateValue(value) || String(value);
	else if (cellFormat?.numberFormat === "custom") setCustomContent(cell, value, cellFormat.code);
	else if (["currency", "number", "percent"].includes(numberFormat) && Number.isFinite(Number(value))) cell.textContent = formatNumericValue(typeof value === "string" && plainDecimal.test(value) ? value : Number(value), numberFormat, numberDecimals(numberFormat, cellFormat), calculated);
  else if (!cellFormat?.numberFormat && type === "status") {
    const badge = document.createElement("span");
    badge.className = `status-value ${String(value).toLowerCase().replace(" ", "-")}`;
    badge.textContent = value;
    cell.append(badge);
  } else cell.textContent = value;
}
