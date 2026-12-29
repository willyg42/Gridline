// Reads the open sheet for the charts drawn from its cells: the block a new
// chart takes (the selection, or the filled cells around one cell), and each
// chart's values as its cells show them now. A sheet of a table's rows is read
// the same way while every row it has is loaded; with only some of them a
// chart would pass for one of the whole, so it draws a pivot instead.
import { columnIndexToLetters } from "./globals.js";
import { state } from "./state.js";
import { blankSheetActive } from "./blank-sheet.js";
import { formulaForCell, getCellValue, overlayForCell } from "./cell-values.js";
import { cellShownText, shownFormatAt } from "./grid-render.js";
import { activeCell, pickedCells, selectCell, selectedCellCount, selectionBounds } from "./grid-selection.js";
import { cellAt, cellLayout, cellMatrix, filledBlock, maximumChartRows, parseCells, tableLayout, trimmedBlock } from "./cell-chart-model.js";

const columnAt = (key) => state.page.columns.findIndex((column) => column.key === key);
const letterOf = (key) => columnIndexToLetters(columnAt(key));
const nameOf = (key) => state.page.columns[columnAt(key)]?.label || "";

// everyRowLoaded says whether the rows on screen are all the sheet has: the
// whole table, or all its search and filters keep.
export const everyRowLoaded = () => Boolean(state.page?.rows.length) && state.pageRowNumbers[0] === 1 && !state.page.nextCursor && !state.pageSegments?.at(-1)?.page.nextCursor;

const numberTypes = new Set(["currency", "number", "percent"]);

// tableCell is a cell of a table's rows: its column says what it is, and a
// decimal Snowflake sent as text is the number its cell shows.
function tableCell(row, column) {
	const { type } = state.page.columns[column];
	const own = shownFormatAt(row, column) || {};
	const format = own.numberFormat || !["currency", "percent", "date"].includes(type) ? own : { ...own, numberFormat: type };
	const value = getCellValue(row, column);
	return { value: value ?? "", formula: numberTypes.has(type) || Boolean(formulaForCell(row, column)), format, text: cellShownText(row, column, false) };
}

// cellReader reads each cell once: its value, the text it shows and its format.
function cellReader() {
	const known = new Map();
	const rows = new Map(state.pageRowNumbers.map((number, index) => [number, index]));
	const columns = new Map(state.page.columns.map((column, index) => [column.key, index]));
	return (number, key) => {
		const place = `${number}\u001f${key}`;
		if (known.has(place)) return known.get(place);
		const [row, column] = [rows.get(number), columns.get(key)];
		const there = row !== undefined && column !== undefined;
		const filled = there && blankSheetActive() && overlayForCell(row, column);
		const cell = there && !blankSheetActive() ? tableCell(row, column) : filled
			? { value: getCellValue(row, column), formula: Boolean(formulaForCell(row, column)), format: shownFormatAt(row, column) || {}, text: cellShownText(row, column, false) }
			: { value: "", formula: false, format: {}, text: "" };
		known.set(place, cell);
		return cell;
	};
}

const isFilled = (row, column) => {
	const overlay = overlayForCell(row, column);
	return Boolean(overlay) && (overlay.kind === "formula" || (overlay.value !== "" && overlay.value !== null && overlay.value !== undefined));
};

// blockName is a block of cells as a reference: A1:B5, or A:B when whole.
function blockName({ startRow, endRow, startColumn, endColumn }) {
	const [from, to] = [startColumn, endColumn].map(columnIndexToLetters);
	if (startRow === 0 && endRow === state.page.rows.length - 1) return `${from}:${to}`;
	return startRow === endRow && from === to ? `${from}${startRow + 1}` : `${from}${startRow + 1}:${to}${endRow + 1}`;
}

// layoutOf is the chart layout of a block, or why it has none. A block that
// runs to the foot of the sheet (whole columns) keeps doing so, so rows typed
// later join the chart.
function layoutOf(block) {
	const reference = blockName(block);
	if (!blankSheetActive()) return tableBlockLayout(block, reference);
	const inUse = trimmedBlock(block, isFilled);
	if (!inUse) return cellLayout({ first: 1, last: 1, keys: [state.page.columns[0].key], reference }, () => ({ value: "", format: {}, text: "" }));
	const keys = state.page.columns.slice(inUse.startColumn, inUse.endColumn + 1).map((column) => column.key);
	const found = cellLayout({ first: inUse.startRow + 1, last: inUse.endRow + 1, keys, reference }, cellReader());
	if (found.cells && block.endRow === state.page.rows.length - 1) found.cells.last = block.endRow + 1;
	return found;
}

