// Pivot selection: a pivot is read-only, but its cells can still be picked
// like a sheet's. A click selects a cell, Shift+click or a drag a block,
// arrow keys move (Shift extends), Ctrl+A selects the whole pivot, and
// Ctrl+C copies the block as it is shown, ready to paste into another sheet
// or a message. The status bar sums the numbers picked.
// Ctrl+C copies the numbers themselves, as a sheet's cells copy, with their
// formats beside them for a program that reads a table (clipboard-html.js);
// Copy with headers adds the headings and row labels above and beside them.
import { actions } from "./actions.js";
import { elements } from "./elements.js";
import { formatSummaryNumber, number } from "./format.js";
import { pointAtActiveCell } from "./grid-a11y.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { renderFormulaError } from "./grid-selection.js";
import { renderProtection } from "./protection.js";
import { indexToLetters } from "./formula-columns.js";
import { pivotDataFrom, pivotGridFromCells, rememberPivotData, rememberPivotValues, shownCellFormat } from "./pivot-values.js";
import { columnNamed, labelFor, parseGoToReference } from "./globals.js";
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { measureLabel, shownMeasureLabel } from "./pivot-draft.js";
import { activeWorksheet } from "./workbook-access.js";
import { openNoteEditor } from "./cell-notes.js";
import { renderPivotFormatting } from "./pivot-value-format.js";
import { redoEdit, undoEdit } from "./cell-edits.js";
import { gridRangeClipboardType, rememberCopy, writeShownTexts } from "./clipboard-actions.js";
import { formatTSVValue } from "./clipboard.js";
import { blockHtml } from "./clipboard-html.js";
import { setLiveText } from "./live-text.js";
import { headingRows } from "./pivot-band.js";
import { headingCells } from "./pivot-columns.js";
import { pivotColumnShown, revealPivotColumn, whenPivotRoomChanges } from "./pivot-scroll.js";
import { drawnPivotCell, drawPivotWindow, groupsInPlan, pivotRowAt, registerPivotWindow, revealPivotRow, whenPivotRowsDraw, windowedPivot } from "./pivot-window.js";
import { gridScale } from "./zoom.js";
import { exactOf } from "./light-cell.js";
import { groupToToggle } from "./pivot-rows.js";
import { setGroupCollapsed } from "./pivot-grid.js";
import { markPointed, pointedArea } from "./point-outline.js";
import { openPivotFieldFilter } from "./pivot-panel.js";

// cellGrid lists the pivot's body cells row by row, without the row
// numbers, so a selection can be described by row and column index.
export function cellGrid(rows) {
	return rows.map((row) => [...row.children].filter((cell) => !cell.classList.contains("row-number")));
}

const span = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => first + index);

// blockOf is the rectangle between two picked positions.
export function blockOf(anchor, focus) {
	return {
		top: Math.min(anchor.row, focus.row),
		bottom: Math.max(anchor.row, focus.row),
		left: Math.min(anchor.column, focus.column),
		right: Math.max(anchor.column, focus.column),
	};
}

// moved is a position stepped by a key, kept inside the grid.
export function moved(position, key, size) {
	const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key];
	if (!step) return null;
	return {
		row: Math.min(size.rows - 1, Math.max(0, position.row + step[0])),
		column: Math.min(size.columns - 1, Math.max(0, position.column + step[1])),
	};
}

// blockText is a block as tab-separated lines, the way sheets paste it. A
// value shown as "—" (nothing to show) is copied as an empty cell.
export function blockText(texts) {
	return texts.map((row) => row.map((text) => (text === "—" ? "" : String(text).replace(/[\t\r\n]+/g, " "))).join("\t")).join("\n");
}

// copiedCell is a pivot cell as a paste into a sheet takes it: a value's
// number with the format it is shown in ($503,214.9M stays 503214900000 shown
// as millions), so the pasted cells add up; a label or a dash as its text.
export function copiedCell(cell) {
	const text = cellText(cell);
	const raw = cell?.dataset?.value;
	const value = raw === undefined || raw === "" ? Number.NaN : Number(raw);
	// A value of a period the data covers only in part stays marked when pasted.
	const partial = text !== "—" && cell?.dataset?.partial ? { partial: cell.dataset.partial } : {};
	if (!Number.isFinite(value)) return { value: text === "—" ? "" : text, ...partial };
	const format = cell.dataset.format ? shownCellFormat(cell.dataset.format) : null;
	return format ? { value, format, ...partial } : { value, ...partial };
}

// summaryParts describes the picked values for the status bar: how many
// cells have something in them and, for those holding a number, their sum,
// average, minimum and maximum.
// sharedFormat is the one way every picked number is shown, or null when
// they differ (or none was formatted).
export function sharedFormat(values) {
	const formats = new Set(values.filter((value) => Number.isFinite(value.number)).map((value) => value.format || ""));
	if (formats.size !== 1) return null;
	const [only] = formats;
	if (!only) return null;
	try {
		const [type, cellFormat] = JSON.parse(only);
		return { type, cellFormat };
	} catch {
		return null;
	}
}

// summaryFormat is how the status bar shows the sums: the one way every
// picked number is shown or, when they differ (sales beside a ratio), the
// active cell's way, as a spreadsheet's status bar does, else the first
// number's. Null leaves the summary's own plain numbers.
export function summaryFormat(values, activeFormat = "") {
	const shared = sharedFormat(values);
	if (shared) return shared;
	const numbers = values.filter((value) => Number.isFinite(value.number));
	const format = numbers.some((value) => value.format === activeFormat) && activeFormat ? activeFormat : numbers[0]?.format;
	const chosen = format ? sharedFormat([{ number: 0, format }]) : null;
	// Sales added to a share are no percentage: such a sum is shown plain,
	// not as 7,365,572,902,270,480.0%.
	const percent = (shown) => shown?.type === "percent" || shown?.cellFormat?.numberFormat === "percent";
	return percent(chosen) ? null : chosen;
}

// unitOf is what a picked number counts: money, a percentage or a plain number.
function unitOf(format) {
	const { type, cellFormat } = sharedFormat([{ number: 0, format }]) || {};
	const kind = cellFormat?.numberFormat || type;
	const code = kind === "custom" ? String(cellFormat.code || "") : "";
	if (kind === "percent" || code.includes("%")) return "percent";
	if (kind === "currency" || code.includes("$") || (code && type === "currency")) return "currency";
	return "number";
}

