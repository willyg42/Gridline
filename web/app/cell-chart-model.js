// A chart of cells, typed on a blank sheet or of a table whose rows are all
// loaded: which cells it plots, read as a
// spreadsheet reads a selection (a first row of names, leading columns of
// categories, a series for each column of numbers), and their values laid out as
// the pivot matrix every chart is drawn from. Pure functions; `read(row, key)`
// gives a cell by its row number and column key as { value, text, format }, and
// chart-cells.js supplies it from the open sheet.
//
// A chart keeps only where its cells are: config.cells is { first, last,
// header, categories, values }, row numbers and column keys, and `named` for a
// table's, whose names are its columns' own, not a first row. Nothing a cell
// shows is saved with the chart (its colours go by place too), so a column
// restricted later leaves no copy of its values in the workbook.
import { buildChartData } from "./globals.js";
import { presetCodes } from "./number-format-code.js";
import { hasLeadingZero } from "./format.js";
import { maximumChartSeries } from "./chart-view.js";

// How many rows one chart reads; how many of them it draws is up to its type
// (categoryLimitFor).
export const maximumChartRows = 1000;

const plainNumber = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;
const year = (value) => Number.isInteger(value) && value >= 1900 && value <= 2100;
const isError = (value) => typeof value === "string" && /^#(N\/A|[A-Z]+(\/0)?[!?])$/.test(value);
const isEmpty = (cell) => cell.value === null || cell.value === undefined || cell.value === "";

// numberIn is the number a cell holds, or null: text, a date, an error and an
// empty cell have none. A formula over a table's cells may answer with a
// decimal as text, which its cell shows as the number it is.
export function numberIn(cell) {
	const { value, format } = cell;
	if (format?.numberFormat === "date" || format?.numberFormat === "text") return null;
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	return cell.formula && typeof value === "string" && plainNumber.test(value) && !hasLeadingZero(value) ? Number(value) : null;
}

// filledBlock is the block of filled cells around one cell, as Ctrl+A finds
// it: it grows while a cell next to it, corners too, is filled. null when
// neither the cell nor any beside it holds anything.
export function filledBlock({ row, column }, { rows, columns, filled }) {
	const block = { startRow: row, endRow: row, startColumn: column, endColumn: column };
	const any = (fromRow, toRow, fromColumn, toColumn) => {
		for (let r = Math.max(0, fromRow); r <= Math.min(rows - 1, toRow); r += 1) {
			for (let c = Math.max(0, fromColumn); c <= Math.min(columns - 1, toColumn); c += 1) if (filled(r, c)) return true;
		}
		return false;
	};
	for (let grew = true; grew;) {
		grew = false;
		const { startRow, endRow, startColumn, endColumn } = block;
		if (startRow > 0 && any(startRow - 1, startRow - 1, startColumn - 1, endColumn + 1)) { block.startRow -= 1; grew = true; }
		if (endRow < rows - 1 && any(endRow + 1, endRow + 1, startColumn - 1, endColumn + 1)) { block.endRow += 1; grew = true; }
		if (startColumn > 0 && any(startRow - 1, endRow + 1, startColumn - 1, startColumn - 1)) { block.startColumn -= 1; grew = true; }
		if (endColumn < columns - 1 && any(startRow - 1, endRow + 1, endColumn + 1, endColumn + 1)) { block.endColumn += 1; grew = true; }
	}
	return trimmedBlock(block, filled);
}

// trimmedBlock leaves the empty rows and columns off a block's edges; null
// when all of it is empty.
export function trimmedBlock(block, filled) {
	const cells = [];
	for (let r = block.startRow; r <= block.endRow; r += 1) {
		for (let c = block.startColumn; c <= block.endColumn; c += 1) if (filled(r, c)) cells.push([r, c]);
	}
	if (!cells.length) return null;
	const [rows, columns] = [0, 1].map((at) => cells.map((cell) => cell[at]));
	const ends = (list) => list.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
	const [startRow, endRow] = ends(rows);
	const [startColumn, endColumn] = ends(columns);
	return { startRow, endRow, startColumn, endColumn };
}

