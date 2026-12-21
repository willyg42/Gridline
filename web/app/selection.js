// Selection geometry. A selection is { anchorRow, anchorColumn, focusRow,
// focusColumn, mode } where mode is "cells", "rows", "columns", or "all".
// Pure functions over plain data; callers supply the grid's size.

// clampIndex keeps an index inside [0, count - 1] (or 0 when there are no items).
export function clampIndex(index, count) {
	return Math.max(0, Math.min(index, Math.max(0, count - 1)));
}

// selectionBoundsFor returns the inclusive, ordered, in-range rectangle a
// selection covers. Row and all selections span every column; column and all
// selections span every row.
export function selectionBoundsFor(selection, rowCount, columnCount) {
	let startRow = Math.min(selection.anchorRow, selection.focusRow);
	let endRow = Math.max(selection.anchorRow, selection.focusRow);
	let startColumn = Math.min(selection.anchorColumn, selection.focusColumn);
	let endColumn = Math.max(selection.anchorColumn, selection.focusColumn);
	if (selection.mode === "rows" || selection.mode === "all") {
		startColumn = 0;
		endColumn = columnCount - 1;
	}
	if (selection.mode === "columns" || selection.mode === "all") {
		startRow = 0;
		endRow = rowCount - 1;
	}
	return {
		startRow: clampIndex(startRow, rowCount), endRow: clampIndex(endRow, rowCount),
		startColumn: clampIndex(startColumn, columnCount), endColumn: clampIndex(endColumn, columnCount),
	};
}

export function cellCount(bounds) {
	return (bounds.endRow - bounds.startRow + 1) * (bounds.endColumn - bounds.startColumn + 1);
}

// shiftedRows moves a selection's rows by delta (when the window of loaded rows
// slides) and keeps them inside the new row count.
export function shiftedRows(selection, delta, rowCount) {
	return {
		anchorRow: Math.max(0, Math.min(rowCount - 1, selection.anchorRow + delta)),
		focusRow: Math.max(0, Math.min(rowCount - 1, selection.focusRow + delta)),
	};
}

// rangeReference formats bounds as a spreadsheet reference such as "C5" or "A1:D9".
export function rangeReference(bounds, columnLetters, rowNumber) {
	const first = `${columnLetters(bounds.startColumn)}${rowNumber(bounds.startRow)}`;
	const last = `${columnLetters(bounds.endColumn)}${rowNumber(bounds.endRow)}`;
	return first === last ? first : `${first}:${last}`;
}

// visibleRowIndex is the index of the first row visible at a scroll position.
// The header stays at the top as the rows scroll under it, so it does not
// count; headerHeight is accepted for the callers that pass it.
export function visibleRowIndex({ scrollTop, rowCount, rowHeight }) {
	if (!rowCount) return 0;
	return Math.max(0, Math.min(rowCount - 1, Math.floor(Math.max(0, scrollTop) / rowHeight)));
}

export function positiveModulo(value, divisor) {
	return ((value % divisor) + divisor) % divisor;
}

// sourceCoordinateForFill maps a cell in a fill target back to the source cell
// whose pattern it repeats. Filling vertically repeats rows; horizontally repeats columns.
export function sourceCoordinateForFill(sourceBounds, direction, row, column) {
	const height = sourceBounds.endRow - sourceBounds.startRow + 1;
	const width = sourceBounds.endColumn - sourceBounds.startColumn + 1;
	return {
		row: direction === "up" || direction === "down"
			? sourceBounds.startRow + positiveModulo(row - sourceBounds.startRow, height)
			: row,
		column: direction === "left" || direction === "right"
			? sourceBounds.startColumn + positiveModulo(column - sourceBounds.startColumn, width)
			: column,
	};
}