function tableBlockLayout({ startRow, endRow, startColumn, endColumn }, reference) {
	const keys = state.page.columns.slice(startColumn, endColumn + 1).map((column) => column.key);
	const found = tableLayout({ first: state.pageRowNumbers[startRow], last: state.pageRowNumbers[endRow], keys, reference }, cellReader(), nameOf);
	// Whole columns stay whole when a refresh brings more rows.
	if (found.cells && startRow === 0 && endRow === state.page.rows.length - 1) found.cells.last = Math.max(found.cells.last, maximumChartRows);
	return found;
}

// tableSelection says how Chart answers cells selected on a table's sheet:
// { cells } to draw them as they are, or { reason, keys }, why a pivot is drawn
// instead and the columns to put in it. null when what is selected names no
// columns: one cell, whole rows of a table not all loaded, or the whole sheet.
export function tableSelection() {
	const { mode } = state.selection;
	if (selectedCellCount() < 2 || mode === "all") return null;
	const { startColumn, endColumn } = selectionBounds();
	const picked = pickedCells();
	const columns = picked ? [...new Set(picked.map((cell) => cell.column))].sort((a, b) => a - b) : Array.from({ length: endColumn - startColumn + 1 }, (_, index) => startColumn + index);
	const keys = columns.map((index) => state.page.columns[index].key);
	// Every column across says nothing of which to chart.
	const across = mode === "rows" && keys.length > 1;
	if (!everyRowLoaded()) return across ? null : { reason: "partial", keys };
	if (picked) return { reason: "separate", keys };
	const bounds = selectionBounds();
	if (bounds.endRow - bounds.startRow + 1 > maximumChartRows) return across ? null : { reason: "long", keys };
	const { cells } = layoutOf(bounds);
	if (cells) return { cells };
	return across ? null : { reason: "words", keys };
}

// selectedCellsLayout is { cells } for a new chart of what is selected, or
// { problem }, the reason there is nothing to chart.
export function selectedCellsLayout() {
	if (pickedCells()) return { problem: "A chart reads one block of cells. Select a block of headings and numbers, then choose Chart." };
	if (selectedCellCount() > 1) return layoutOf(selectionBounds());
	const block = filledBlock(activeCell(), { rows: state.page.rows.length, columns: state.page.columns.length, filled: isFilled });
	return block ? layoutOf(block) : { problem: "There is nothing here to chart. Type headings with numbers under them, select them, then choose Chart." };
}

// typedCellsLayout is the same for a reference typed in a chart's settings.
export function typedCellsLayout(text) {
	const block = parseCells(text, { rows: state.page.rows.length, columns: state.page.columns.length });
	return block ? layoutOf(block) : { problem: "Type the cells to chart, such as A1:C10 or A:C." };
}

// cellsReference names a chart's cells as they are placed now.
export function cellsReference(cells) {
	const places = [...cells.categories, ...cells.values].map(columnAt).filter((index) => index >= 0);
	if (!places.length) return "";
	return blockName({ startRow: cells.first - 1, endRow: Math.min(cells.last, state.page.rows.length) - 1, startColumn: Math.min(...places), endColumn: Math.max(...places) });
}

// matrixOfCells is what a chart of cells draws from, read now; null off a
// sheet of its kind, or before its page is there. A table's rows no longer all
// loaded, or too many (a filter was cleared), are said to be so, not drawn in part.
export function matrixOfCells(cells) {
	if (!cells || !state.page?.columns?.length || blankSheetActive() === Boolean(cells.named)) return null;
	const tooMany = state.page.rows.length > maximumChartRows && cells.last >= maximumChartRows;
	if (cells.named && (!everyRowLoaded() || tooMany)) return { fromCells: true, notLoaded: true, rows: [], columns: [], measures: [], rowTotals: new Map() };
	return cellMatrix(cells, cellReader(), { shown: new Set(state.page.columns.map((column) => column.key)), letterOf, nameOf });
}

// goToMark selects the cell a mark is drawn from.
export function goToMark(data, categoryIndex, seriesIndex) {
	const { row, key } = cellAt(data, categoryIndex, seriesIndex);
	const [rowIndex, columnIndex] = [state.pageRowNumbers.indexOf(row), columnAt(key)];
	if (rowIndex >= 0 && columnIndex >= 0) selectCell(rowIndex, columnIndex);
}
