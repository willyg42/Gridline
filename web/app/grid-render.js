// Drawing the grid: the virtualized header and body rows, spacers for the rows
// and columns that are not rendered, and how one cell's value is shown.
import { isEachFormula, isListFormula } from "./list-formula.js";
import { typedInputLabels, typedInputNote } from "./calculated-typed-inputs.js";
import { isPivotActive } from "./worksheet-state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { calculateColumnWindow, calculateVirtualWindow, columnIndexToLetters } from "./globals.js";
import { elements } from "./elements.js";
import { showsNullMarker } from "./loading-model.js";
import { state, virtualRowHeight, virtualHeaderHeight, virtualOverscan, virtualColumnOverscan, gridReservedWidth } from "./state.js";
import { actions } from "./actions.js";
import { columnDecimals } from "./column-decimals.js";
import { booleanText, formatDateValue, formatNumericValue, hasLeadingZero, number } from "./format.js";
import { formatWithCode, withDecimals } from "./number-format-code.js";
import { showToast } from "./toast.js";
import { sortArrow } from "./sort-model.js";
import { columnPinnedOffsets, hiddenRuns, rowNumberWidth } from "./column-layout.js";
import { errorHint } from "./error-hints.js";
import { applyReferenceColour } from "./formula-highlight.js";
import { markPointed } from "./point-outline.js";
import { highlightCell, searchesColumn } from "./search-highlight.js";
import { applyColumnLayoutToPage, applyPinnedCellStyle, openColumnsPanel, showColumns, showOutlineLevel, startColumnResize, toggleColumnGroup } from "./columns-panel.js";
import { restrictedKeys, restrictedSourceText } from "./restricted-columns.js";
import { outlineDepth, outlineMarks } from "./column-groups.js";
import { applyOutlineDepth, outlineRowHeight } from "./row-density.js";
import { fitNewColumns, growColumns } from "./column-fit.js";
import { showCutColumn } from "./cut-column.js";
import { fitFigures, forgetFigures, isFigure, noteFigure, refitCutColumn } from "./number-fit.js";
import { openFilterPanel } from "./filters-panel.js";
import { calculatedColumnDefinition, openCalculatedColumnDialog } from "./calculated-columns.js";
import { formatForCell, formulaCellKey, formulaForCell, getCellValue, errorReason, isEstimate, sheetCellNotes, storedNoteForCell, typedTotalNote, valueForCell, formulaColumns, listAt, listNote, spilledAt, refusedConditional, coveredNote, hiddenReadNote, holdingRows, restrictedUseNote, heldNote } from "./cell-values.js";
import { screenFigure, screenFigureNote } from "./screen-figure.js";
import { hiddenRefusal } from "./sheet-totals.js";
import { pastedBlockNote, pastedCutNote, pastedCutRead, pastedPartialBlockNote, pastedPartialNote, pastedPartialRead } from "./cut-pasted.js";
import { noteMeta, noteOverdue, noteStatus, noteText } from "./cell-notes-model.js";
import { invalidMark } from "./validation.js";
import { traceClasses } from "./trace.js";
import { addsToSelection, opensMenu } from "./selection-areas.js";
import { renderSelection, revealFocusColumn, selectAllCells, selectColumn } from "./grid-selection.js";
import { conditionalPainter } from "./conditional-format.js";
import { labelGridRoles } from "./grid-a11y.js";
import { answeredFrom, firstReferencedCell, firstReferencedRangeStart, isMoneyFormat, isScaledCountFormat, inheritedNumberFormat, inheritedPivotFormat, inheritedSheetColumnFormat } from "./formula-format.js";
import { ratioFormat } from "./formula-ratio.js";
import { spillText } from "./text-spill.js";
import { pivotDataOf, pivotFormatAt, pivotValueFormat } from "./pivot-values.js";
import { sheetColumnTypes } from "./sheet-cells.js";
import { findWorksheet } from "./sheet-references.js";

// pivotDataForSheet is the drawn data of the pivot sheet of that name, or null.
const pivotDataForSheet = (name) => {
	const worksheet = findWorksheet(state.worksheets, name);
	return worksheet ? pivotDataOf(worksheet.id) : null;
};