// cellLayout reads a block of cells as a chart's: { cells } to keep with it,
// or { problem }, which says why there is nothing to plot. `first` and `last`
// are row numbers, `keys` the columns across and `reference` the block's name.
export function cellLayout({ first, last, keys, reference }, read) {
	last = Math.min(last, first + maximumChartRows - 1);
	const at = (row, key) => read(row, key);
	const column = (key, from = first) => Array.from({ length: Math.max(0, last - from + 1) }, (_, index) => at(from + index, key));
	const everyCell = keys.flatMap((key) => column(key));
	if (everyCell.every(isEmpty)) return { problem: `There is nothing in ${reference} to chart. Type headings with numbers under them, select them, then choose Chart.` };
	if (!everyCell.some((cell) => numberIn(cell) !== null)) {
		if (everyCell.some((cell) => cell.value === "#BUSY!")) return { problem: `The numbers in ${reference} are still being worked out. Choose Chart again once they show.` };
		const error = everyCell.find((cell) => isError(cell.value));
		if (error) return { problem: `${reference} has no numbers to chart: its formulas show ${error.value}.` };
		return { problem: `${reference} has no numbers to chart, only text. Select cells with numbers in them, then choose Chart.` };
	}
	const corner = at(first, keys[0]);
	const top = keys.map((key) => at(first, key));
	const under = (key) => (last > first ? column(key, first + 1) : []);
	const hasNumbers = (cells) => cells.some((cell) => numberIn(cell) !== null);
	const words = (cell) => !isEmpty(cell) && numberIn(cell) === null && !isError(cell.value);
	// Names over the numbers: text, or numbers beside an empty corner, or years
	// (Region, 2025, 2026) over figures that are not themselves years.
	const headed = keys.filter((key) => hasNumbers(under(key)));
	const yearsAcross = keys.length > 1 && (isEmpty(corner) || words(corner)) && top.slice(1).some((cell) => !isEmpty(cell))
		&& top.slice(1).every((cell) => isEmpty(cell) || year(numberIn(cell)))
		&& headed.slice(headed[0] === keys[0] ? 1 : 0).some((key) => under(key).some((cell) => numberIn(cell) !== null && !year(numberIn(cell))));
	const header = headed.length > 0 && (headed.some((key) => words(at(first, key))) || yearsAcross || (isEmpty(corner) && keys.length > 1 && top.slice(1).every((cell) => !isEmpty(cell))));
	const from = header ? first + 1 : first;
	const body = new Map(keys.map((key) => [key, column(key, from)]));
	const isText = (key) => {
		const cells = body.get(key).filter((cell) => !isEmpty(cell));
		return cells.length > 0 && cells.filter(words).length > cells.length / 2;
	};
	// The leading columns of text or dates are the categories.
	let count = 0;
	while (count < keys.length - 1 && isText(keys[count]) && keys.slice(count + 1).some((key) => hasNumbers(body.get(key)))) count += 1;
	if (count === 0 && keys.length > 1 && hasNumbers(keys.slice(1).flatMap((key) => body.get(key)))) {
		const numbers = body.get(keys[0]).map(numberIn);
		const risingYears = numbers.length > 1 && numbers.every((value, index) => year(value) && (index === 0 || value > numbers[index - 1]));
		// Numbers down the side are names too under an empty corner, and so are years.
		if ((header && isEmpty(corner)) || risingYears) count = 1;
	}
	const categories = keys.slice(0, count);
	const values = keys.slice(count).filter((key) => hasNumbers(body.get(key)));
	return { cells: { first, last, header, categories, values } };
}

// tableLayout is the same for a block of a table's rows: the columns' names
// stand as the first row over them. A table is not typed into, so a block with
// nothing to plot is the caller's to answer.
export function tableLayout({ first, last, keys, reference }, read, nameOf) {
	const named = (row, key) => (row === 0 ? { value: nameOf(key), text: nameOf(key), format: {} } : read(first + row - 1, key));
	const { cells, problem } = cellLayout({ first: 0, last: last - first + 1, keys, reference }, named);
	if (problem || !cells.values.length) return { problem: problem || `${reference} has no numbers to chart.` };
	return { cells: { first, last, header: false, named: true, categories: cells.categories, values: cells.values } };
}

// measureFormat is the number format a chart writes a column in: that of its
// first number's cell.
function measureFormat(cells) {
	const numbers = cells.filter((cell) => numberIn(cell) !== null);
	const format = numbers[0]?.format || {};
	const decimals = Number.isInteger(format.decimals) ? { decimals: format.decimals } : null;
	const code = format.numberFormat === "custom" ? String(format.code || "").replace(/"[^"]*"/g, (text) => (text.includes("$") ? "$" : "")) : "";
	const kind = code ? (code.includes("%") ? "percent" : code.includes("$") ? "currency" : "") : format.numberFormat;
	if (kind === "currency" || presetCodes[kind]) return { format: kind, ...decimals };
	if (kind === "percent") return { format: kind, ...(decimals || { decimals: 1 }) };
	if (kind === "number") return { format: "number", ...(decimals || { decimals: 2 }) };
	return decimals ? { format: "number", ...decimals } : { format: "general" };
}