// mixedUnits says whether the picked numbers count different things (revenue
// beside its share of the total), which no one sum or minimum describes.
export function mixedUnits(values) {
	// The ways first, a handful, so each is read once however many cells are picked.
	const formats = new Set();
	for (const value of values) if (Number.isFinite(value.number)) formats.add(value.format);
	return new Set([...formats].map(unitOf)).size > 1;
}

// shownLike formats a sum the way the picked cells show numbers, as in a
// sheet's status bar; plain automatic numbers keep the summary's decimals.
function shownLike(values, activeFormat) {
	const shared = summaryFormat(values, activeFormat);
	if (!shared || (!shared.cellFormat && shared.type === "number")) return formatSummaryNumber;
	return (value) => {
		const scratch = document.createElement("span");
		actions.setCellContent(scratch, value, shared.type, "", shared.cellFormat);
		return scratch.textContent || formatSummaryNumber(value);
	};
}

export function summaryParts(values, formatCount, formatNumber) {
	return figureParts(values.reduce(addFigure, noFigures()), formatCount, formatNumber);
}

// The figures of picked cells, added one at a time: a very large pivot has too
// many to keep. `ways` has the first number shown each way.
const noFigures = () => ({ filled: 0, numbers: 0, sum: 0, min: 0, max: 0, ways: new Map() });
function addFigure(figures, { text, number: value, format }) {
	if (text === "" || text === "—") return figures;
	figures.filled += 1;
	if (!Number.isFinite(value)) return figures;
	figures.min = figures.numbers ? Math.min(figures.min, value) : value;
	figures.max = figures.numbers ? Math.max(figures.max, value) : value;
	figures.numbers += 1;
	figures.sum += value;
	if (!figures.ways.has(format)) figures.ways.set(format, { number: value, format });
	return figures;
}

function figureParts({ filled, numbers, sum, min, max, ways }, formatCount = (value) => number.format(value), formatNumber = formatSummaryNumber) {
	const parts = [`Count ${formatCount(filled)}`];
	// Every picked number is added up, of one value or several (forecast
	// beside actual), as a sheet's status bar does, unless they are in
	// different units: revenue and a share make no sum.
	if (numbers && !mixedUnits([...ways.values()])) parts.push(`Sum ${formatNumber(sum)}`, `Average ${formatNumber(sum / numbers)}`, `Min ${formatNumber(min)}`, `Max ${formatNumber(max)}`);
	return parts;
}

const figureOf = (cell) => ({ text: cellText(cell), number: cell.dataset.value === undefined ? Number.NaN : Number(cell.dataset.value), format: cell.dataset.format, measure: cell.dataset.measure });
const summaryText = (figures, activeFormat) => figureParts(figures, undefined, shownLike([...figures.ways.values()], activeFormat)).join("  ·  ");

// Past this many picked cells the figures are added up a slice at a time, so
// the page never stops, and the rows read for it are not kept.
const cellsAddedAtOnce = 200_000;
const sliceMs = 40;
let adding = { pivot: null, key: "", text: "", timer: 0 };

function addUpInSlices(pivot, block, activeFormat) {
	const key = JSON.stringify([block, activeFormat]);
	if (adding.pivot === pivot && adding.key === key) {
		if (adding.text) setLiveText(elements.selectionSummary, adding.text, { quiet: true });
		return;
	}
	clearTimeout(adding.timer);
	const mine = { pivot, key, text: "", timer: 0 };
	adding = mine;
	const figures = noFigures();
	let row = block.top;
	const slice = () => {
		if (adding !== mine || windowedPivot() !== pivot) return;
		const until = performance.now() + sliceMs;
		while (row <= block.bottom && performance.now() < until) {
			const line = pivot.passing(row);
			for (let column = block.left; column <= block.right; column += 1) if (line[column]) addFigure(figures, figureOf(line[column]));
			row += 1;
		}
		if (row <= block.bottom) {
			mine.timer = setTimeout(slice, 0);
			return;
		}
		mine.text = summaryText(figures, activeFormat);
		setLiveText(elements.selectionSummary, mine.text);
	};
	setLiveText(elements.selectionSummary, `Adding up ${number.format((block.bottom - block.top + 1) * (block.right - block.left + 1))} cells…`, { quiet: true });
	mine.timer = setTimeout(slice, 0);
}

// cellText is what a cell shows: a row label without its open and close
// buttons, otherwise its text. A label with no name of its own (Grand total,
// Other) is its words, less any button's.
export function cellText(cell) {
	if (!cell) return "";
	if (cell.classList.contains("pivot-row-label") || cell.classList.contains("pivot-field-label")) {
		const named = cell.getAttribute("aria-label");
		if (named) return named;
	}
	// The words of a button in the cell (a toggle, an empty pivot's offers) are not its text.
	const buttons = [...(cell.querySelectorAll?.("button") || [])];
	return buttons.reduce((text, button) => text.replace(button.textContent, ""), cell.textContent || "").trim();
}

export const readOnlyMessage = "A pivot is worked out from its table, so its cells can't be typed in. Change its fields in the Pivot panel, or copy the cells (Ctrl+C) into a worksheet.";

// typesIntoCell says whether a key press would type into a sheet's cell:
// a printable character, F2, Delete or Backspace. AltGr arrives as Ctrl+Alt.
export function typesIntoCell(event) {
	if (["F2", "Delete", "Backspace"].includes(event.key)) return true;
	if (event.key.length !== 1 || event.metaKey || event.isComposing) return false;
	return event.ctrlKey === event.altKey;
}

export const idleSummary = "Pivot table · select cells to copy them; double-click a value, or press Enter on it, for detail rows";

// The sheet's own selection look: a shaded block with an edge, and the active cell.
const markClasses = ["range-selected", "range-top", "range-bottom", "range-left", "range-right", "active-cell"];

let selection = null;
// copiedSelection is the block last copied, until Escape ends the copy.
let copiedSelection = null;
const sameCells = (first, second) => ["anchor", "focus"].every((end) => first[end].row === second[end].row && first[end].column === second[end].column);
let dragging = false;
// The worksheet the selection is on, and each pivot worksheet's selection
// while another is open: a new pivot sheet starts at its first cell, as a
// new sheet does, rather than with the block picked on another sheet.
let selectionSheet = "";
const sheetSelections = new Map();
// The pivot sheet last drawn, to tell a refresh from opening another sheet.
let shownSheet = "";

// sheetSelection is the selection a pivot worksheet opens with: its own,
// kept from when it was last open, or its first cell the first time.
export function sheetSelection(saved, seen) {
	if (seen) return saved || null;
	return { anchor: { row: 0, column: 0 }, focus: { row: 0, column: 0 } };
}

