// Paste Special: which parts of a copied block to paste, and whether to turn
// its rows into columns. Pure functions; clipboard-actions.js applies them.
//
// A copied cell is { value } or { formula, value }, with an optional
// `format`, as selectionClipboardPayload makes it.

export const pasteModes = [
	{ id: "all", label: "All", description: "Values, formulas and formats" },
	{ id: "values", label: "Values", description: "What the cells show, without formulas or formats" },
	{ id: "formulas", label: "Formulas", description: "Values and formulas, keeping the formats here" },
	{ id: "formats", label: "Formats", description: "Only the formats, keeping the contents here" },
];

const modeIds = new Set(pasteModes.map((mode) => mode.id));

export function validPasteMode(mode) {
	return modeIds.has(mode) ? mode : "all";
}

// transposeMatrix turns rows into columns. A short row counts as blanks.
export function transposeMatrix(matrix) {
	const width = Math.max(0, ...matrix.map((row) => row.length));
	return Array.from({ length: width }, (_, column) => matrix.map((row) => row[column] || { value: "" }));
}

const blankCell = (cell) => typeof cell?.formula !== "string" && (cell?.value === undefined || cell?.value === null || cell?.value === "");

// arrangePaste lists where each copied cell goes: its offset from the paste's
// first cell, and its offset in the copied block (they differ when
// transposed). Blank copied cells are left out when skipBlanks is set.
export function arrangePaste(matrix, { transpose = false, skipBlanks = false } = {}) {
	const placed = [];
	matrix.forEach((row, sourceRow) => row.forEach((cell, sourceColumn) => {
		if (skipBlanks && blankCell(cell)) return;
		placed.push({
			rowOffset: transpose ? sourceColumn : sourceRow,
			columnOffset: transpose ? sourceRow : sourceColumn,
			sourceRow,
			sourceColumn,
			cell: cell || { value: "" },
		});
	}));
	const rows = transpose ? Math.max(0, ...matrix.map((row) => row.length)) : matrix.length;
	const columns = transpose ? matrix.length : Math.max(0, ...matrix.map((row) => row.length));
	return { placed, rows, columns };
}

// pasteContent is what a copied cell puts in the cell, under a mode: a
// formula, a value, or null to leave the contents alone.
export function pasteContent(cell, mode) {
	if (mode === "formats") return null;
	if (mode === "values") return { value: cell.value ?? "" };
	return typeof cell.formula === "string" ? { formula: cell.formula } : { value: cell.value ?? "" };
}

// pastesFormats says whether a mode carries the copied formats.
export const pastesFormats = (mode) => mode === "all" || mode === "formats";
