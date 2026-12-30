// Go To Special: which loaded cells to select by what they hold. The cells
// are found among the loaded rows only, as the rest of the table is not in
// the browser; the dialog says so.
import { errorCodes } from "./error-hints.js";

export const specialKinds = [
	{ id: "blanks", label: "Blanks", description: "Empty cells" },
	{ id: "values", label: "Typed values", description: "Cells you typed a value into" },
	{ id: "formulas", label: "Formulas", description: "Cells with a formula" },
	{ id: "errors", label: "Errors", description: "Cells that show an error such as #DIV/0!" },
	{ id: "notes", label: "Notes", description: "Cells with a note" },
];

// Most cells one Go To Special selects, as edits and formats are limited to
// that many at a time.
export const specialCellLimit = 10000;

export function isErrorValue(value) {
	return typeof value === "string" && errorCodes.includes(value);
}

function isBlank(value) {
	return value === null || value === undefined || value === "";
}

// matchesKind says whether a cell is one Go To Special picks. `overlay` is
// what was typed into the cell (kind "value" or "formula"), or null.
export function matchesKind(kind, value, overlay, note = "") {
	if (kind === "blanks") return isBlank(value);
	if (kind === "values") return overlay?.kind === "value" && !isBlank(overlay.value);
	if (kind === "formulas") return overlay?.kind === "formula";
	if (kind === "errors") return isErrorValue(value);
	if (kind === "notes") return Boolean(note);
	return false;
}

// findSpecialCells lists, row by row, the cells of `bounds` that match `kind`,
// stopping at `limit`. `cell(row, column)` returns { value, overlay }.
export function findSpecialCells(kind, bounds, cell, limit = specialCellLimit) {
	const found = [];
	let more = false;
	for (let row = bounds.startRow; row <= bounds.endRow && !more; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const { value, overlay, note } = cell(row, column);
			if (!matchesKind(kind, value, overlay, note)) continue;
			if (found.length === limit) { more = true; break; }
			found.push({ row, column });
		}
	}
	return { cells: found, more };
}

// joinFound puts what was found in two parts of the selection together.
export function joinFound(one, other) {
	const cells = [...one.cells, ...other.cells];
	return { cells: cells.slice(0, specialCellLimit), more: one.more || other.more || cells.length > specialCellLimit };
}

// specialSummary says what was selected, or why nothing was.
export function specialSummary(kind, found, withinSelection) {
	const label = specialKinds.find((entry) => entry.id === kind)?.label.toLowerCase() || "cells";
	const where = withinSelection ? "in the selection" : "in the loaded rows";
	if (!found.cells.length) return `No ${label} ${where}`;
	const count = found.cells.length.toLocaleString("en-US");
	const noun = found.cells.length === 1 ? label.replace(/s$/, "") : label;
	return found.more ? `Selected the first ${count} ${label} ${where}` : `Selected ${count} ${noun} ${where}`;
}