function followSheet() {
	const id = activeWorksheet()?.id || "";
	if (id === selectionSheet) return;
	if (selectionSheet) sheetSelections.set(selectionSheet, selection);
	selection = sheetSelection(sheetSelections.get(id), sheetSelections.has(id));
	selectionSheet = id;
}

export function pivotShown() {
	return Boolean(state.pivotResult) && !elements.pivotBanner.hidden;
}

// currentGrid is every cell of the pivot, row by row: those in the page or,
// for a large pivot, the light cells of all its rows (pivot-window.js).
function currentGrid() {
	return windowedPivot()?.lines || cellGrid([...elements.body.querySelectorAll("tr")]);
}

// pivotLines is the same for what reads the pivot as text, such as a file.
export const pivotLines = currentGrid;

// elementAt is the cell in the page at a place, or null while its row is not drawn.
const elementAt = (cells, { row, column }) => (windowedPivot() ? drawnPivotCell(row, column) : cells[row]?.[column] || null);

function positionOf(target, cells) {
	const drawn = windowedPivot();
	if (drawn && !target?.closest) {
		// A cell of a row that may not be drawn (a note's).
		const row = target ? cells.findIndex((line) => line.includes(target)) : -1;
		return row < 0 ? null : { row, column: cells[row].indexOf(target) };
	}
	const cell = target?.closest?.("td");
	if (drawn) {
		const row = cell && elements.body.contains(cell) ? cell.parentElement.pivotRow : undefined;
		if (row === undefined) return null;
		const column = cell.parentElement.pivotCells.indexOf(cell);
		return column < 0 ? { row, column: 0, wholeRow: true } : { row, column };
	}
	if (!cell || !elements.body.contains(cell)) return null;
	const row = cells.findIndex((line) => line.includes(cell));
	if (row < 0) return cell.classList.contains("row-number") ? { row: cells.findIndex((line) => line[0]?.parentElement === cell.parentElement), column: 0, wholeRow: true } : null;
	return { row, column: cells[row].indexOf(cell) };
}

function sizeOf(cells) {
	const drawn = windowedPivot();
	if (drawn) return { rows: drawn.count, columns: drawn.columns };
	return { rows: cells.length, columns: Math.max(0, ...cells.map((line) => line.length)) };
}

function clamp(position, size) {
	return { row: Math.min(size.rows - 1, Math.max(0, position.row)), column: Math.min(size.columns - 1, Math.max(0, position.column)) };
}

// A picked cell is remembered by what it is for, not only where it was: its
// row by the row fields' items (or its label's words), its column by the
// column fields' items and the value (or, for a label, its place). After a
// rebuild (a value added, a field moved) the selection stays on the same
// labels where they still exist, as a spreadsheet's does, else nearby.
const pathKey = (path, keep) => JSON.stringify((path || []).filter((step) => keep(step.dimension)).map((step) => [step.dimension, step.value]));

export function cellIdentity(cells, position, rowFields) {
	const line = cells[position.row] || [];
	const isRowField = (dimension) => rowFields.includes(dimension);
	const valued = line.find((cell) => Array.isArray(cell?.pivotPath));
	const row = valued ? `p:${pathKey(valued.pivotPath, isRowField)}` : `t:${line.map((cell) => cellText(cell)).join("\u001f")}`;
	const cell = line[position.column];
	const column = Array.isArray(cell?.pivotPath) ? `p:${pathKey(cell.pivotPath, (dimension) => !isRowField(dimension))}:${cell.dataset?.measure ?? ""}` : `c:${position.column}`;
	return { row, column };
}

// placeOf finds a remembered cell in the pivot as drawn now: its row and
// column where both are still there, else the one that is, else null.
export function placeOf(cells, identity, rowFields) {
	if (!identity) return null;
	const rowIndex = cells.findIndex((line, index) => cellIdentity(cells, { row: index, column: 0 }, rowFields).row === identity.row);
	const searched = rowIndex >= 0 ? [rowIndex, ...cells.keys()] : [...cells.keys()];
	let columnIndex = -1;
	for (const index of searched) {
		columnIndex = (cells[index] || []).findIndex((cell, column) => cellIdentity(cells, { row: index, column }, rowFields).column === identity.column);
		if (columnIndex >= 0) break;
	}
	if (rowIndex < 0 && columnIndex < 0) return null;
	return { row: rowIndex, column: columnIndex };
}

// placeInWindow is placeOf for a large pivot, whose rows are not all worked
// out: a row is found by the field items it is for, and a column in one row,
// as every row of values has the same ones.
function placeInWindow(cells, identity, rowFields) {
	const { plan, count } = windowedPivot();
	const row = pivotRowAt((path) => `p:${pathKey(path, (dimension) => rowFields.includes(dimension))}` === identity.row, (index) => cellIdentity(cells, { row: index, column: 0 }, rowFields).row === identity.row);
	const rows = [...new Set([row, plan.findIndex((entry) => entry.values), count - 1])].filter((index) => index >= 0);
	const place = placeOf(rows.map((index) => cells[index]), identity, rowFields);
	return place && { row, column: place.column };
}

// followed is a position after a rebuild: where its labels went, keeping the
// old place for whatever part of them is gone.
function followed(position, identity, cells, rowFields, size) {
	// Where it was is looked at first: most redraws move nothing.
	const here = cells[position.row]?.[position.column] ? cellIdentity(cells, position, rowFields) : null;
	const found = here && here.row === identity.row && here.column === identity.column ? position : windowedPivot() ? placeInWindow(cells, identity, rowFields) : placeOf(cells, identity, rowFields);
	const next = { row: found && found.row >= 0 ? found.row : position.row, column: found && found.column >= 0 ? found.column : position.column };
	return clamp(next, size);
}

// showCell brings a cell into view: down by the browser's own scrolling, and
// across by whole columns.
function showCell(cell, { row, column }) {
	if (windowedPivot()) {
		revealPivotRow(row);
		revealPivotColumn(column);
		// A wide pivot's column may be drawn only now.
		drawPivotWindow();
		return;
	}
	if (!cell?.scrollIntoView) return;
	const { scrollLeft } = elements.grid;
	cell.scrollIntoView({ block: "nearest", inline: "nearest" });
	elements.grid.scrollLeft = scrollLeft;
	revealPivotColumn(column);
}

// showActivePivotCell brings the active cell back into view, after the
// pivot's fields moved and its columns are not where they were.
export function showActivePivotCell() {
	if (selection && pivotShown()) showCell(currentGrid()[selection.focus.row]?.[selection.focus.column], selection.focus);
}

