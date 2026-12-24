// The values of the pivots drawn this session, by worksheet, so a formula on
// another sheet can read them (=Pivot!B2, =SUM(Pivot!B2:B7)). Each is the
// pivot as drawn, laid out from A1 with its heading rows first, as the name
// box names its cells. Runtime only: never saved with the workbook, so a pivot
// not drawn since the workbook opened has no values until its sheet is opened.
export const maximumRememberedPivots = 24;

const grids = new Map();

// rememberPivotValues keeps `grid` (rows of cell values) for the worksheet,
// dropping the pivot remembered longest ago past the limit.
export function rememberPivotValues(worksheetId, grid) {
	if (!worksheetId || !Array.isArray(grid)) return;
	grids.delete(worksheetId);
	grids.set(worksheetId, grid);
	while (grids.size > maximumRememberedPivots) grids.delete(grids.keys().next().value);
}

export function forgetPivotValues(worksheetId) {
	grids.delete(worksheetId);
}

// pivotValuesOf is the worksheet's remembered grid, or null.
export function pivotValuesOf(worksheetId) {
	return grids.get(worksheetId) || null;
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
	return data.get(worksheetId) || null;
}

const folded = (text) => String(text ?? "").trim().toLowerCase();

// pivotDataFrom builds the lookup from the drawn value cells. `measures` are
// each value's names (its heading and its name, as a person may type either);
// each cell is { measure, path: [{ fields, items }], value }, where fields are
// the names its field goes by (Business date (month), Business date) and
// items the ways its item is written (Jan 2026, 2026-01-01).
export function pivotDataFrom(measures, cells) {
	return {
		measures: measures.map((names) => names.map(folded).filter(Boolean)),
		cells: cells.map((cell) => ({ ...cell, path: cell.path.map((part) => ({ fields: part.fields.map(folded), items: part.items.map(folded) })) })),
	};
}

// getPivotData answers GETPIVOTDATA(value, pivot, field1, item1, …): the
// value shown for exactly those field items, the fields left out being totals,
// as a pivot's subtotals and grand totals are. #REF! when the pivot has no
// such value or does not show that combination.
export function getPivotData(pivotData, valueName, pairs) {
	const measure = pivotData.measures.findIndex((names) => names.includes(folded(valueName)));
	if (measure < 0) return "#REF!";
	const wanted = pairs.map(([field, item]) => ({ field: folded(field), item: folded(item) }));
	if (new Set(wanted.map((pair) => pair.field)).size !== wanted.length) return "#REF!";
	const found = pivotData.cells.find((cell) => cell.measure === measure && cell.path.length === wanted.length
		&& wanted.every((pair) => cell.path.some((part) => part.fields.includes(pair.field) && part.items.includes(pair.item))));
	if (!found) return "#REF!";
	return found.value === undefined || found.value === null ? "" : found.value;
}
