// The dashed outline round the cells a formula being typed points at
// (pointing.js). The selection's outline is solid, so the two are told apart
// without their colours. The grid and the pivot mark cells as they draw them,
// so a redraw or a scroll keeps the outline.
import { state } from "./state.js";

const sides = ["point-top", "point-bottom", "point-left", "point-right"];

// { sheetId, kind, top, bottom, left, right }, rows counted from 1 over the
// whole result, or null while nothing is pointed at.
let area = null;

export const pointedArea = () => (area && area.sheetId === state.activeWorksheetId ? area : null);
export function setPointedArea(next) { area = next; }

// markPointed marks one drawn cell by its column's index and its row's
// number, or a column heading, which has no row.
export function markPointed(cell, column, row = null) {
	const at = pointedArea();
	const across = at && column >= at.left && column <= at.right;
	const inside = across && (row === null ? at.kind === "column" : row >= at.top && row <= at.bottom);
	if (!inside) {
		if (cell.classList.contains?.("point-cell")) cell.classList.remove("point-cell", ...sides);
		return;
	}
	cell.classList.remove(...sides);
	cell.classList.add("point-cell", ...sides.filter((side) => ({
		"point-top": row === null || row === at.top && at.kind !== "column",
		"point-bottom": row === at.bottom,
		"point-left": column === at.left,
		"point-right": column === at.right,
	})[side]));
}

// paintPointed marks the drawn cells of a table or a blank sheet again.
export function paintPointed() {
	for (const heading of document.querySelectorAll("#gridHead th[data-column]")) markPointed(heading, Number(heading.dataset.column));
	for (const cell of document.querySelectorAll("#gridBody td[data-column][data-row]")) markPointed(cell, Number(cell.dataset.column), state.pageRowNumbers?.[cell.dataset.row] ?? Number(cell.dataset.row) + 1);
}