// markSelection shows the picked block and the active cell on the cells in the
// page. It runs again when a scroll draws rows of a large pivot.
function markSelection(cells = currentGrid()) {
	for (const cell of elements.body.querySelectorAll("td.range-selected, td.active-cell")) {
		cell.classList.remove(...markClasses);
		cell.setAttribute?.("aria-selected", "false");
	}
	if (!selection || !pivotShown()) {
		pointAtActiveCell(null);
		return;
	}
	const block = blockOf(selection.anchor, selection.focus);
	const pivot = windowedPivot();
	const drawn = pivot?.window;
	const top = drawn ? Math.max(block.top, drawn.start) : block.top;
	const bottom = drawn ? Math.min(block.bottom, drawn.end - 1) : block.bottom;
	const across = pivot?.across;
	const columns = span(block.left, block.right).filter((column) => !across || column < pivot.labels || (column >= across.start && column < across.end));
	for (let row = top; row <= bottom; row += 1) {
		for (const column of columns) {
			const cell = elementAt(cells, { row, column });
			if (!cell) continue;
			cell.classList.add("range-selected");
			cell.setAttribute?.("aria-selected", "true");
			if (row === block.top) cell.classList.add("range-top");
			if (row === block.bottom) cell.classList.add("range-bottom");
			if (column === block.left) cell.classList.add("range-left");
			if (column === block.right) cell.classList.add("range-right");
		}
	}
	const active = elementAt(cells, selection.focus);
	active?.classList.add("active-cell");
	pointAtActiveCell(active || null);
}

// selectedValueIndexes are the indexes of the pivot's values under the
// selection, in rows drawn or not.
let selectedValues = [];
export const selectedValueIndexes = () => selectedValues;

// activeCellShown is how much of the active cell is on screen now, from 0 to 1
// down and across: under the headings, past the fixed labels.
function activeCellShown() {
	const cell = elements.body?.querySelector?.("td.active-cell");
	if (!selection || !cell?.getBoundingClientRect || !elements.grid?.getBoundingClientRect) return { down: 0, across: 0 };
	const box = cell.getBoundingClientRect();
	const top = elements.grid.getBoundingClientRect().top + (elements.head?.getBoundingClientRect?.().height || 0);
	const bottom = elements.grid.getBoundingClientRect().top + (elements.grid.clientHeight * gridScale());
	const seen = Math.min(box.bottom, bottom) - Math.max(box.top, top);
	return { down: Math.max(0, Math.min(1, seen / Math.max(1, box.height))), across: pivotColumnShown(selection.focus.column) };
}

// The result last drawn, and how much of its active cell was then in view:
// when an Update moves the cell (a higher limit puts the grand total further
// down) or a docked panel takes its room, the view follows it, as the person
// was looking at it. One scrolled out of view before stays out of view.
let drawnResult = null;
let lastShown = { down: 0, across: 0 };
// The grid's size it was noted at: a panel just opened has not settled yet.
let notedRoom = "";
const roomNow = () => `${elements.grid?.clientWidth}x${elements.grid?.clientHeight}`;
export function noteActiveCellInView() {
	if (!pivotShown() || elements.body?.querySelector?.("td.pivot-pending")) return;
	if (notedRoom && notedRoom !== roomNow()) return;
	notedRoom = roomNow();
	lastShown = activeCellShown();
}

// leftView says the active cell was in view and now less of it is.
function leftView() {
	if (!(lastShown.down > 0 && lastShown.across > 0)) return false;
	const now = activeCellShown();
	return now.down < lastShown.down - 0.05 || now.across < lastShown.across - 0.05;
}

// renderPivotSelection marks the picked block and describes it in the status
// bar. It runs after every pivot render, so a selection survives a refresh
// (kept inside the pivot if it shrank). `moved` says what a rebuild did to the
// rows: "reordered" (sorted from the grid) starts at the first row, in the same
// column, so the worst or the best is what is seen; "reshaped" (other fields,
// filters, periods or ranking) starts at the first cell, as a new pivot does.
export function renderPivotSelection({ moved: change = "" } = {}) {
	renderProtection();
	followSheet();
	// Kept while the pivot is not shown (building, or a sheet's rows), so the
	// pivot comes back with it.
	if (!pivotShown()) {
		markSelection();
		return;
	}
	// The formula bar is the pivot's from here on: an error explained for a
	// cell of the sheet shown before goes.
	renderFormulaError(null);
	// Nothing in a pivot is a typed formula, so its text is plain.
	if (!state.heldFormula) elements.formula.classList?.remove?.("has-formula");
	const cells = currentGrid();
	rememberDrawnPivot(cells);
	const size = sizeOf(cells);
	selectedValues = [];
	if (!selection || !size.rows || !size.columns) {
		markSelection(cells);
		pointAtActiveCell(null);
		writeBar("", "");
		// The hint is written as the pivot is drawn, which the announcer says.
		setLiveText(elements.selectionSummary, idleSummary, { quiet: true });
		renderPivotFormatting();
		return;
	}
	// A selection made just now is shown, scrolled into view; one carried
	// over a redraw follows its labels and leaves the view where it is.
	const rowFields = state.pivot?.rows || [];
	const carried = selection.identity;
	selection = carried
		? { anchor: followed(selection.anchor, carried.anchor, cells, rowFields, size), focus: followed(selection.focus, carried.focus, cells, rowFields, size) }
		: { anchor: clamp(selection.anchor, size), focus: clamp(selection.focus, size) };
	if (change === "reshaped") selection = { anchor: { row: 0, column: 0 }, focus: { row: 0, column: 0 } };
	else if (change === "reordered") selection = { anchor: { row: 0, column: selection.focus.column }, focus: { row: 0, column: selection.focus.column } };
	selection.identity = { anchor: cellIdentity(cells, selection.anchor, rowFields), focus: cellIdentity(cells, selection.focus, rowFields) };
	const block = blockOf(selection.anchor, selection.focus);
	const large = windowedPivot() && (block.bottom - block.top + 1) * (block.right - block.left + 1) > cellsAddedAtOnce ? windowedPivot() : null;
	const values = [];
	// Every row has the same values in the same columns, so of a very large
	// block the first and last rows tell which values are picked.
	for (const row of large ? [block.top, block.top + 1, block.top + 2, block.bottom - 1, block.bottom] : span(block.top, block.bottom)) {
		const line = cells[row];
		for (let column = block.left; column <= block.right; column += 1) if (line?.[column]) values.push(figureOf(line[column]));
	}
	if (!large) adding = { pivot: null, key: "", text: "", timer: clearTimeout(adding.timer) };
	const active = cells[selection.focus.row]?.[selection.focus.column];
	selectedValues = [...new Set(values.flatMap(({ measure }) => (measure === undefined ? [] : [Number(measure)])))];
	markSelection(cells);
	writeBar(formulaBarText(active), blockReference(selection.anchor, selection.focus, headingRowCount()));
	// Opening another pivot sheet also shows its active cell.
	const sameSheet = carried && selectionSheet === shownSheet;
	const rebuilt = drawnResult !== state.pivotResult;
	shownSheet = selectionSheet;
	drawnResult = state.pivotResult;
	if (!sameSheet || ((change || rebuilt) && leftView())) showCell(active, selection.focus);
	noteActiveCellInView();
	// One cell's figures only repeat its value: shown, not said.
	if (large) addUpInSlices(large, block, active?.dataset?.format);
	else setLiveText(elements.selectionSummary, summaryText(values.reduce(addFigure, noFigures()), active?.dataset?.format), { quiet: values.length === 1 });
	renderPivotFormatting();
}

