// What a calculated column sends to the server: its definition and, when its
// formula reads ranges of a blank sheet (XLOOKUP([Rep], Quotas!A2:A20,
// Quotas!B2:B20)), the values in those ranges now. The server binds them as
// parameters; the sheet itself is never sent. Because the values are part of
// the definition, changing the sheet makes a new query. Pure functions.
import { cutListIn } from "./list-spill.js";
import { blankSheetTable, boundedColumns, findWorksheet, lastUsedRowOf, sheetReader } from "./sheet-references.js";

export const maximumRangeCells = 1000;

// A sheet range in a formula, outside strings and [column] references.
// Whole columns (Quotas!A:B) are matched too; they are sent bounded to the rows in use.
const rangePattern = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!(?:(\$?[A-Za-z]{1,3}\$?\d+):(\$?[A-Za-z]{1,3}\$?\d+)|(\$?[A-Za-z]{1,3}):(\$?[A-Za-z]{1,3})(?![A-Za-z0-9_(]))/;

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
			if (match[5]) found.push({ sheet, start: match[5], end: match[6], whole: true, index, length: match[0].length });
			else found.push({ sheet, start: match[3], end: match[4], key: rangeKey(sheet, match[3], match[4]), index, length: match[0].length });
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

// boundedSheetExpression writes whole columns of a blank sheet (Quotas!A:A) as
// the cells in use (Quotas!A1:A12), the form the server reads. Other text is
// unchanged; a whole column of a sheet that is not blank is left for
// sheetRangeProblem to explain. Every whole column of one sheet ends at the
// same row, the last in use in any of them, so XLOOKUP(…, Quotas!A:A,
// Quotas!B:B) pairs its ranges row for row even when one column has a total
// below the others.
export function boundedSheetExpression(expression, worksheets) {
	let text = String(expression || "");
	const whole = sheetRangesIn(text).filter((found) => found.whole);
	const lastRows = new Map();
	for (const range of whole) {
		const table = blankSheetTable(findWorksheet(worksheets, range.sheet));
		if (!table) continue;
		const sheet = String(range.sheet).toLowerCase();
		lastRows.set(sheet, Math.max(lastRows.get(sheet) || 1, lastUsedRowOf(table, range.start, range.end)));
	}
	for (const range of whole.reverse()) {
		const table = blankSheetTable(findWorksheet(worksheets, range.sheet));
		if (!table) continue;
		const [start, end] = boundedColumns(table, range.start, range.end, lastRows.get(String(range.sheet).toLowerCase()));
		const prefix = text.slice(range.index, range.index + range.length).split("!")[0];
		text = `${text.slice(0, range.index)}${prefix}!${start}:${end}${text.slice(range.index + range.length)}`;
	}
	return text;
}

// cutListRead is why a range cannot be sent because it takes in a list cut to
// its first rows: the values sent would pass for all of them.
function cutListRead(expression, worksheets) {
	const reader = sheetReader(worksheets);
	for (const range of sheetRangesIn(expression)) {
		const table = blankSheetTable(findWorksheet(worksheets, range.sheet));
		if (!table) continue;
		const [from, to] = [range.start, range.end].map((text) => {
			const [, letters, row] = text.replaceAll("$", "").toUpperCase().match(/^([A-Z]+)(\d*)$/);
			return { column: [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1, row: Number(row) };
		});
		const list = cutListIn(reader.lists(range.sheet, table, new Set()), { left: Math.min(from.column, to.column), right: Math.max(from.column, to.column), top: range.whole ? 1 : Math.min(from.row, to.row), bottom: range.whole ? Infinity : Math.max(from.row, to.row) });
		if (list) return `${range.sheet} has a list cut to its first ${list.rows.toLocaleString("en-US")} rows in the range this reads; narrow it with FILTER or TAKE`;
	}
	return "";
}

// sheetRangeProblem is why a formula's sheet ranges cannot be sent, or "".
export function sheetRangeProblem(expression, worksheets) {
	const cut = cutListRead(expression, worksheets);
	if (cut) return cut;
	expression = boundedSheetExpression(expression, worksheets);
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
	expression = boundedSheetExpression(expression, worksheets);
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
