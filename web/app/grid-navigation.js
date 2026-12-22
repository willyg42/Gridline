// Keyboard jumps across the loaded rows, as in other spreadsheets: Home and End
// go to the row's first and last column, Page Up and Page Down move a screen,
// and Ctrl with an arrow, Home or End goes to the edge of the data. The grid only
// holds a window of the result, so "the edge" is the edge of the loaded rows,
// except Ctrl+Home and Ctrl+End, which can load the start and end of the result.

// navigationTarget returns the cell a key moves to, or null when the key is not
// a jump. at is the focus cell, size the loaded rows and columns, and screenRows
// how many rows fit in the grid.
export function navigationTarget(key, ctrl, at, size, screenRows) {
	const lastRow = Math.max(0, size.rows - 1);
	const lastColumn = Math.max(0, size.columns - 1);
	const screen = Math.max(1, screenRows);
	if (ctrl) {
		switch (key) {
			case "Home": return { row: 0, column: 0 };
			case "End": return { row: lastRow, column: lastColumn };
			case "ArrowUp": return { row: 0, column: at.column };
			case "ArrowDown": return { row: lastRow, column: at.column };
			case "ArrowLeft": return { row: at.row, column: 0 };
			case "ArrowRight": return { row: at.row, column: lastColumn };
			default: return null;
		}
	}
	switch (key) {
		case "Home": return { row: at.row, column: 0 };
		case "End": return { row: at.row, column: lastColumn };
		case "PageUp": return { row: Math.max(0, at.row - screen), column: at.column };
		case "PageDown": return { row: Math.min(lastRow, at.row + screen), column: at.column };
		default: return null;
	}
}

// screenRowCount is how many whole rows fit under the header, less one so the
// row you were on stays in view after a page jump.
export function screenRowCount(viewportHeight, headerHeight, rowHeight) {
	return Math.max(1, Math.floor((viewportHeight - headerHeight) / rowHeight) - 1);
}

// dataEdge is where Ctrl with an arrow lands along one row or column, as in
// other spreadsheets: from a filled cell whose neighbour is filled, the last
// filled cell before a blank; otherwise the next filled cell. filled(i) says
// whether position i holds a value; positions run from 0 to length - 1. When
// no stop is found the move runs to the end, and reachedEnd says so, because
// beyond the loaded rows the table may go on.
export function dataEdge(filled, length, from, step) {
	const last = length - 1;
	const inside = (index) => index >= 0 && index <= last;
	let at = from;
	if (!inside(at + step)) return { index: at, reachedEnd: true };
	if (filled(at) && filled(at + step)) {
		while (inside(at + step) && filled(at + step)) at += step;
		return { index: at, reachedEnd: !inside(at + step) };
	}
	at += step;
	while (inside(at) && !filled(at)) at += step;
	if (inside(at)) return { index: at, reachedEnd: false };
	return { index: at - step, reachedEnd: true };
}