// shownCellFormat is the format a cell shows: its own, or, for a formula
// with no number format of its own, the format of the pivot value it reads,
// its references' currency or percent, or that of the cell it starts from
// (=B2-C2 over a currency B2 reads as currency, as a spreadsheet's does).
function shownCellFormat(rowIndex, columnIndex, columns, depth = 0) {
	const ownFormat = formatForCell(rowIndex, columnIndex);
	const formula = formulaForCell(rowIndex, columnIndex);
	// A list's money and percentages read as they do in their table.
	const listed = !ownFormat?.numberFormat && (formula ? isListFormula(formula.expression) && listAt(rowIndex, columnIndex) : spilledAt(rowIndex, columnIndex));
	// Figures listed for many criteria take the format their formula would.
	if (listed?.each) {
		const source = formulaForCell(listed.anchor.row - 1, listed.anchor.column);
		return source ? withOwnDecimals(formulaFormat(source, ownFormat, listed.anchor.row - 1, listed.anchor.column, columns, depth), ownFormat) : ownFormat;
	}
	if (listed) return listed.type === "currency" || listed.type === "percent" ? withOwnDecimals({ ...ownFormat, numberFormat: listed.type }, ownFormat) : ownFormat;
	// A list's own cell takes its format from its column, not from what it reads.
	if (!formula || ownFormat?.numberFormat || (isListFormula(formula.expression) && !isEachFormula(formula.expression))) return ownFormat;
	return withOwnDecimals(formulaFormat(formula, ownFormat, rowIndex, columnIndex, columns, depth), ownFormat);
}

// shownFormatAt is that format for a loaded cell, for a chart of cells.
export const shownFormatAt = (rowIndex, columnIndex) => shownCellFormat(rowIndex, columnIndex, state.page.columns);

// withOwnDecimals keeps the decimals chosen for a formula's cell over those
// that come with the format it takes from the cells it reads.
function withOwnDecimals(format, ownFormat) {
	if (!Number.isInteger(ownFormat?.decimals) || !format?.numberFormat) return format;
	return format.numberFormat === "custom" ? { ...format, code: withDecimals(format.code, ownFormat.decimals) } : { ...format, decimals: ownFormat.decimals };
}

function formulaFormat(formula, ownFormat, rowIndex, columnIndex, columns, depth) {
	// A hidden column the formula reads keeps its format (see formulaColumns).
	if (columns === state.page.columns) columns = formulaColumns();
	const shown = readFormat(formula, ownFormat, rowIndex, columnIndex, columns, depth);
	// Money divided by money is a ratio (attainment, growth), shown as a
	// percentage; multiplied up (=B4/B3*100) it is a plain number.
	const isAmount = [isMoneyFormat, isScaledCountFormat].find((test) => test(shown));
	if (!isAmount || depth >= 4) return shown;
	const ratio = ratioFormat(formula.expression, (reference) => isAmountAt(reference, isAmount, columns, depth, [rowIndex, columnIndex]));
	if (!ratio) return shown;
	return ratio === "percent" ? { ...ownFormat, numberFormat: "percent", decimals: 1 } : ownFormat;
}

// isAmountAt says whether a cell a formula reads shows an amount by the test
// (money, or a count in millions); undefined when it is not on this page.
function isAmountAt({ sheet, column, row, value }, isAmount, columns, depth, [ownRow, ownColumn]) {
	if (sheet) {
		const data = pivotDataForSheet(sheet);
		const format = data ? (value !== undefined ? pivotValueFormat(data, value) : row && pivotFormatAt(data, row, column)) : null;
		if (format) return isAmount(format);
		const type = sheetColumnTypes(sheet)?.[column]?.type;
		return type ? type === "currency" : undefined;
	}
	const type = columns[column]?.type;
	if (type === "currency") return isAmount === isMoneyFormat;
	const index = row ? state.pageRowNumbers.indexOf(row) : -1;
	if (index < 0 || (index === ownRow && column === ownColumn) || column >= columns.length) return type && type !== "general" ? false : undefined;
	const format = shownCellFormat(index, column, columns, depth + 1);
	return format?.numberFormat ? isAmount(format) : false;
}

function readFormat(formula, ownFormat, rowIndex, columnIndex, columns, depth) {
	// A lookup answers with a cell of its results, and reads as that does.
	const expression = answeredFrom(formula.expression);
	const fromPivot = inheritedPivotFormat(expression, pivotDataForSheet, { formatAt: pivotFormatAt, valueFormat: pivotValueFormat });
	if (fromPivot) return { ...ownFormat, ...fromPivot };
	const inherited = inheritedNumberFormat(expression, columns) || inheritedSheetColumnFormat(expression, sheetColumnTypes);
	if (inherited) return { ...ownFormat, numberFormat: inherited };
	// Followed a few cells deep at most: =C2 over =B2 over GETPIVOTDATA.
	const start = depth < 4 ? firstReferencedCell(expression) || firstReferencedRangeStart(expression) : null;
	const row = start ? state.pageRowNumbers.indexOf(start.row) : -1;
	if (row < 0 || start.column >= columns.length || (row === rowIndex && start.column === columnIndex)) return ownFormat;
	const theirs = shownCellFormat(row, start.column, columns, depth + 1);
	if (!theirs?.numberFormat) return ownFormat;
	// A custom code (Millions, Thousands) comes along with its format.
	const { numberFormat, decimals, currencySymbol, code } = theirs;
	return { ...ownFormat, numberFormat, ...(decimals !== undefined ? { decimals } : {}), ...(currencySymbol !== undefined ? { currencySymbol } : {}), ...(numberFormat === "custom" && code !== undefined ? { code } : {}) };
}