// pivotCellReference is a pivot cell's address as the name box shows it: the
// pivot laid out from A1, its heading rows first, as other spreadsheets
// place a pivot on its own sheet.
export function pivotCellReference(position, headingRows = 1) {
	if (!position) return "";
	return `${indexToLetters(position.column)}${headingRows + position.row + 1}`;
}

// writeBar shows the active cell in the formula bar and the name box, unless
// the bar holds another worksheet's formula, which points at this pivot.
function writeBar(text, reference) {
	if (state.heldFormula) return;
	elements.formula.value = text;
	if (elements.reference) elements.reference.value = reference;
}

// pivotPlaceOf is the place of a pressed pivot cell as a formula refers to
// it (Pivot!B2), or null for a place that has no such address.
export function pivotPlaceOf(target) {
	const position = positionOf(target, currentGrid());
	if (!position || position.row < 0) return null;
	return position.wholeRow ? { kind: "row" } : { kind: "cell", row: headingRowCount() + position.row + 1, column: position.column };
}

// markPivotPointed outlines the drawn cells a formula points at.
export function markPivotPointed() {
	for (const cell of elements.body.querySelectorAll("td.point-cell")) markPointed(cell, -1, 0);
	const at = pointedArea();
	if (!at || !pivotShown()) return;
	const cells = currentGrid();
	const first = headingRowCount() + 1;
	const drawn = windowedPivot()?.window;
	const bottom = Math.min(at.bottom - first, cells.length - 1, drawn ? drawn.end - 1 : Infinity);
	for (let row = Math.max(0, at.top - first, drawn ? drawn.start : 0); row <= bottom; row += 1) {
		for (let column = at.left; column <= at.right; column += 1) {
			const cell = elementAt(cells, { row, column });
			if (cell) markPointed(cell, column, row + first);
		}
	}
}

// headingRowCount is how many heading rows the pivot is drawn with.
const headingRowCount = () => headingRows().length || 1;

// numberPivotRows writes each row's number as the name box counts it: the
// heading rows first, so the row numbered 3 holds B3.
export function numberPivotRows() {
	const headings = headingRows();
	const rows = [...headings, ...elements.body.querySelectorAll("tr")];
	rows.forEach((row, index) => {
		const cell = row.children[0];
		if (cell?.classList.contains("row-number")) cell.textContent = number.format(index + 1);
	});
}

// pivotReference is the picked pivot cells' address, or null with no pivot shown.
export function pivotReference() {
	if (!pivotShown()) return null;
	return selection ? blockReference(selection.anchor, selection.focus, headingRowCount()) : "";
}

// pivotDestination turns a typed row, cell or range into the pivot cells it
// names, counting rows as the name box does; an end past the pivot stops at
// its last cell. It throws what to say when the place holds no pivot cell.
export function pivotDestination(destination, size, headingRows, column = 0) {
	const first = `A${headingRows + 1}`;
	const last = pivotCellReference({ row: size.rows - 1, column: size.columns - 1 }, headingRows);
	const startColumn = destination.startColumn ?? column;
	const endColumn = destination.endColumn ?? column;
	const top = destination.startRow - headingRows - 1;
	const bottom = destination.endRow - headingRows - 1;
	if (bottom < 0) throw new Error(`Row ${number.format(destination.endRow)} holds the pivot's headings; its cells are ${first}:${last}`);
	if (top >= size.rows || startColumn >= size.columns) throw new Error(`The pivot's cells are ${first}:${last}`);
	return {
		anchor: clamp({ row: top, column: startColumn }, size),
		focus: clamp({ row: bottom, column: endColumn }, size),
	};
}

// goToPivotReference selects the cells a typed reference, or a column's
// heading, names on the pivot shown.
export function goToPivotReference(text) {
	const cells = currentGrid();
	const size = sizeOf(cells);
	if (!size.rows || !size.columns) throw new Error("The pivot has no cells to go to yet");
	const column = selection ? selection.focus.column : 0;
	let destination;
	try {
		destination = parseGoToReference(text);
	} catch {
		const named = columnNamed(text, headingCells().slice(1).map(headingText));
		if (named < 0) throw new Error("Enter a row number, a cell or range such as B3 or A2:B6, or a column's heading");
		const row = headingRowCount() + 1 + (selection?.focus.row || 0);
		destination = { startRow: row, endRow: row, startColumn: named, endColumn: named };
	}
	const { anchor, focus } = pivotDestination(destination, size, headingRowCount(), column);
	select(anchor, focus);
	elements.grid.focus({ preventScroll: true });
	return true;
}

function blockReference(anchor, focus, headingRows) {
	const block = blockOf(anchor, focus);
	const first = pivotCellReference({ row: block.top, column: block.left }, headingRows);
	if (block.top === block.bottom && block.left === block.right) return first;
	return `${first}:${pivotCellReference({ row: block.bottom, column: block.right }, headingRows)}`;
}

// formulaBarText is what the formula bar shows for a pivot cell: what the
// cell shows, a value as formatted ($4,439.3M) and a label as its words. A
// pivot cell has no formula or typed value behind it to show instead. A large
// amount drawn without its cents is written here with them.
export function formulaBarText(cell) {
	if (!cell) return "";
	return exactOf(cell) || cellText(cell);
}

