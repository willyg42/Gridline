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
export function selectionBoundsFor(selection, rowCount, columnCount, rowNumbers = null) {
	let startRow = Math.min(selection.anchorRow, selection.focusRow);
	let endRow = Math.max(selection.anchorRow, selection.focusRow);
	const span = rowSpan(selection);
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
	const across = { startColumn: clampIndex(startColumn, columnCount), endColumn: clampIndex(endColumn, columnCount) };
	if (span && rowNumbers?.length) return { ...spanRows(span, rowNumbers), ...across };
	return { startRow: clampIndex(startRow, rowCount), endRow: clampIndex(endRow, rowCount), ...across };
}

// activeCellOf is the cell of a selection that typing goes into, as in other
// spreadsheets: where a range of cells began, not the end Shift and an arrow
// move. Whole rows, columns and the whole sheet keep their active cell in the
// focus. While its row is not loaded (activeRowLoaded says) this is only the
// loaded row nearest to it.
export function activeCellOf(selection) {
	const focus = { row: selection?.focusRow || 0, column: selection?.focusColumn || 0 };
	if (!selection || selection.mode !== "cells") return focus;
	return { row: selection.anchorRow, column: selection.anchorColumn };
}

const wholeSheetRows = (selection) => selection.mode === "columns" || selection.mode === "all";

// rowSpan is a selection's stretch of the whole result, { from, to } counted
// from 1, when some of its rows are not loaded; null when they all are, and
// for whole columns, which cover every row anyway.
export function rowSpan(selection) {
	return selection?.span && !wholeSheetRows(selection) ? selection.span : null;
}

// selectionEnds is the row numbers, in the whole result, of the cell a
// selection began at and of its far end. They hold while the loaded rows
// change around them. Whole columns have one: their active cell's.
export function selectionEnds(selection, rowNumbers = []) {
	const { span } = selection;
	if (span) return { anchor: span.anchor, focus: span.focus ?? (span.anchor === span.from ? span.to : span.from) };
	const focus = rowNumbers[selection.focusRow];
	return { anchor: wholeSheetRows(selection) ? focus : rowNumbers[selection.anchorRow], focus };
}

// activeRowNumber is the active cell's row in the whole result.
export function activeRowNumber(selection, rowNumbers = []) {
	const { anchor, focus } = selectionEnds(selection, rowNumbers);
	return selection.mode === "cells" ? anchor : focus;
}

// activeRowLoaded says whether the active cell is among the loaded rows.
export function activeRowLoaded(selection, rowNumbers = []) {
	return !selection?.span || rowNumbers.includes(activeRowNumber(selection, rowNumbers));
}

// placeSelection puts a selection whose ends are these rows of the whole
// result on the loaded rows. An end that is not loaded keeps its true row in
// the span and stands on the nearest loaded row.
export function placeSelection(selection, ends, rowNumbers) {
	const { span: _, ...placed } = selection;
	const local = (number) => {
		const index = rowNumbers.indexOf(number);
		if (index >= 0) return index;
		return number < rowNumbers[0] ? 0 : Math.max(0, rowNumbers.length - 1);
	};
	placed.focusRow = local(ends.focus);
	placed.anchorRow = wholeSheetRows(selection) ? Math.max(0, rowNumbers.length - 1) : local(ends.anchor);
	if (rowNumbers.includes(ends.anchor) && rowNumbers.includes(ends.focus)) return placed;
	return { ...placed, span: { from: Math.min(ends.anchor, ends.focus), to: Math.max(ends.anchor, ends.focus), anchor: ends.anchor, focus: ends.focus } };
}

// spanRows is the loaded part of a selection that runs past the loaded rows:
// selection.span holds its first and last rows of the whole result (counted
// from 1), and rowNumbers each loaded row's number. With no loaded row inside
// it, it is empty: endRow comes just before startRow.
export function spanRows(span, rowNumbers) {
	const startRow = rowNumbers.findIndex((number) => number >= span.from);
	return { startRow: startRow < 0 ? rowNumbers.length : startRow, endRow: rowNumbers.findLastIndex((number) => number <= span.to) };
}

// spanSelection extends a selection from the anchor row (of the whole result)
// to a far row reached by Ctrl+Shift with an arrow, Home or End, keeping the
// columns.
export function spanSelection(selection, anchorNumber, farNumber, farColumn, rowNumbers) {
	return placeSelection({ mode: "cells", anchorColumn: selection.anchorColumn, focusColumn: farColumn }, { anchor: anchorNumber, focus: farNumber }, rowNumbers);
}

export function cellCount(bounds) {
	return (bounds.endRow - bounds.startRow + 1) * (bounds.endColumn - bounds.startColumn + 1);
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