// cellMatrix lays a chart's cells out as a pivot matrix: a row for each row of
// cells and a value for each column of numbers. `shown` is the columns on
// screen, `nameOf` names a table's, and `letterOf` one that has no heading.
export function cellMatrix(cells, read, { shown, letterOf, nameOf = () => "" }) {
	const onScreen = (key) => shown.has(key);
	const from = cells.header ? cells.first + 1 : cells.first;
	const last = Math.min(cells.last, cells.first + maximumChartRows - 1);
	const categoryKeys = cells.categories.filter(onScreen);
	const valueKeys = cells.values.filter(onScreen);
	const used = [...categoryKeys, ...valueKeys];
	const numbers = [];
	for (let row = from; row <= last; row += 1) numbers.push(row);
	// The empty rows under the last one in use are not points of the chart.
	while (numbers.length && used.every((key) => isEmpty(read(numbers.at(-1), key)))) numbers.pop();
	const heading = (key) => (cells.named ? nameOf(key) : cells.header ? read(cells.first, key).text : "");
	const columns = new Map(valueKeys.map((key) => [key, numbers.map((row) => read(row, key))]));
	const measures = valueKeys.map((key) => ({ fromCells: true, column: key, name: heading(key) || `Column ${letterOf(key)}`, ...measureFormat(columns.get(key)) }));
	const rows = numbers.map((row, index) => ({
		key: `row:${row}`,
		// Without a column of names the points are counted, as a spreadsheet does.
		label: categoryKeys.length ? categoryKeys.map((key) => read(row, key).text).filter(Boolean).join(" · ") : String(index + 1),
		path: [],
		colorKey: `row:${row}`,
	}));
	const values = new Map(rows.map((row, index) => [row.key, Object.fromEntries(valueKeys.map((key) => [key, numberIn(columns.get(key)[index])]))]));
	const total = (key) => [...values.values()].reduce((sum, row) => sum + (row[key] || 0), 0);
	const left = { errors: 0, words: 0, busy: 0 };
	for (const cell of [...columns.values()].flat()) {
		if (cell.value === "#BUSY!") left.busy += 1;
		else if (isError(cell.value)) left.errors += 1;
		else if (!isEmpty(cell) && numberIn(cell) === null) left.words += 1;
	}
	return {
		fromCells: true,
		rowFields: ["cells"], columnFields: [],
		rows, columns: [{ key: "cells", label: "Total", path: [] }], measures,
		aggregateKey: (measure) => measure.column,
		cells: new Map([...values].map(([key, row]) => [`${key}\u001fcells`, row])),
		rowTotals: values, columnTotals: new Map(),
		grandTotal: Object.fromEntries(valueKeys.map((key) => [key, total(key)])),
		categoryName: categoryKeys.map(heading).filter(Boolean).join(" · "),
		dated: categoryKeys.length > 0 && rows.length > 0 && numbers.every((row) => isDated(read(row, categoryKeys.at(-1)))),
		left,
	};
}