// rememberDrawnPivot keeps the pivot's values as drawn, for formulas on other
// sheets that refer to it (=Pivot!B2). They are laid out when a formula first
// asks, and a large pivot's once per drawing, not on every click.
let rememberedCells = null;
function rememberDrawnPivot(cells) {
	const sheet = activeWorksheet();
	if (!sheet?.id) return;
	if (windowedPivot() && rememberedCells === cells) return;
	rememberedCells = cells;
	const { pivot, availableColumns } = state;
	const valueOf = (cell) => {
		const raw = cell.dataset?.value;
		const number = raw === undefined || raw === "" ? Number.NaN : Number(raw);
		// A row-field heading has no label of its own; its text is the field.
		return { text: cellText(cell) || cell.textContent.trim(), ...(Number.isFinite(number) ? { value: number } : {}) };
	};
	const headings = [headingCells().filter((cell) => !cell.classList.contains("row-number")).map(valueOf)];
	rememberPivotValues(sheet.id, () => pivotGridFromCells(headings, cells.map((line) => line.map(valueOf))));
	rememberPivotData(sheet.id, () => {
		// Formats laid out as the grid above, so =Pivot!B2 shows as the pivot does.
		const formats = [...headings.map((line) => line.map(() => null)), ...cells.map((line) => line.map((cell) => (cell.dataset?.format ? shownCellFormat(cell.dataset.format) : null)))];
		return drawnPivotData(cells, formats, pivot, availableColumns);
	});
}

// drawnPivotData is what GETPIVOTDATA reads: each value cell shown, by its
// value's names and the field items it is for. `report` is what a scheduled
// report sheet keeps of it: the names, and which value and items are at each
// place, so a run can work the figure out again.
function drawnPivotData(cells, formats = [], pivot = state.pivot, columns = state.availableColumns) {
	const measures = (pivot?.measures || []).map((measure) => [shownMeasureLabel(measure, pivot.measures, columns), measureLabel(measure, columns)]);
	const fieldNames = (dimension) => [dimensionLabel(columns, dimension), columns.find((column) => column.key === splitDimension(dimension).column)?.label, dimension];
	const isValue = (cell) => Array.isArray(cell.pivotPath) && cell.dataset?.measure !== undefined;
	const valueCells = cells.flat().filter(isValue);
	const report = {
		fields: [...(pivot?.rows || []), ...(pivot?.columns || [])].map((dimension) => ({ dimension, names: [...new Set(fieldNames(dimension).filter(Boolean))] })),
		values: (pivot?.measures || []).map((measure, index) => ({ measure, names: [...new Set(measures[index].filter(Boolean))] })),
		places: [...formats.slice(0, formats.length - cells.length).map(() => []), ...cells.map((line) => line.map((cell) => (isValue(cell) ? { value: Number(cell.dataset.measure), path: cell.pivotPath.map(({ dimension, value }) => ({ dimension, value })) } : null)))],
	};
	const data = pivotDataFrom(measures, valueCells.map((cell) => {
		const raw = cell.dataset.value;
		const number = raw === undefined || raw === "" ? Number.NaN : Number(raw);
		return {
			measure: Number(cell.dataset.measure),
			path: cell.pivotPath.map(({ dimension, value }) => ({ fields: fieldNames(dimension).filter(Boolean), items: [labelFor([{ dimension, value }]), value === null ? "" : String(value)] })),
			value: Number.isFinite(number) ? number : cellText(cell),
			format: cell.dataset.format ? shownCellFormat(cell.dataset.format) : null,
		};
	}), formats);
	return { ...data, report };
}

// selectPivotCellElement makes a drawn pivot cell the active cell, as a click
// would, and brings it into view. False when the cell is not in the pivot.
export function selectPivotCellElement(cell) {
	const position = positionOf(cell, currentGrid());
	if (!position || position.wholeRow) return false;
	select(position);
	return true;
}

// pivotCellAbout names a pivot value cell in words, for its note: the field
// items it is for and the value ("Region West · Sum of Net sales"), or the
// value's total ("Grand total · Sum of Net sales").
export function pivotCellAbout(cell) {
	const columns = state.availableColumns;
	const measures = state.pivot?.measures || [];
	const measure = measures[Number(cell.dataset?.measure)];
	const items = (cell.pivotPath || []).map(({ dimension, value }) => `${dimensionLabel(columns, dimension)} ${labelFor([{ dimension, value }])}`);
	const value = measure ? shownMeasureLabel(measure, measures, columns) : "";
	return [items.length ? items.join(" · ") : "Grand total", value].filter(Boolean).join(" · ");
}

function select(anchor, focus = anchor) {
	selection = { anchor, focus };
	renderPivotSelection();
}

// pivotToggles are the groups of rows that can be closed or opened, each with
// the row its button is on: every one, though a large pivot draws few of them.
function pivotToggles() {
	const pivot = windowedPivot();
	if (pivot) return groupsInPlan(pivot.plan, state.pivotCollapsed);
	return currentGrid().flatMap((line, row) => line.flatMap((cell) => {
		const button = cell.querySelector?.("button[data-group]");
		return button ? [{ group: button.pivotGroup, shut: button.getAttribute("aria-expanded") === "false", row }] : [];
	}));
}

// pivotGroupAt is the group of rows that closing (shut) or opening from a
// pivot cell acts on, or null.
export function pivotGroupAt(cell, shut) {
	return groupToToggle(pivotToggles(), cell?.parentElement?.pivotPath || [], shut, cell?.querySelector?.("button[data-group]")?.dataset.group);
}

// togglePivotGroup closes or opens the active cell's group from the keyboard,
// the menu or the command palette. The active cell stays in its column, on
// the group's own row once its rows are gone.
export function togglePivotGroup(shut, group = pivotGroupAt(pickPivotCell(null), shut)) {
	if (!group) {
		showToast(pivotToggles().length ? `No group here to ${shut ? "collapse" : "expand"}` : "This pivot has no groups to collapse: it needs a second row field");
		return;
	}
	const column = selection?.focus.column ?? 0;
	setGroupCollapsed(group, shut);
	const row = pivotToggles().find((toggle) => toggle.group.key === group.key)?.row ?? -1;
	if (row >= 0 && shut) select({ row, column });
	elements.grid.focus({ preventScroll: true });
}

// pickPivotCell is the cell a right-click acts on: the clicked cell, selected
// unless it is already inside the selection (as in other spreadsheets), or
// the active cell when the keyboard opened the menu. Null outside the body.
export function pickPivotCell(target) {
	if (!pivotShown()) return null;
	const cells = currentGrid();
	if (!target) {
		if (selection && windowedPivot()) showCell(null, selection.focus);
		return selection ? elementAt(cells, selection.focus) : null;
	}
	const position = positionOf(target, cells);
	if (!position || position.row < 0 || position.wholeRow) return null;
	const block = selection ? blockOf(selection.anchor, selection.focus) : null;
	const inside = block && position.row >= block.top && position.row <= block.bottom && position.column >= block.left && position.column <= block.right;
	if (!inside) select(position);
	return elementAt(cells, position);
}

