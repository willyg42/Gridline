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
