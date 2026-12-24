// What a calculated column sends to the server: its definition and, when its
// formula reads ranges of a blank sheet (XLOOKUP([Rep], Quotas!A2:A20,
// Quotas!B2:B20)), the values in those ranges now. The server binds them as
// parameters; the sheet itself is never sent. Because the values are part of
// the definition, changing the sheet makes a new query. Pure functions.
import { blankSheetTable, findWorksheet, sheetReader } from "./sheet-references.js";

export const maximumRangeCells = 1000;

// A sheet range in a formula, outside strings and [column] references.
const rangePattern = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!(\$?[A-Za-z]{1,3}\$?\d+):(\$?[A-Za-z]{1,3}\$?\d+)/;

// rangeKey names a range as the server does (formula.RangeKey).
export const rangeKey = (sheet, start, end) => `${String(sheet).toLowerCase()}!${start.replaceAll("$", "").toUpperCase()}:${end.replaceAll("$", "").toUpperCase()}`;

// sheetRangesIn lists the sheet ranges a calculated column's formula reads.
export function sheetRangesIn(expression) {
	const text = String(expression || "");
	const found = [];
	for (let index = 0; index < text.length;) {
		const character = text[index];
		if (character === '"') {
			index += 1;
			while (index < text.length && !(text[index] === '"' && text[index + 1] !== '"')) index += text[index] === '"' ? 2 : 1;
			index += 1;
			continue;
		}
		if (character === "[") {
			const end = text.indexOf("]", index + 1);
			index = end < 0 ? text.length : end + 1;
			continue;
		}
		const match = /[A-Za-z0-9_.]/.test(text[index - 1] || "") ? null : text.slice(index).match(rangePattern);
		if (match) {
			const sheet = match[1] !== undefined ? match[1].replaceAll("''", "'") : match[2];
			found.push({ sheet, start: match[3], end: match[4], key: rangeKey(sheet, match[3], match[4]) });
			index += match[0].length;
			continue;
		}
		index += 1;
	}
	return found;
}

const plain = (value) => (value === null || value === undefined ? null : ["string", "number", "boolean"].includes(typeof value) && (typeof value !== "number" || Number.isFinite(value)) ? value : String(value));

// rangeCells is how many cells a range covers.
const rangeCells = (start, end) => {
	const corner = (reference) => {
		const [, letters, row] = reference.replaceAll("$", "").toUpperCase().match(/^([A-Z]+)(\d+)$/);
		return { column: [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0), row: Number(row) };
	};
	const from = corner(start);
	const to = corner(end);
	return (Math.abs(to.row - from.row) + 1) * (Math.abs(to.column - from.column) + 1);
};

// sheetRangeProblem is why a formula's sheet ranges cannot be sent, or "".
export function sheetRangeProblem(expression, worksheets) {
	for (const range of sheetRangesIn(expression)) {
		const worksheet = findWorksheet(worksheets, range.sheet);
		if (!worksheet) return `There is no worksheet named ${range.sheet}`;
		if (!blankSheetTable(worksheet)) return `${worksheet.name} shows a table; a calculated column can look up only in a blank sheet`;
		if (rangeCells(range.start, range.end) > maximumRangeCells) return `${range.sheet}!${range.start}:${range.end} has more than ${maximumRangeCells.toLocaleString("en-US")} cells; use a smaller range`;
	}
	return "";
}

// calculatedColumnSpec is one column as the server takes it.
export function calculatedColumnSpec({ key, name, expression, type }, worksheets) {
	const spec = { key, name, expression, type };
	const ranges = sheetRangesIn(expression);
	if (!ranges.length || sheetRangeProblem(expression, worksheets)) return spec;
	const reader = sheetReader(worksheets);
	spec.ranges = {};
	for (const range of ranges) spec.ranges[range.key] = reader.range(range.sheet, range.start, range.end).map(plain);
	return spec;
}

// calculatedColumnSpecs is every calculated column as the server takes them.
export const calculatedColumnSpecs = (columns, worksheets) => (columns || []).map((column) => calculatedColumnSpec(column, worksheets));

// sheetRangesSignature names the blank-sheet values a set of calculated
// columns was read with, so a page read before a quota changed can be told
// apart from one read after.
export const sheetRangesSignature = (specs) => JSON.stringify((specs || []).map((spec) => spec.ranges || null));