// pivotFinder is what the find bar needs of the pivot on screen: its size, the
// text each cell shows, the active cell's place, and a way to go to another.
// null when no pivot is shown.
export function pivotFinder() {
	if (!pivotShown()) return null;
	const cells = currentGrid();
	const { rows, columns } = sizeOf(cells);
	return { rowCount: rows, columnCount: columns, textAt: (row, column) => cellText(cells[row]?.[column]), focus: selection?.focus || { row: 0, column: -1 }, go: (place) => select(place) };
}

// clearPivotSelection forgets the selection when the pivot is replaced or
// removed: the next pivot drawn on the sheet starts at its first cell.
export function clearPivotSelection() {
	selection = sheetSelection(null, false);
}

// selectFirstCellIfFocused makes the pivot's top-left cell the active cell
// when the keyboard is on the grid and nothing is picked, as a spreadsheet
// always has an active cell, so a screen reader is told where it is after
// an Update or on arriving at the grid. Reports whether it did.
export function selectFirstCellIfFocused() {
	if (selection || !pivotShown() || document.activeElement !== elements.grid) return false;
	if (!sizeOf(currentGrid()).rows) return false;
	select({ row: 0, column: 0 });
	return true;
}

function onMouseDown(event) {
	if (event.button !== 0 || !pivotShown() || event.target.closest("button")) return;
	const cells = currentGrid();
	const position = positionOf(event.target, cells);
	if (!position || position.row < 0) return;
	elements.grid.focus({ preventScroll: true });
	if (position.wholeRow) {
		const last = { row: position.row, column: sizeOf(cells).columns - 1 };
		if (event.shiftKey && selection) select({ row: selection.anchor.row, column: 0 }, last);
		else select({ row: position.row, column: 0 }, last);
		return;
	}
	if (event.shiftKey && selection) select(selection.anchor, position);
	else select(position);
	dragging = true;
}

function onMouseOver(event) {
	if (!dragging || !selection || !pivotShown()) return;
	const position = positionOf(event.target, currentGrid());
	if (!position || position.wholeRow || (position.row === selection.focus.row && position.column === selection.focus.column)) return;
	select(selection.anchor, position);
}

function onKeyDown(event) {
	// A key the rows' grid already answered is not answered twice: its Ctrl+Z
	// may just have brought this pivot back.
	if (event.defaultPrevented || !pivotShown() || event.target?.closest?.("button, input, select, textarea")) return;
	const modifier = event.ctrlKey || event.metaKey;
	const cells = currentGrid();
	const size = sizeOf(cells);
	if (!size.rows) return;
	if (modifier && !event.altKey && event.key.toLowerCase() === "a") {
		event.preventDefault();
		select({ row: 0, column: 0 }, { row: size.rows - 1, column: size.columns - 1 });
		return;
	}
	// Undo and Redo work on a pivot worksheet as on any other: its own changes
	// (a value's format from the toolbar, say) come off its own stack.
	if (modifier && !event.altKey && event.key.toLowerCase() === "z") {
		event.preventDefault();
		if (event.shiftKey) redoEdit();
		else undoEdit();
		return;
	}
	if (modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "y") {
		event.preventDefault();
		redoEdit();
		return;
	}
	// Escape after a copy ends the copy and keeps the cells selected, as in a
	// sheet. Otherwise it gives up a wider selection; the active cell stays.
	if (event.key === "Escape" && selection) {
		const { anchor, focus } = selection;
		const copied = copiedSelection;
		copiedSelection = null;
		if (copied && sameCells(copied, selection)) return;
		if (anchor.row !== focus.row || anchor.column !== focus.column) select(focus);
		return;
	}
	// Alt+Down opens the filter of the field the cell is under, as on a table.
	if (event.key === "ArrowDown" && event.altKey && !event.shiftKey && !modifier) {
		event.preventDefault();
		const rows = state.pivot?.rows || [];
		openPivotFieldFilter(rows[selection?.focus.column ?? 0] || state.pivot?.columns?.[0] || rows[0]);
		return;
	}
	// Alt+Shift+Left closes the group the cell is in and Alt+Shift+Right opens it.
	if (event.altKey && event.shiftKey && !modifier && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
		event.preventDefault();
		togglePivotGroup(event.key === "ArrowLeft");
		return;
	}
	if (event.key === "Enter" && selection) {
		// Enter shows the rows behind a value, as a double-click does, and
		// behind a row label, as its ↗ button does (no Tab stop of its own).
		event.preventDefault();
		if (windowedPivot()) showCell(null, selection.focus);
		const cell = elementAt(cells, selection.focus);
		const drill = cell?.querySelector?.(".pivot-drill");
		if (drill) drill.click();
		else cell?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		return;
	}
	// Shift+F2 writes a note on the value, as on a table's cell.
	if (event.key === "F2" && event.shiftKey && !modifier && !event.altKey) {
		event.preventDefault();
		openNoteEditor();
		return;
	}
	// Space on a group's own cell closes or opens the group, as it presses a button.
	if (event.key === " " && !modifier && !event.altKey && !event.shiftKey) {
		const toggle = pickPivotCell(null)?.querySelector?.("button[data-group]");
		if (toggle) {
			event.preventDefault();
			togglePivotGroup(toggle.getAttribute("aria-expanded") === "true", toggle.pivotGroup);
			return;
		}
	}
	// Typing says why nothing is typed whether or not a cell is selected yet.
	if (typesIntoCell(event)) {
		// Say why nothing is typed, as a protected sheet does.
		event.preventDefault();
		showToast(readOnlyMessage);
		return;
	}
	// Home and End go along the row; with Ctrl, to the pivot's first and last
	// cell. Shift extends the selection, as in a sheet.
	if ((event.key === "Home" || event.key === "End") && !event.altKey) {
		event.preventDefault();
		const from = selection ? selection.focus : { row: 0, column: 0 };
		const to = event.key === "Home"
			? (modifier ? { row: 0, column: 0 } : { row: from.row, column: 0 })
			: (modifier ? { row: size.rows - 1, column: size.columns - 1 } : { row: from.row, column: size.columns - 1 });
		if (event.shiftKey && selection) select(selection.anchor, to);
		else select(to);
		// The label column is always in view, so Home scrolls the first values back itself.
		if (event.key === "Home") elements.grid.scrollLeft = 0;
		return;
	}
	// Tab goes to the next cell and Shift+Tab to the one before, as on a table's
	// rows; F6 leaves the grid. An empty pivot's offers are buttons in the grid,
	// which only Tab reaches, so there it keeps its usual meaning.
	if (event.key === "Tab" && !modifier && !event.altKey) {
		if (elements.body.querySelector?.(".pivot-empty-note button")) return;
		event.preventDefault();
		// From the active cell alone, however wide the selection.
		select(selection ? moved(selection.focus, event.shiftKey ? "ArrowLeft" : "ArrowRight", size) : { row: 0, column: 0 });
		return;
	}
	if (!event.key.startsWith("Arrow") || event.altKey) return;
	event.preventDefault();
	const from = selection ? selection.focus : { row: 0, column: 0 };
	let to = selection ? moved(from, event.key, size) : from;
	// Ctrl+arrow goes to the pivot's edge.
	if (modifier && selection) {
		to = { ArrowUp: { row: 0, column: from.column }, ArrowDown: { row: size.rows - 1, column: from.column }, ArrowLeft: { row: from.row, column: 0 }, ArrowRight: { row: from.row, column: size.columns - 1 } }[event.key];
	}
	if (event.shiftKey && selection) select(selection.anchor, to);
	else select(to);
}

