// Cells pasted from a list cut to its first rows keep a mark in their format
// (cutList: how many rows the list showed), and a formula that reads them is
// marked with it: its total is not a total of all of the list. Figures of a
// period the data covers only in part (a month with some of its days) are
// marked the same way (partial: which period, and the days it has).
import { state } from "./state.js";
import { blankSheetTable, findWorksheet } from "./sheet-references.js";
import { isBlankSheetSource, placeOf } from "./blank-sheet-model.js";

const columnNumber = (letters) => [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// marked are a store of formats' cells that carry the mark.
const marked = (formats) => Object.entries(formats || {}).flatMap(([key, format]) => {
	const place = (format?.cutList || format?.partial) && placeOf(key);
	return place ? [{ ...place, rows: format.cutList || 0, partial: format.partial || "" }] : [];
});

// Another sheet's cells and ranges as a formula writes them: Sheet!B2, 'A b'!E:E.
const elsewhere = /(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!\$?([A-Za-z]+)\$?(\d*)(?::\$?([A-Za-z]+)\$?(\d*))?/g;

// joined takes a marked cell's marks into those found so far.
function joined(found, cell) {
	found.rows = Math.max(found.rows, cell.rows);
	found.partial ||= cell.partial;
	return found;
}

function readsOnOtherSheets(expression, found) {
	for (const match of String(expression).replace(/"[^"]*"/g, "").matchAll(elsewhere)) {
		const table = blankSheetTable(findWorksheet(state.worksheets, match[1] !== undefined ? match[1].replaceAll("''", "'") : match[2]));
		if (!table) continue;
		const [from, to] = [match[3], match[5] || match[3]].map(columnNumber).sort((a, b) => a - b);
		const ends = [match[4], match[5] ? match[6] : match[4]].map(Number);
		const [top, bottom] = ends.every(Boolean) ? ends.sort((a, b) => a - b) : [1, Infinity];
		for (const cell of marked(table.formats)) {
			if (cell.row >= top && cell.row <= bottom && cell.column >= from && cell.column <= to) joined(found, cell);
		}
	}
	return found;
}

// pastedRead is the marks of the pasted cells that the formula in the cell
// `key` of the sheet on screen reads, itself or through the formulas it reads:
// { rows, partial }.
function pastedRead(key) {
	const found = { rows: 0, partial: "" };
	if (!isBlankSheetSource(state.source)) return found;
	const here = marked(state.formats);
	const seen = new Set();
	const read = (each) => {
		const formula = state.formulas?.[each];
		if (!formula || seen.has(each)) return;
		seen.add(each);
		readsOnOtherSheets(formula.expression ?? formula, found);
		for (const block of state.formulaValueCache?.get(each)?.reads || []) {
			const inside = (cell) => cell.row - 1 >= block.top && cell.row - 1 <= block.bottom && cell.column >= block.left && cell.column <= block.right;
			for (const cell of here) if (inside(cell)) joined(found, cell);
			for (const other of Object.keys(state.formulas || {})) {
				const place = placeOf(other);
				if (place && inside(place)) read(other);
			}
		}
	};
	read(key);
	return found;
}

// pastedCutRead is how many rows the cut list had that the formula reads
// pasted cells of, or 0; pastedPartialRead the partial period it reads, or "".
export const pastedCutRead = (key) => pastedRead(key).rows;
export const pastedPartialRead = (key) => pastedRead(key).partial;

const counted = (rows) => rows.toLocaleString("en-US");
export const pastedBlockNote = (rows) => `Pasted from a list cut to its first ${counted(rows)} rows: not all of the list`;
// The status bar adds this to the figures of a selection that takes any in.
export const pastedSummaryNote = "Includes cells pasted from a cut list: not a total of all of it";
export const pastedCutNote = (rows) => `Reads cells pasted from a list cut to its first ${counted(rows)} rows: not a total of all of it`;

export const pastedPartialBlockNote = (partial) => `Pasted figure of ${partial}: not like for like with a whole period`;
export const pastedPartialSummaryNote = "Includes figures of a partial period";
export const pastedPartialNote = (partial) => `Reads a pasted figure of ${partial}: not like for like with a whole period`;
