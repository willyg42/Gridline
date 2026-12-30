// Cells pasted from a list cut to its first rows keep a mark in their format
// (cutList: how many rows the list showed), and a formula that reads them is
// marked with it: its total is not a total of all of the list.
import { state } from "./state.js";
import { blankSheetTable, findWorksheet } from "./sheet-references.js";
import { isBlankSheetSource, placeOf } from "./blank-sheet-model.js";

const columnNumber = (letters) => [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// marked are a store of formats' cells that carry the mark.
const marked = (formats) => Object.entries(formats || {}).flatMap(([key, format]) => {
	const place = format?.cutList && placeOf(key);
	return place ? [{ ...place, rows: format.cutList }] : [];
});

// Another sheet's cells and ranges as a formula writes them: Sheet!B2, 'A b'!E:E.
const elsewhere = /(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!\$?([A-Za-z]+)\$?(\d*)(?::\$?([A-Za-z]+)\$?(\d*))?/g;

function readsOnOtherSheets(expression) {
	let rows = 0;
	for (const match of String(expression).replace(/"[^"]*"/g, "").matchAll(elsewhere)) {
		const table = blankSheetTable(findWorksheet(state.worksheets, match[1] !== undefined ? match[1].replaceAll("''", "'") : match[2]));
		if (!table) continue;
		const [from, to] = [match[3], match[5] || match[3]].map(columnNumber).sort((a, b) => a - b);
		const ends = [match[4], match[5] ? match[6] : match[4]].map(Number);
		const [top, bottom] = ends.every(Boolean) ? ends.sort((a, b) => a - b) : [1, Infinity];
		for (const cell of marked(table.formats)) {
			if (cell.row >= top && cell.row <= bottom && cell.column >= from && cell.column <= to) rows = Math.max(rows, cell.rows);
		}
	}
	return rows;
}

// pastedCutRead is how many rows the cut list had that the formula in the cell
// `key` of the sheet on screen reads pasted cells of, itself or through the
// formulas it reads, or 0.
export function pastedCutRead(key) {
	if (!isBlankSheetSource(state.source)) return 0;
	const here = marked(state.formats);
	const seen = new Set();
	const read = (each) => {
		const formula = state.formulas?.[each];
		if (!formula || seen.has(each)) return 0;
		seen.add(each);
		let rows = readsOnOtherSheets(formula.expression ?? formula);
		for (const block of state.formulaValueCache?.get(each)?.reads || []) {
			const inside = (cell) => cell.row - 1 >= block.top && cell.row - 1 <= block.bottom && cell.column >= block.left && cell.column <= block.right;
			for (const cell of here) if (inside(cell)) rows = Math.max(rows, cell.rows);
			for (const other of Object.keys(state.formulas || {})) {
				const place = placeOf(other);
				if (place && inside(place)) rows = Math.max(rows, read(other));
			}
		}
		return rows;
	};
	return read(key);
}

const counted = (rows) => rows.toLocaleString("en-US");
export const pastedBlockNote = (rows) => `Pasted from a list cut to its first ${counted(rows)} rows: not all of the list`;
// The status bar adds this to the figures of a selection that takes any in.
export const pastedSummaryNote = "Includes cells pasted from a cut list: not a total of all of it";
export const pastedCutNote = (rows) => `Reads cells pasted from a list cut to its first ${counted(rows)} rows: not a total of all of it`;