function onCopy(event) {
	if (!pivotShown() || !selection || !event.clipboardData) return;
	event.preventDefault();
	writePivotSelection(event.clipboardData);
}

// copiedText is a pivot cell as copied text: a value as its plain number
// (503214900000, not $503,214.9M), as a sheet's cells copy, so a paste
// elsewhere adds up; a label or heading as its words; a dash as nothing.
export function copiedText(cell) {
	const copied = copiedCell(cell);
	return typeof copied.value === "number" ? formatTSVValue(copied.value) : String(copied.value ?? "");
}

// headingText is a pivot heading as copied: its words, less the sort mark.
export const headingText = (cell) => String(cell?.textContent || "").trim().replace(/\s[↑↓]$/, "");

// copiedColumns are the columns a copy takes: the block's, led for Copy with
// headers by the row label columns left of it, so each copied row says what
// it is for.
export function copiedColumns(block, labelColumns = 0, headers = false) {
	const columns = [];
	if (headers) for (let column = 0; column < Math.min(labelColumns, block.left); column += 1) columns.push(column);
	for (let column = block.left; column <= block.right; column += 1) columns.push(column);
	return columns;
}

// copiedHeadings are the columns a copy of the block takes and their headings.
function copiedHeadings(block, headers) {
	const heading = headingCells().filter((cell) => !cell.classList.contains("row-number"));
	const labelColumns = heading.filter((cell) => cell.classList.contains("pivot-row-label") || cell.classList.contains("pivot-field-label")).length;
	const columns = copiedColumns(block, labelColumns, headers);
	return { columns, names: columns.map((column) => headingText(heading[column])) };
}

// writePivotSelection puts the selected cells on a copy's clipboard: plain
// text and an HTML table of their numbers, and Gridline's own block (numbers
// with their formats) for a paste here. With headers, the pivot's heading row
// and its row labels come too. False when nothing is selected.
export function writePivotSelection(clipboardData, { headers = false } = {}) {
	if (!pivotShown() || !selection || !clipboardData) return false;
	const cells = currentGrid();
	const block = blockOf(selection.anchor, selection.focus);
	const { columns, names } = copiedHeadings(block, headers);
	const texts = [];
	const matrix = [];
	if (headers) {
		texts.push(names);
		matrix.push(names.map((value) => ({ value })));
	}
	for (let row = block.top; row <= block.bottom; row += 1) {
		texts.push(columns.map((column) => copiedText(cells[row]?.[column])));
		matrix.push(columns.map((column) => copiedCell(cells[row]?.[column])));
	}
	const text = blockText(texts);
	clipboardData.setData("text/plain", text);
	// A table too, so a paste into a message or slides keeps its rows and
	// columns, and one into a spreadsheet the formats the numbers are shown in.
	clipboardData.setData("text/html", blockHtml(matrix));
	// And the numbers with their formats, for a paste into a sheet here.
	const payload = JSON.stringify({ version: 1, startGlobalRow: 1, startColumn: 0, matrix });
	clipboardData.setData(gridRangeClipboardType, payload);
	rememberCopy(text, payload);
	copiedSelection = selection;
	const count = (block.bottom - block.top + 1) * (block.right - block.left + 1);
	showToast(`${number.format(count)} ${count === 1 ? "cell" : "cells"} copied from the pivot${headers ? " with headers" : ""}`);
	return true;
}

// writePivotShown puts the selected cells on a copy's clipboard as the text
// they show ($704.9M), for a message or slides; with headers, under the
// heading row and beside the row labels. False when nothing is selected.
export function writePivotShown(clipboardData, { headers = false } = {}) {
	if (!pivotShown() || !selection || !clipboardData) return false;
	const cells = currentGrid();
	const block = blockOf(selection.anchor, selection.focus);
	const { columns, names } = copiedHeadings(block, headers);
	const texts = cells.slice(block.top, block.bottom + 1).map((row) => columns.map((column) => cellText(row[column])));
	if (headers) texts.unshift(names);
	writeShownTexts(clipboardData, texts);
	copiedSelection = selection;
	const count = (block.bottom - block.top + 1) * (block.right - block.left + 1);
	showToast(`${number.format(count)} ${count === 1 ? "cell" : "cells"} copied from the pivot as shown${headers ? " with headers" : ""}`);
	return true;
}

export function registerPivotSelection() {
	let frame = 0;
	elements.grid.addEventListener("scroll", () => {
		frame ||= requestAnimationFrame(() => {
			frame = 0;
			noteActiveCellInView();
		});
	}, { passive: true });
	whenPivotRoomChanges(() => {
		if (leftView()) showActivePivotCell();
		notedRoom = "";
		noteActiveCellInView();
	});
	registerPivotWindow();
	whenPivotRowsDraw(() => {
		markSelection();
		markPivotPointed();
	});
	elements.grid.addEventListener("focus", () => selectFirstCellIfFocused());
	elements.body.addEventListener("mousedown", onMouseDown);
	elements.body.addEventListener("mouseover", onMouseOver);
	document.addEventListener("mouseup", () => {
		dragging = false;
	});
	elements.grid.addEventListener("keydown", onKeyDown);
	elements.grid.addEventListener("copy", onCopy);
}
