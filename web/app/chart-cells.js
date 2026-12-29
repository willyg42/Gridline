// Reads the open blank sheet for the charts drawn from its cells: the block a
// new chart takes (the selection, or the filled cells around one cell), and
// each chart's values as its cells show them now.
import { columnIndexToLetters } from "./globals.js";
import { state } from "./state.js";
import { blankSheetActive } from "./blank-sheet.js";
import { formulaForCell, getCellValue, overlayForCell } from "./cell-values.js";
import { cellShownText, shownFormatAt } from "./grid-render.js";
import { activeCell, pickedCells, selectCell, selectedCellCount, selectionBounds } from "./grid-selection.js";
import { cellAt, cellLayout, cellMatrix, filledBlock, parseCells, trimmedBlock } from "./cell-chart-model.js";

const columnAt = (key) => state.page.columns.findIndex((column) => column.key === key);
const letterOf = (key) => columnIndexToLetters(columnAt(key));

// cellReader reads each cell once: its value, the text it shows and its format.
function cellReader() {
	const known = new Map();
	const rows = new Map(state.pageRowNumbers.map((number, index) => [number, index]));
	const columns = new Map(state.page.columns.map((column, index) => [column.key, index]));
	return (number, key) => {
		const place = `${number}\u001f${key}`;
		if (known.has(place)) return known.get(place);
		const [row, column] = [rows.get(number), columns.get(key)];
		const filled = row !== undefined && column !== undefined && overlayForCell(row, column);
		const cell = filled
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
	const inUse = trimmedBlock(block, isFilled);
	if (!inUse) return cellLayout({ first: 1, last: 1, keys: [state.page.columns[0].key], reference }, () => ({ value: "", format: {}, text: "" }));
	const keys = state.page.columns.slice(inUse.startColumn, inUse.endColumn + 1).map((column) => column.key);
	const found = cellLayout({ first: inUse.startRow + 1, last: inUse.endRow + 1, keys, reference }, cellReader());
	if (found.cells && block.endRow === state.page.rows.length - 1) found.cells.last = block.endRow + 1;
	return found;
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
	return blockName({ startRow: cells.first - 1, endRow: cells.last - 1, startColumn: Math.min(...places), endColumn: Math.max(...places) });
}

// matrixOfCells is what a chart of cells draws from, read now; null off a
// blank sheet, or before its page is there.
export function matrixOfCells(cells) {
	if (!cells || !blankSheetActive() || !state.page?.columns?.length) return null;
	return cellMatrix(cells, cellReader(), { shown: new Set(state.page.columns.map((column) => column.key)), letterOf });
}

// goToMark selects the cell a mark is drawn from.
export function goToMark(data, categoryIndex, seriesIndex) {
	const { row, key } = cellAt(data, categoryIndex, seriesIndex);
	const [rowIndex, columnIndex] = [state.pageRowNumbers.indexOf(row), columnAt(key)];
	if (rowIndex >= 0 && columnIndex >= 0) selectCell(rowIndex, columnIndex);
}