function gutterWidth() {
	return rowNumberWidth(state.pageRowNumbers?.at(-1));
}

export function renderVirtualRows(force = false) {
	// A pivot worksheet never shows its source rows: not while the pivot builds,
	// nor before its fields are chosen (when a resize would otherwise draw them).
	if (!state.page || state.pivotResult || isPivotActive(state.pivot) || activeConnectedTable()?.pivotSheet) return;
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
	// Every scroll moves the right edge across the column it cuts.
	const geometry = { scrollLeft: elements.grid.scrollLeft, viewportWidth: elements.grid.clientWidth, gutter: gutterWidth() };
	showCutColumn(state.page.columns, geometry);
	const rowsChanged = nextRowWindow.start !== state.virtualWindow.start || nextRowWindow.end !== state.virtualWindow.end;
	const columnsChanged = nextColumnWindow.signature !== state.virtualColumnWindow.signature;
	if (!force && !rowsChanged && !columnsChanged) {
		refitCutColumn(state.page.columns, geometry);
		return;
	}
	state.virtualWindow = nextRowWindow;
	state.virtualColumnWindow = nextColumnWindow;
	if (force || columnsChanged) {
		elements.head.replaceChildren(buildHeader(nextColumnWindow));
		restoreOutlineFocus();
	}
	if (force || columnsChanged) renderColumnStatus();
	const fragment = document.createDocumentFragment();
	const paint = conditionalPainter();
	forgetFigures();
	if (nextRowWindow.topSpacer > 0) fragment.append(buildVirtualSpacer(nextRowWindow.topSpacer));
	holdingRows(() => {
		for (let rowIndex = nextRowWindow.start; rowIndex < nextRowWindow.end; rowIndex += 1) {
			fragment.append(buildRow(state.page.rows[rowIndex], rowIndex, nextColumnWindow, paint));
		}
	});
	if (nextRowWindow.bottomSpacer > 0) fragment.append(buildVirtualSpacer(nextRowWindow.bottomSpacer));
	elements.body.replaceChildren(fragment);
	labelGridRoles();
	renderSelection(false, { updateInspector: false });
	const relayout = () => {
		applyColumnLayoutToPage();
		actions.render();
	};
	// Columns drawn for the first time are widened if their name or values are cut off.
	if ((force || columnsChanged) && fitNewColumns(elements.grid, relayout)) return;
	// A number too wide for its column is never cut: it shows as #####, or on a
	// blank sheet its column widens, as a spreadsheet's does.
	const needs = fitFigures(state.page.columns, geometry);
	if (needs.size && isBlankSheetSource(activeConnectedTable()?.source)) growColumns(needs, relayout);
	if (isBlankSheetSource(activeConnectedTable()?.source)) spillText(elements.body);
}

