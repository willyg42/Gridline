// Autosum (Alt+=): which cells get a SUM formula and over what. Pure, so the rules are
// tested without a grid. The grid side is in autosum.js.

// autosumPlan decides where the sums go.
//   bounds     the selection { startRow, endRow, startColumn, endColumn }
//   rowCount   loaded rows; columnCount columns
//   isNumber   (row, column) => whether the loaded cell holds a number
//   reference  (startRow, startColumn, endRow, endColumn) => the range text, such as C2:C5
// A single cell sums the numbers directly above it, or failing that directly to its left, and
// the formula goes in that cell. A selected range puts a sum under each column (or, for one row,
// to the right of it), in a loaded cell that is just outside the selection.
// The result has either targets [{ row, column, formula }] or a message saying why not.
export function autosumPlan(bounds, { rowCount, columnCount, isNumber, reference }) {
	const sumOf = (startRow, startColumn, endRow, endColumn) => `=SUM(${reference(startRow, startColumn, endRow, endColumn)})`;
	const single = bounds.startRow === bounds.endRow && bounds.startColumn === bounds.endColumn;
	if (single) {
		const { startRow: row, startColumn: column } = bounds;
		let top = row;
		while (top > 0 && isNumber(top - 1, column)) top -= 1;
		if (top < row) return { targets: [{ row, column, formula: sumOf(top, column, row - 1, column) }] };
		let left = column;
		while (left > 0 && isNumber(row, left - 1)) left -= 1;
		if (left < column) return { targets: [{ row, column, formula: sumOf(row, left, row, column - 1) }] };
		return { message: "There are no numbers above or to the left of this cell to add up" };
	}
	if (bounds.startRow === bounds.endRow) {
		const column = bounds.endColumn + 1;
		if (column >= columnCount) return { message: "Leave a column to the right of the selected cells for the sum" };
		let any = false;
		for (let at = bounds.startColumn; at <= bounds.endColumn; at += 1) any = any || isNumber(bounds.startRow, at);
		if (!any) return { message: "The selected cells hold no numbers to add up" };
		return { targets: [{ row: bounds.startRow, column, formula: sumOf(bounds.startRow, bounds.startColumn, bounds.startRow, bounds.endColumn) }] };
	}
	const row = bounds.endRow + 1;
	if (row >= rowCount) return { message: "Leave a loaded row under the selected cells for the sums" };
	const targets = [];
	for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
		let any = false;
		for (let at = bounds.startRow; at <= bounds.endRow; at += 1) any = any || isNumber(at, column);
		if (any) targets.push({ row, column, formula: sumOf(bounds.startRow, column, bounds.endRow, column) });
	}
	return targets.length ? { targets } : { message: "The selected cells hold no numbers to add up" };
}

// isNumberValue is true for a number or numeric text, and false for blanks, text and errors.
export function isNumberValue(value) {
	if (typeof value === "boolean" || value === null || value === undefined) return false;
	if (typeof value === "string" && (value.trim() === "" || value.startsWith("#"))) return false;
	return Number.isFinite(Number(value));
}
