// The values of the pivots drawn this session, by worksheet, so a formula on
// another sheet can read them (=Pivot!B2, =SUM(Pivot!B2:B7)). Each is the
// pivot as drawn, laid out from A1 with its heading rows first, as the name
// box names its cells. Runtime only: never saved with the workbook, so a pivot
// not drawn since the workbook opened has no values until its sheet is opened.
export const maximumRememberedPivots = 24;

const grids = new Map();

// recalled is what a map holds for a worksheet. What was remembered as a
// function is worked out the first time a formula asks for it.
function recalled(map, worksheetId) {
	const held = map.get(worksheetId);
	if (typeof held !== "function") return held || null;
	const value = held();
	map.set(worksheetId, value);
	return value;
}

// rememberPivotValues keeps `grid` (rows of cell values, or a function that
// gives them) for the worksheet, dropping the pivot remembered longest ago
// past the limit.
export function rememberPivotValues(worksheetId, grid) {
	if (!worksheetId || !(Array.isArray(grid) || typeof grid === "function")) return;
	grids.delete(worksheetId);
	grids.set(worksheetId, grid);
	while (grids.size > maximumRememberedPivots) grids.delete(grids.keys().next().value);
}

// forgetPivotValues drops both what a worksheet's pivot showed and its lookup.
export function forgetPivotValues(worksheetId) {
	grids.delete(worksheetId);
	data.delete(worksheetId);
}

// pivotValuesOf is the worksheet's remembered grid, or null.
export function pivotValuesOf(worksheetId) {
	return recalled(grids, worksheetId);
}

// pivotGridValue is the value at a 1-based row and 0-based column: outside the
// pivot a cell is empty, as beside a pivot on a sheet.
export function pivotGridValue(grid, row, column) {
	const value = grid?.[row - 1]?.[column];
	return value === undefined || value === null ? "" : value;
}

// pivotGridFromCells lays a drawn pivot out as values: each heading row, then
// each body row, a cell spanning columns filling the first of them. A cell
// is its number where it has one (`value`), otherwise its text.
export function pivotGridFromCells(headingRows, bodyRows) {
	const lay = (cells) => {
		const line = [];
		for (const cell of cells) {
			line.push(cell.value ?? cell.text ?? "");
			for (let extra = 1; extra < (cell.span || 1); extra += 1) line.push("");
		}
		return line;
	};
	return [...headingRows.map(lay), ...bodyRows.map(lay)];
}

// A drawn pivot's values by what they are, for GETPIVOTDATA: each value cell
// with the value it shows and the field items it is for, so a formula keeps
// finding West's January sales however the pivot is laid out. Runtime only, as
// the grids above.
const data = new Map();

export function rememberPivotData(worksheetId, pivotData) {
	if (!worksheetId || !pivotData) return;
	data.delete(worksheetId);
	data.set(worksheetId, pivotData);
	while (data.size > maximumRememberedPivots) data.delete(data.keys().next().value);
}

export function pivotDataOf(worksheetId) {
	return recalled(data, worksheetId);
}

const folded = (text) => String(text ?? "").trim().toLowerCase();

// pivotDataFrom builds the lookup from the drawn value cells. `measures` are
// each value's names (its heading and its name, as a person may type either);
// each cell is { measure, path: [{ fields, items }], value }, where fields are
// the names its field goes by (Business date (month), Business date) and
// items the ways its item is written (Jan 2026, 2026-01-01).
// Each cell may carry `format`, the cell format it is drawn with, and
// `formats` lays those formats out as the grid is (null where no value is
// drawn), so a formula reading a pivot cell can show it as the pivot does.
export function pivotDataFrom(measures, cells, formats = []) {
	const measureFormats = measures.map((_, index) => cells.find((cell) => cell.measure === index && cell.format)?.format || null);
	return {
		measures: measures.map((names) => names.map(folded).filter(Boolean)),
		cells: cells.map(({ format, ...cell }) => { void format; return { ...cell, path: cell.path.map((part) => ({ fields: part.fields.map(folded), items: part.items.map(folded) })) }; }),
		measureFormats,
		formats,
	};
}

// shownCellFormat is the cell format a drawn pivot value is shown with, from
// its data-format ([column type, cell format]): its own number format, or the
// currency or percent of the column it sums. Null for a plain number.
export function shownCellFormat(datasetFormat) {
	let type = "";
	let format = null;
	try {
		[type, format] = JSON.parse(datasetFormat || "[]");
	} catch {
		return null;
	}
	if (format?.numberFormat) return format;
	if (type === "currency" || type === "percent") return { ...(format || {}), numberFormat: type };
	return format && Object.keys(format).length ? { ...format, numberFormat: "number" } : null;
}

// pivotFormatAt is the format of the pivot cell at a sheet reference's row
// (1-based) and column (0-based), as pivotGridValue reads it, or null.
export const pivotFormatAt = (pivotData, row, column) => pivotData?.formats?.[row - 1]?.[column] || null;

// pivotValueFormat is the format a value of the pivot is shown with, by
// either of its names, or null.
export function pivotValueFormat(pivotData, valueName) {
	const measure = pivotData?.measures?.findIndex((names) => names.includes(folded(valueName))) ?? -1;
	return measure < 0 ? null : pivotData.measureFormats?.[measure] || null;
}

// pivotColumnTypes are the columns of a pivot sheet as a formula over a whole
// column of one reads them: money or a percentage where the values the pivot
// shows there are, and otherwise plain. They are never the source table's
// columns, which only happen to have the same letters.
export function pivotColumnTypes(pivotData) {
	if (!pivotData?.formats) return null;
	const width = Math.max(0, ...pivotData.formats.map((line) => line.length));
	return Array.from({ length: width }, (_, column) => {
		const shown = new Set(pivotData.formats.map((line) => line[column]?.numberFormat).filter(Boolean));
		return { type: shown.size === 1 ? [...shown][0] : "number" };
	});
}

// getPivotData answers GETPIVOTDATA(value, pivot, field1, item1, …): the
// value shown for exactly those field items, the fields left out being totals,
// as a pivot's subtotals and grand totals are. #REF! when the pivot has no
// such value or does not show that combination; blank where the pivot shows
// that combination without this value (a change from the column before, in the
// first column or the total).
export function getPivotData(pivotData, valueName, pairs) {
	const measure = pivotData.measures.findIndex((names) => names.includes(folded(valueName)));
	if (measure < 0) return "#REF!";
	const wanted = pairs.map(([field, item]) => ({ field: folded(field), item: folded(item) }));
	if (new Set(wanted.map((pair) => pair.field)).size !== wanted.length) return "#REF!";
	const asked = pivotData.cells.filter((cell) => cell.path.length === wanted.length
		&& wanted.every((pair) => cell.path.some((part) => part.fields.includes(pair.field) && part.items.includes(pair.item))));
	if (!asked.length) return "#REF!";
	const found = asked.find((cell) => cell.measure === measure);
	if (!found) return "";
	return found.value === undefined || found.value === null ? "" : found.value;
}