export function renderColumnStatus() {
	const renderedColumns = state.virtualColumnWindow.renderedIndices.length;
	const renderStatus = renderedColumns < state.page.columns.length ? `${number.format(renderedColumns)} rendered` : "live data";
	// A restricted column is counted as restricted, not as one hidden to show again.
	const restricted = new Set(state.columnLayout.restricted || []);
	const known = (key) => state.availableColumns.some((column) => column.key === key);
	const hiddenCount = state.columnLayout.hidden.filter((key) => known(key) && !restricted.has(key)).length;
	const restrictedCount = [...restricted].filter(known).length;
	const counts = [hiddenCount ? `${number.format(hiddenCount)} hidden` : "", restrictedCount ? `${number.format(restrictedCount)} restricted` : ""].filter(Boolean);
	elements.activeColumnCount.textContent = `${number.format(state.page.columns.length)} of ${number.format(state.availableColumns.length)} columns${counts.map((part) => ` · ${part}`).join("")} · ${renderStatus}`;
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

// Which outline button to focus when the header is drawn again after it was
// pressed, so a keyboard user keeps their place. The header is drawn again
// once more when the rows arrive, so for a few seconds each new header puts
// the focus back, as long as it has not gone somewhere else meanwhile.
let outlineFocus = null;
function keepOutlineFocus(selector) {
	outlineFocus = { selector, until: Date.now() + 5000 };
}
function restoreOutlineFocus() {
	if (!outlineFocus) return;
	if (Date.now() > outlineFocus.until) {
		outlineFocus = null;
		return;
	}
	const active = document.activeElement;
	if (active && active !== document.body && active.isConnected) return;
	elements.head.querySelector(outlineFocus.selector)?.focus({ preventScroll: true });
}

// outlineLevelButtons are the corner's 1, 2, … buttons: 1 collapses every
// column group, the last expands them all.
function outlineLevelButtons(depth) {
	const levels = document.createElement("div");
	levels.className = "outline-levels";
	for (let level = 1; level <= depth + 1; level += 1) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "outline-level-button";
		button.textContent = String(level);
		const meaning = level === 1 ? "collapse every column group" : level === depth + 1 ? "expand every column group" : `show groups down to level ${level}`;
		button.title = `Outline level ${level}: ${meaning}`;
		button.setAttribute("aria-label", `Outline level ${level}, ${meaning}`);
		button.addEventListener("mousedown", (event) => { event.preventDefault(); event.stopPropagation(); });
		button.dataset.level = String(level);
		button.addEventListener("click", (event) => {
			event.stopPropagation();
			keepOutlineFocus(`.outline-level-button[data-level="${level}"]`);
			showOutlineLevel(level);
		});
		levels.append(button);
	}
	return levels;
}