const monthName = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?([\s'’-]+\d{2,4})?$/i;

// isDated says whether a category reads as a date, a month, a quarter or a year.
function isDated(cell) {
	const text = String(cell.text || "").trim();
	return cell.format?.numberFormat === "date" || year(numberIn(cell)) || /^\d{4}-\d{2}(-\d{2})?/.test(text) || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(text) || monthName.test(text) || /^(Q[1-4]\s*\d{0,4}|\d{4}\s*Q[1-4])$/i.test(text);
}

// switchedCells is the matrix with its rows and columns swapped, for Switch
// rows/columns: the plotted columns along the axis and a series for each row.
function switchedCells(matrix, plotted) {
	const measures = plotted.map((index) => matrix.measures[index]).filter(Boolean);
	const alike = new Set(measures.map((measure) => JSON.stringify([measure.format, measure.decimals]))).size === 1;
	const value = { fromCells: true, column: "value", name: matrix.rows[0]?.label || "", ...(alike ? { format: measures[0].format, decimals: measures[0].decimals } : { format: "general" }) };
	const cells = new Map();
	for (const row of matrix.rows) for (const measure of measures) cells.set(`column:${measure.column}\u001f${row.key}`, { value: matrix.rowTotals.get(row.key)?.[measure.column] ?? null });
	return {
		...matrix,
		rows: measures.map((measure) => ({ key: `column:${measure.column}`, label: measure.name, path: [], colorKey: `column:${measure.column}` })),
		columns: matrix.rows,
		measures: [value],
		cells,
		rowTotals: new Map(measures.map((measure) => [`column:${measure.column}`, { value: matrix.grandTotal[measure.column] }])),
	};
}

// chartDataOf is buildChartData for a pivot's matrix or a block of cells'.
export function chartDataOf(matrix, config, limits) {
	if (!matrix?.fromCells) return buildChartData(matrix, config, limits);
	const named = { ...limits, measureLabel: (measure) => measure.name };
	const plain = buildChartData(matrix, { ...config, switched: false }, named);
	if (!plain) return null;
	const switched = config.switched && ["bar", "horizontal_bar", "stacked_bar", "line"].includes(plain.config.type);
	const plotted = [plain.config.measureIndex, ...(plain.config.alsoMeasures || [])];
	const { measureKeys, alsoMeasures, alsoAs, secondaryAxis, ...rest } = plain.config;
	const data = switched ? buildChartData(switchedCells(matrix, plotted), { ...rest, measureIndex: 0, switched: false }, named) : plain;
	// The one series of a chart is named for its column, not a total.
	if (data?.series.length === 1 && !switched) data.series[0].label = data.series[0].measure.name;
	return data && { ...data, fromCells: true, left: matrix.left, categoryName: switched ? "" : matrix.categoryName };
}

// cellAt is where a mark's number is: its row number and its column's key.
// Either is null where the mark stands for several cells.
export function cellAt(data, categoryIndex, seriesIndex) {
	const series = data.series[seriesIndex];
	const places = [data.categories[categoryIndex]?.colorKey, series?.colorKey || `column:${data.measure.column}`].filter(Boolean);
	const place = (kind) => places.find((text) => text.startsWith(kind))?.slice(kind.length) ?? null;
	const row = place("row:");
	return { row: row === null ? null : Number(row), key: place("column:") };
}

// cellTitle is what a chart of cells with no title of its own is called:
// "Sales and Cost by Region".
export function cellTitle(chart, names, categoryName) {
	if (chart.title) return chart.title;
	const kept = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
	const values = kept.length > 1 ? `${kept.slice(0, -1).join(", ")} and ${kept.at(-1)}` : kept[0] || "Chart";
	return `${values}${categoryName ? ` by ${categoryName}` : ""}`;
}

// suggestedCellChart is what a new chart of cells starts as: a line across
// four or more dates, and columns side by side for anything else, in the
// cells' own order.
export function suggestedCellChart(matrix) {
	// More columns than a chart has series, over a few rows (a row for each
	// region, a column for each month), go along the axis instead.
	const switched = matrix.measures.length > maximumChartSeries && matrix.rows.length <= maximumChartSeries;
	return { type: matrix.dated && !switched && matrix.rows.length > 3 ? "line" : "bar", sort: "pivot", switched };
}

const lettersToIndex = (letters) => [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// parseCells reads A1:B5, or whole columns A:B, as a block on a sheet of
// `rows` rows and `columns` columns; null when it is not one of its cells.
// Several over the same rows (A1:A5, C1:C5) are one block with `columns`, the
// indexes of the columns in it.
export function parseCells(text, size) {
	const blocks = String(text || "").split(",").map((part) => parseRange(part, size));
	const [first] = blocks;
	if (blocks.length === 1 || blocks.some((block) => !block || block.startRow !== first.startRow || block.endRow !== first.endRow)) return blocks.length === 1 ? first : null;
	const across = [...new Set(blocks.flatMap(({ startColumn, endColumn }) => Array.from({ length: endColumn - startColumn + 1 }, (_, index) => startColumn + index)))].sort((a, b) => a - b);
	return { ...first, startColumn: across[0], endColumn: across.at(-1), columns: across };
}

function parseRange(text, { rows, columns }) {
	const match = /^\s*\$?([A-Z]{1,2})(?:\$?(\d+))?(?:\s*:\s*\$?([A-Z]{1,2})(?:\$?(\d+))?)?\s*$/i.exec(String(text || ""));
	if (!match || Boolean(match[2]) !== Boolean(match[3] ? match[4] : match[2]) || (!match[2] && !match[3])) return null;
	const across = [lettersToIndex(match[1]), lettersToIndex(match[3] || match[1])].sort((a, b) => a - b);
	const down = match[2] ? [Number(match[2]) - 1, Number(match[4] || match[2]) - 1].sort((a, b) => a - b) : [0, rows - 1];
	if (across[1] >= columns || down[0] < 0 || down[1] >= rows) return null;
	return { startRow: down[0], endRow: down[1], startColumn: across[0], endColumn: across[1] };
}