// outlineMarksElement draws one heading's share of the outline: a line for each
// group the column is in, by level, and the − or + that collapses or expands one.
function outlineMarksElement({ bars, buttons }) {
	const outline = document.createElement("div");
	outline.className = "column-outline";
	for (const bar of bars) {
		const line = document.createElement("span");
		line.className = `column-outline-bar${bar.start ? " start" : ""}${bar.end ? " end" : ""}`;
		line.style.top = `${((bar.level - 1) * outlineRowHeight) + 8}px`;
		outline.append(line);
	}
	for (const toggle of buttons) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = `column-outline-toggle side-${toggle.side}`;
		button.textContent = toggle.collapsed ? "+" : "−";
		button.style.top = `${((toggle.level - 1) * outlineRowHeight) + 1}px`;
		// A second button at the same place sits beside the first.
		if (toggle.slot) button.style.setProperty("--outline-slot", String(toggle.slot));
		button.title = toggle.label;
		button.setAttribute("aria-label", toggle.label);
		button.setAttribute("aria-expanded", String(!toggle.collapsed));
		button.dataset.groupId = toggle.id;
		button.addEventListener("mousedown", (event) => { event.preventDefault(); event.stopPropagation(); });
		button.addEventListener("click", (event) => {
			event.stopPropagation();
			// The − becomes a + elsewhere (and back); focus follows the group.
			keepOutlineFocus(`.column-outline-toggle[data-group-id="${toggle.id}"]`);
			toggleColumnGroup(toggle.id);
		});
		outline.append(button);
	}
	return outline;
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
	const labels = new Map(state.availableColumns.map((column) => [column.key, column.label]));
	const labelOf = (key) => labels.get(key) || key;
	// Column groups: the outline above the headings, and its level buttons in
	// the corner. A collapsed group's columns show its + rather than the hidden
	// marker.
	const groups = state.columnLayout.groups || [];
	const depth = outlineDepth(groups);
	applyOutlineDepth(depth);
	if (depth) corner.append(outlineLevelButtons(depth));
	const marks = outlineMarks(groups, columns.map((column) => column.key), state.columnLayout.order, labelOf);
	const collapsedKeys = new Set(groups.filter((group) => group.collapsed).flatMap((group) => group.keys));
	// Restricted columns are marked where they are too, so the letters'
	// jump is explained, but the marker cannot show them: only Lift can.
	const restricted = restrictedKeys(state.columnLayout);
	const runs = hiddenRuns({ ...state.columnLayout, restricted: [], hidden: state.columnLayout.hidden.filter((key) => !collapsedKeys.has(key)) }, columns.map((column) => column.key));
  const createCell = (columnIndex) => {
	const column = columns[columnIndex];
    const cell = document.createElement("th");
	// A marker where columns are hidden: before this column, or after the last one.
	for (const [edge, keys] of [["before", runs.before.get(column.key) || []], ["after", columnIndex === columns.length - 1 ? runs.after : []]]) {
		if (!keys.length) continue;
		const showable = keys.filter((key) => !restricted.has(key));
		const held = keys.filter((key) => restricted.has(key));
		const marker = document.createElement("button");
		marker.type = "button";
		marker.className = `hidden-columns-marker hidden-columns-${edge}${showable.length ? "" : " hidden-columns-restricted"}`;
		const names = showable.map(labelOf).join(", ");
		const heldNames = held.map(labelOf).join(", ");
		const heldText = held.length ? `${held.length} restricted: ${heldNames}, left out until lifted in the Columns panel.` : "";
		marker.title = showable.length ? `${showable.length} hidden: ${names}. Click to show ${showable.length === 1 ? "it" : "them"}.${heldText ? ` ${heldText}` : ""}` : `${heldText} Click to open Columns.`;
		marker.setAttribute("aria-label", showable.length ? `Show ${showable.length} hidden column${showable.length === 1 ? "" : "s"}: ${names}${heldText ? `. ${heldText}` : ""}` : `${heldText} Open Columns`);
		marker.addEventListener("mousedown", (event) => event.stopPropagation());
		marker.addEventListener("click", (event) => {
			event.stopPropagation();
			if (showable.length) showColumns(showable);
			else openColumnsPanel();
		});
		cell.append(marker);
	}
		const outline = marks.get(column.key);
		if (outline && (outline.bars.length || outline.buttons.length)) cell.append(outlineMarksElement(outline));
    cell.style.width = `${column.width}px`;
	cell.style.minWidth = `${column.width}px`;
	cell.style.maxWidth = `${column.width}px`;
	cell.dataset.columnKey = column.key;
	cell.dataset.column = columnIndex;
	cell.setAttribute("aria-colindex", String(columnIndex + 2));
	// The heading is read by its name, its letter and its sort, not by its
	// buttons: moving across a row, a screen reader says "Net sales, column E".
	cell.setAttribute("aria-label", `${column.label}, column ${columnIndexToLetters(columnIndex)}`);
	const sorted = state.sort === column.key ? state.direction : "";
	if (sorted) cell.setAttribute("aria-sort", sorted === "desc" ? "descending" : "ascending");
	applyReferenceColour(cell, columnIndex);
	markPointed(cell, columnIndex);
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
	// Inside the grid, not a Tab stop: the keyboard selects a column with
	// Ctrl+Space and reaches its sort and filter with Shift+F10.
	selector.tabIndex = -1;
	selector.addEventListener("mousedown", (event) => {
		if (event.button > 0 || opensMenu(event)) return;
		event.preventDefault();
		event.stopPropagation();
		if (selectColumn(columnIndex, event.shiftKey, 0, { add: addsToSelection(event) }) !== false) revealFocusColumn();
	});
	const label = document.createElement("span");
	label.className = "column-label";
	const arrow = sortArrow(state, column.key);
	// A column named by its own letter, as on a blank sheet, shows the letter once.
	const letterOnly = !column.calculated && column.label === selector.textContent;
	// The name shortens with "…" in a narrow column; the sort arrow always shows.
	const name = document.createElement("span");
	name.className = "column-name";
	name.textContent = letterOnly ? "" : column.label;
	label.replaceChildren(name);
	if (arrow) {
		const mark = document.createElement("span");
		mark.className = "column-sort-mark";
		mark.textContent = arrow;
		label.append(mark);
	}
	if (letterOnly) cell.classList.add("letter-only-heading");
	// A column built from a restricted one says so: its values tell of that one.
	const source = restrictedSourceText(column, state.calculatedColumns, state.columnLayout, (key) => state.availableColumns.find((each) => each.key === key)?.label || key);
	label.title = column.calculated ? `${column.expression}${source ? `\n${source}` : ""}` : column.label;
	// Pressing a heading selects its column, as in other spreadsheets; Shift
	// extends, Ctrl adds or takes out, and dragging across headings selects each one passed. Sorting is
	// in the column's ⌁ panel and its right-click menu.
	cell.addEventListener("mousedown", (event) => {
		if (event.button > 0 || opensMenu(event) || event.target.closest?.("button, .column-resizer")) return;
		event.preventDefault();
		state.draggingColumns = selectColumn(columnIndex, event.shiftKey, 0, { add: addsToSelection(event) }) !== false;
	});
	cell.addEventListener("mouseover", () => {
		if (state.draggingColumns) selectColumn(columnIndex, true);
	});
	const filterButton = document.createElement("button");
	filterButton.type = "button";
	filterButton.className = "column-filter-button";
	if (column.calculated) {
		filterButton.classList.add("calculated-edit-button");
		filterButton.textContent = source ? "fx·R" : "fx";
		filterButton.classList.toggle("built-from-restricted", Boolean(source));
		filterButton.title = `Edit ${column.label}${source ? `. ${source}` : ""}`;
		filterButton.setAttribute("aria-label", `Edit calculated column ${column.label}${source ? `. ${source}` : ""}`);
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
		setUpFilterButton(filterButton, column);
	}
	heading.append(selector, label, filterButton);
	// A calculated column filters like any other once Snowflake works it out;
	// its heading then has the filter beside the fx that edits it.
	if (column.calculated && state.page?.supportsWarehouseFormulas) heading.append(columnFilterButton(column));
	cell.append(heading);
	const resizer = document.createElement("span");
	resizer.className = "column-resizer";
	resizer.title = `Resize ${column.label} · double-click to fit`;
	resizer.addEventListener("mousedown", (event) => startColumnResize(event, column));
	cell.append(resizer);
	return cell;
	};
	appendVirtualizedColumns(row, window, "th", createCell);
	const addColumn = document.createElement("th");
	addColumn.className = "calculated-add-header";
	const addButton = document.createElement("button");
	addButton.type = "button";
	// Short, so it fits beside a usual table; its whole name is said and on hover.
	addButton.textContent = "+ Add column";
	addButton.title = "Add calculated column: a formula worked out for every row";
	addButton.setAttribute("aria-label", "Add calculated column");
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
	markPointed(cell, columnIndex, state.pageRowNumbers?.[rowIndex] ?? rowIndex + 1);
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
		// Worked out first: its total then knows which typed values are in it.
		getCellValue(rowIndex, columnIndex);
		cell.title = [formula.expression, pastedNoteAt(rowIndex, columnIndex), listNote(rowIndex, columnIndex), hiddenReadNote(formula), coveredNote(formula), typedTotalNote(formula), restrictedUseNote(formula), sheetCellNotes(formula)].filter(Boolean).join("\n");
	} else if (!overlay.found && spilledAt(rowIndex, columnIndex)) {
		cell.classList.add("list-cell");
		cell.title = listNote(rowIndex, columnIndex);
	} else if (overlay.found) {
		cell.classList.add("overlay-cell");
		// A blank sheet's cells are its own: only a value typed over a table's needs saying.
		if (!isBlankSheetSource(activeConnectedTable()?.source)) cell.title = typedOverTitle(rowData?.[column.key], column);
	} else if (column.calculated) {
		const typed = typedInputLabels(column, columns, (index) => valueForCell(rowIndex, index).found);
		if (typed.length) {
			cell.classList.add("calculated-typed-input");
			cell.title = `${column.expression}\n${typedInputNote(typed)}`;
		}
	}
	// A formula with no format of its own takes one from what it reads.
	const cellFormat = shownCellFormat(rowIndex, columnIndex, columns);
	let value = getCellValue(rowIndex, columnIndex);
	// Drawn only: getCellValue goes on answering "hidden" to everything else.
	const figure = formula && value === hiddenRefusal && !state.showFormulas ? screenFigure(formula.expression, refusedConditional(rowIndex, columnIndex)) : null;
	if (figure !== null) {
		value = figure;
		cell.title = [formula.expression, screenFigureNote].join("\n");
	}
	const note = storedNoteForCell(rowIndex, columnIndex);
	if (noteText(note)) {
		const meta = noteMeta(note);
		cell.classList.add("has-note");
		cell.classList.toggle("note-done", noteStatus(note) === "done");
		// An open note past its due date has a red corner; its words say so too.
		cell.classList.toggle("note-overdue", noteOverdue(note));
		cell.setAttribute("aria-description", `Note: ${noteText(note)}${meta ? ` (${meta})` : ""}`);
	}
	if (state.showFormulas && formula) {
		cell.classList.add("showing-formula");
		cell.textContent = formula.expression;
	} else {
		setCellContent(cell, value, column.type, column.format, cellFormat, Boolean(column.calculated), columnDecimals(column));
		// Waiting for Snowflake is not an error, so it does not look like one.
		if (value === "#BUSY!") {
			cell.textContent = "Loading…";
			cell.classList.add("waiting-value");
		}
		// A median Snowflake estimated says so, as column statistics does.
		if (formula && typeof value === "number" && isEstimate(formula)) cell.prepend("≈ ");
		// One that counts another worksheet's rows as they were filtered has a
		// funnel: its addresses may not be of the rows that sheet shows now.
		if (formula?.shownThen && !String(value ?? "").startsWith("#")) cell.append(partMark(formula));
		if (formula && listAt(rowIndex, columnIndex)?.cut) cell.append(cutMark(listNote(rowIndex, columnIndex)));
		const pasted = formula ? pastedCutRead(formulaCellKey(rowIndex, columnIndex)) : 0;
		if (pasted) cell.append(cutMark(pastedCutNote(pasted)));
		// A block pasted from a cut list, and a total over it, are edged: the
		// "…" alone is easily missed.
		const fromCut = pasted || formatForCell(rowIndex, columnIndex)?.cutList;
		const ofPart = (formula && pastedPartialRead(formulaCellKey(rowIndex, columnIndex))) || "";
		const part = ofPart || formatForCell(rowIndex, columnIndex)?.partial;
		if (fromCut || part) {
			cell.classList.add("cut-pasted");
			const notes = [fromCut && !pasted ? pastedBlockNote(fromCut) : "", ofPart ? pastedPartialNote(ofPart) : part ? pastedPartialBlockNote(part) : ""];
			cell.title = [cell.title, ...notes].filter(Boolean).join("\n");
			if (part) cell.setAttribute("aria-description", notes.filter(Boolean).join(". "));
		}
		// In a general column a number lines up on the right, as a typed text stays on the left.
		if (column.type === "general" && typeof value === "number") cell.classList.add("general-number");
		if (isFigure(value, cell.textContent, column.type, cellFormat)) noteFigure(columnIndex, cell);
		else if (formula && typeof value === "string" && value && !value.startsWith("#") && isBlankSheetSource(activeConnectedTable()?.source)) noteFigure(columnIndex, cell, { mayCut: true });
	}
	// A NULL in Snowflake reads "null", so it is never mistaken for an empty text.
	if (showsNullMarker(value, { formula: Boolean(formula), overlay: overlay.found, calculated: Boolean(column.calculated), showingFormula: state.showFormulas && Boolean(formula) })) {
		cell.classList.add("null-value");
		cell.textContent = "null";
		if (!cell.title) cell.title = "No value (NULL) in Snowflake";
	}
	if (state.search && searchesColumn(state.searchColumns, column.key, state.page?.defaultSearchColumns)) highlightCell(cell, state.search, () => document.createElement("mark"), formula || overlay.found || column.calculated ? null : value);
	const invalid = invalidMark(column, value, overlay.found && !formula);
	if (invalid) {
		cell.classList.add("invalid-value");
		cell.title = invalid;
	}
	const hint = errorHint(value, { first: state.pageRowNumbers?.[0], last: state.pageRowNumbers?.at(-1) }, errorReason(value, formula));
	if (hint) {
		// Not found among some of another sheet's rows may be found in the rest.
		cell.title = [hint, formula && value === "#N/A" && coveredNote(formula), formula?.expression].filter(Boolean).join("\n");
		if (value !== "#BUSY!") cell.classList.add("error-value");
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

// cellShownText is the text a cell of the loaded rows shows ($704.9M), for a
// copy into a message or slides. An empty cell or a NULL is empty.
// `formulas` false gives a formula's answer even while formulas are shown.
export function cellShownText(rowIndex, columnIndex, formulas = state.showFormulas) {
	const { columns } = state.page;
	const column = columns[columnIndex];
	const formula = formulaForCell(rowIndex, columnIndex);
	if (formulas && formula) return formula.expression;
	const cell = document.createElement("td");
	setCellContent(cell, getCellValue(rowIndex, columnIndex), column.type, column.format, shownCellFormat(rowIndex, columnIndex, columns), Boolean(column.calculated), columnDecimals(column));
	return cell.textContent;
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

// `least` is the fewest decimals a number on Automatic shows (column-decimals.js).
export function setCellContent(cell, value, type, format = "", cellFormat = null, calculated = false, least = 0) {
	if (cellFormat?.alignment) cell.classList.add(`cell-align-${cellFormat.alignment}`);
	const numberFormat = cellFormat?.numberFormat || (format === "plain" ? "text" : type);
	if (value === null || value === undefined || value === "") cell.textContent = "";
	else if (typeof value === "string" && value.startsWith("#")) cell.textContent = value;
	else if (typeof value === "boolean") cell.textContent = booleanText(value);
	// A worked-out number shows at most 15 significant digits, as in any
	// spreadsheet, so 0.1 + 0.2 reads 0.3 in a text or date column too.
	else if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value) && !cellFormat?.numberFormat && !["currency", "number", "percent"].includes(numberFormat)) cell.textContent = Number.isInteger(cellFormat?.decimals) ? formatNumericValue(value, "number", cellFormat.decimals) : String(Number(value.toPrecision(15)));
	else if (numberFormat === "text") cell.textContent = String(value);
	// A blank sheet's cell shows a number as a number, right-aligned, and text as typed.
	else if (numberFormat === "general") {
		const numeric = typeof value === "number" && Number.isFinite(value);
		cell.classList.toggle("number", numeric);
		cell.textContent = numeric ? formatNumericValue(value, "number", cellFormat?.decimals) : String(value);
	}
	else if (cellFormat?.numberFormat === "date") cell.textContent = formatDateValue(value) || String(value);
	else if (cellFormat?.numberFormat === "custom") setCustomContent(cell, value, cellFormat.code);
	else if (["currency", "number", "percent"].includes(numberFormat) && !hasLeadingZero(value) && Number.isFinite(Number(value))) cell.textContent = formatNumericValue(typeof value === "string" && plainDecimal.test(value) ? value : Number(value), numberFormat, numberDecimals(numberFormat, cellFormat), calculated, cellFormat?.numberFormat ? 0 : least);
  else if (!cellFormat?.numberFormat && type === "status") {
    const badge = document.createElement("span");
    badge.className = `status-value ${String(value).toLowerCase().replace(" ", "-")}`;
    badge.textContent = value;
    cell.append(badge);
  } else {
		cell.textContent = value;
		// Text sits on the left even in a number column, as in any spreadsheet:
		// an IF that answers "High" or "Low" reads as words, not figures.
		if (typeof value === "string" && ["currency", "number", "percent"].includes(numberFormat)) cell.classList.add("text-value");
	}
	// One with a format of its own ($1,200) lines up the same, in print too.
	if (type === "general" && typeof value === "number" && Number.isFinite(value) && cellFormat?.numberFormat && numberFormat !== "text") cell.classList.add("number");
}

// funnelIcon is the sign of a filter, as on the toolbar's Filter button.
const funnelIcon = '<svg class="funnel-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2 3h12L9.5 8.5v4.5l-3-1.5v-3z"/></svg>';

// cutMark says a list shows only its first rows; the tooltip says how many.
function cutMark(words) {
	const mark = document.createElement("span");
	mark.className = "covers-part list-cut";
	mark.setAttribute("role", "img");
	mark.setAttribute("aria-label", words);
	mark.textContent = "…";
	return mark;
}

// pastedNoteAt says that a formula reads cells pasted from a cut list, or "".
function pastedNoteAt(row, column) {
	const rows = pastedCutRead(formulaCellKey(row, column));
	const partial = pastedPartialRead(formulaCellKey(row, column));
	return [rows ? pastedCutNote(rows) : "", partial ? pastedPartialNote(partial) : ""].filter(Boolean).join(". ");
}

// partMark is that funnel in the cell's corner; the tooltip says the rows.
function partMark(formula) {
	const mark = document.createElement("span");
	mark.className = "covers-part";
	mark.setAttribute("role", "img");
	mark.setAttribute("aria-label", heldNote(formula));
	mark.innerHTML = funnelIcon;
	return mark;
}

function setUpFilterButton(button, column) {
	if (state.filters.some((filter) => filter.column === column.key)) button.classList.add("active");
	button.innerHTML = funnelIcon;
	button.title = `Filter ${column.label} (Alt+Down from its cells)`;
	button.setAttribute("aria-label", `Filter ${column.label}`);
	button.tabIndex = -1;
	// It opens the filter panel, which a screen reader can go to from here.
	button.setAttribute("aria-controls", "filterPanel");
	button.addEventListener("click", (event) => {
		event.stopPropagation();
		openFilterPanel(column.key);
	});
}

function columnFilterButton(column) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "column-filter-button";
	setUpFilterButton(button, column);
	return button;
}

// typedOverTitle is a typed-over cell's tooltip: Snowflake's own value, which
// is unchanged, and how to bring it back.
export function typedOverTitle(source, column) {
	const blank = source === null || source === undefined || source === "";
	const numeric = ["currency", "number", "percent"].includes(column?.type) && !blank && Number.isFinite(Number(source));
	const shown = blank ? "blank" : numeric ? formatNumericValue(Number(source), column.type, undefined) : column?.type === "date" ? formatDateValue(source) || String(source) : String(source);
	return `Typed over Snowflake's value: ${shown}\nRight-click › Restore Snowflake value to show it again. The table itself is unchanged.`;
}
