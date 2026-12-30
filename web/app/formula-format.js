// The format a typed formula shows when it has none of its own: as in other
// spreadsheets, =SUM(E:E) over a currency column reads as currency, and
// =AVERAGE(G2:G40) over a percent column as a percentage. The result takes the
// type of the first column the formula refers to, unless the formula counts or
// measures (COUNT, LEN and the like), whose answer is a plain number.
import { closingAt } from "./every-row-model.js";
import { indexToLetters } from "./formula-columns.js";

const counting = /^=\s*(?:ALLROWS\s*\(\s*)?(COUNT|COUNTA|COUNTUNIQUE|COUNTBLANK|COUNTIF|COUNTIFS|ROWS|COLUMNS|LEN|ROW|COLUMN|RANK|RANK\.EQ|PERCENTRANK|PERCENTRANK\.INC|MATCH|XMATCH|DAYS|NETWORKDAYS|YEAR|MONTH|DAY|WEEKDAY|WEEKNUM|ISOWEEKNUM)\s*\(/i;
// SUBTOTAL counts too when its function number says so.
const countingSubtotal = /^=\s*SUBTOTAL\s*\(\s*(?:10)?[23]\s*,/i;
const counts = (source) => counting.test(source) || countingSubtotal.test(source);
const inheritable = new Set(["currency", "percent"]);

const columnIndex = (letters) => [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// firstReferencedColumn is the 0-based column of the formula's first cell,
// range or whole-column reference on this sheet, or -1.
export function firstReferencedColumn(expression) {
	const source = String(expression || "");
	// Quoted text and other sheets' references are not this sheet's columns.
	const plain = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)).replace(/(?:'[^']*'|[A-Za-z_][\w.]*)!\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{1,3}\$?\d*)?/g, (text) => " ".repeat(text.length));
	const match = /(?<![A-Za-z0-9_.$])\$?([A-Za-z]{1,3})(?:\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|:\$?[A-Za-z]{1,3})(?![A-Za-z0-9_(])/.exec(plain);
	return match ? columnIndex(match[1]) : -1;
}

// firstReferencedCell is the formula's first reference on this sheet when it
// is a single cell ({ column, row }, 0-based column, 1-based row), as =B2-C2
// starts with B2; null when it starts with a range, a whole column or none.
export function firstReferencedCell(expression) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counts(source)) return null;
	const plain = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)).replace(/(?:'[^']*'|[A-Za-z_][\w.]*)!\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{1,3}\$?\d*)?/g, (text) => " ".repeat(text.length));
	const match = /(?<![A-Za-z0-9_.$])\$?([A-Za-z]{1,3})\$?(\d+)(?![A-Za-z0-9_(:])/.exec(plain);
	if (!match || match.index !== /(?<![A-Za-z0-9_.$])\$?[A-Za-z]{1,3}(?:\$?\d+|:)/.exec(plain)?.index) return null;
	return { column: columnIndex(match[1]), row: Number(match[2]) };
}

// firstReferencedRangeStart is the first cell of the formula's first
// reference on this sheet when that is a range of cells, as =SUM(A1:A9)
// starts with A1; null otherwise. A total of cells reads as they do.
export function firstReferencedRangeStart(expression) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counts(source)) return null;
	const plain = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)).replace(/(?:'[^']*'|[A-Za-z_][\w.]*)!\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{1,3}\$?\d*)?/g, (text) => " ".repeat(text.length));
	const match = /(?<![A-Za-z0-9_.$])\$?([A-Za-z]{1,3})\$?(\d+):\$?[A-Za-z]{1,3}\$?\d+(?![A-Za-z0-9_(])/.exec(plain);
	if (!match || match.index !== /(?<![A-Za-z0-9_.$])\$?[A-Za-z]{1,3}(?:\$?\d+|:)/.exec(plain)?.index) return null;
	return { column: columnIndex(match[1]), row: Number(match[2]) };
}

// A pivot sheet's cell (=Pivot!B2) or a GETPIVOTDATA formula takes the format
// the pivot shows that value with, as a formula over a currency column does.
const sheetName = String.raw`(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))`;
const getPivotDataStart = new RegExp(String.raw`^=\s*GETPIVOTDATA\s*\(\s*"((?:[^"]|"")*)"\s*,\s*${sheetName}!`, "i");
// A range takes it from its first cell, as =MAX(Pivot!C2:C7) does.
const sheetCell = new RegExp(String.raw`(?<![A-Za-z0-9_.$'])${sheetName}!\$?([A-Za-z]{1,3})\$?(\d+)(?![\dA-Za-z(])(:\$?[A-Za-z]{1,3}\$?\d+)?`);

// A value GETPIVOTDATA finds that the pivot shows as a plain number (a
// count): the formula is a plain number too, whatever cell it names.
const plainValue = Object.freeze({});

// inheritedPivotFormat is the cell format a formula takes from the pivot it
// reads, or null. `pivotDataFor(sheet)` gives a pivot sheet's drawn data by
// the sheet's name; `formatAt(data, row, column)` and `valueFormat(data, name)`
// read it.
export function inheritedPivotFormat(expression, pivotDataFor, { formatAt, valueFormat }) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counts(source)) return null;
	const sheetOf = (match, offset) => (match[offset] !== undefined ? match[offset].replaceAll("''", "'") : match[offset + 1]);
	const lookup = getPivotDataStart.exec(source);
	if (lookup) {
		const data = pivotDataFor(sheetOf(lookup, 2));
		return data ? valueFormat(data, lookup[1].replaceAll('""', '"')) || plainValue : null;
	}
	const unquoted = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length));
	const cell = sheetCell.exec(unquoted);
	if (!cell) return null;
	const data = pivotDataFor(sheetOf(cell, 1));
	if (!data) return null;
	const [row, column] = [Number(cell[4]), columnIndex(cell[3])];
	// A range may begin on the heading row, which has no format of its own.
	return formatAt(data, row, column) || (cell[5] ? formatAt(data, row + 1, column) : null);
}

// Another sheet's column, whole, as a range or one cell of it:
// 'Worksheet 1'!E:E, Sales!E2:E90 or Sales!E2.
const sheetColumnReference = new RegExp(String.raw`(?<![A-Za-z0-9_.$'])${sheetName}!\$?([A-Za-z]{1,3})(?:\$?\d*:\$?[A-Za-z]{1,3}\$?\d*|\$?\d+(?![\dA-Za-z(]))`);

// inheritedSheetColumnFormat is "currency" or "percent" when the formula's
// first reference to another sheet's columns is to such a column, as
// =SUMIFS('Worksheet 1'!E:E, …) over Net sales reads as currency; otherwise
// "". `columnsFor(sheet)` gives that sheet's columns, A first, or null.
export function inheritedSheetColumnFormat(expression, columnsFor) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counts(source)) return "";
	const unquoted = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length));
	const match = sheetColumnReference.exec(unquoted);
	if (!match) return "";
	const sheet = match[1] !== undefined ? match[1].replaceAll("''", "'") : match[2];
	const type = columnsFor(sheet)?.[columnIndex(match[3])]?.type;
	return inheritable.has(type) ? type : "";
}

// oneColumnEach is a formula that is one XLOOKUP returning several columns, as
// one formula a column, left to right: a cell holds one value, so they fill the
// cells beside it. Otherwise null.
export function oneColumnEach(expression) {
	const source = String(expression || "").trim();
	const start = /^=\s*XLOOKUP\s*\(/i.exec(source);
	if (!start || closingAt(source, start[0].length - 1) !== source.length - 1) return null;
	const parts = callArguments(source, start[0].length);
	const returned = /^((?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?(\$?)([A-Za-z]{1,3})(\$?\d*):(\$?)([A-Za-z]{1,3})(\$?\d*)$/.exec(parts[2] || "");
	if (!returned) return null;
	const [, sheet = "", fix, from, top, , to, bottom] = returned;
	const [first, last] = [columnIndex(from), columnIndex(to)];
	if (last <= first || last - first >= maximumColumnsFilled) return null;
	return Array.from({ length: last - first + 1 }, (_, at) => {
		const letters = indexToLetters(first + at);
		return `=XLOOKUP(${parts.map((part, index) => (index === 2 ? `${sheet}${fix}${letters}${top}:${fix}${letters}${bottom}` : part)).join(", ")})`;
	});
}

const maximumColumnsFilled = 26;

// answeredFrom is the part of a formula its format comes from: for a lookup,
// the cells it answers with, not the ones it searches, as
// =XLOOKUP(A2, 'Worksheet 1'!C:C, 'Worksheet 1'!E:E) is a cell of E; any other
// formula as it is, less a SUMPRODUCT's conditions. A lookup whose result
// cannot be told is "".
const lookupStart = /^=\s*(?:(?:IFERROR|IFNA)\s*\(\s*)?(XLOOKUP|VLOOKUP)\s*\(/i;
const lookupTable = /^((?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?\$?([A-Za-z]{1,3})(\$?\d*):\$?([A-Za-z]{1,3})(\$?\d*)$/;

// A condition of SUMPRODUCT, such as (C:C="West"), is not what it adds up.
const conditionPart = /\(\s*(?:(?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?\$?[A-Za-z]{1,3}\$?\d*:\$?[A-Za-z]{1,3}\$?\d*\s*(?:<>|<=|>=|=|<|>)(?:"(?:[^"]|"")*"|[^()"])*\)/g;

// A figure of the values an IF keeps, as =MEDIAN(IF(C:C="West", E:E)), reads
// as those values do, not as the column the condition tests.
const figureOfIf = /^=\s*(?:MEDIAN|AVERAGE|MAX|MIN|SUM|LARGE|SMALL|MODE(?:\.\w+)?|PERCENTILE(?:\.\w+)?|QUARTILE(?:\.\w+)?|STDEV(?:\.\w+)?)\s*\(\s*IF\s*\(/i;

export function answeredFrom(expression) {
	const source = String(expression || "");
	const kept = figureOfIf.exec(source);
	if (kept) {
		const value = callArguments(source, kept[0].length)[1];
		return value ? `=${value}` : source;
	}
	if (/^=\s*SUMPRODUCT\s*\(/i.test(source)) return source.replace(conditionPart, "1");
	// SUMIF and AVERAGEIF answer with their third range, not the one they test.
	const tested = /^=\s*(?:(?:IFERROR|IFNA)\s*\(\s*)?(?:SUMIF|AVERAGEIF)\s*\(/i.exec(source);
	if (tested) {
		const summed = callArguments(source, tested[0].length)[2];
		return summed ? `=${summed}` : source;
	}
	const lookup = lookupStart.exec(source);
	if (!lookup) return source;
	const parts = callArguments(source, lookup[0].length);
	if (lookup[1].toUpperCase() === "XLOOKUP") return parts[2] ? `=${parts[2]}` : "";
	const table = lookupTable.exec(parts[1] || "");
	const place = Number(parts[2]);
	if (!table || !Number.isInteger(place) || place < 1) return "";
	const letters = indexToLetters(columnIndex(table[2]) + place - 1);
	return `=${table[1] || ""}${letters}${table[3]}:${letters}${table[5]}`;
}

// callArguments splits a call's arguments, from just after its "(", at the
// commas outside brackets, quoted text and quoted sheet names.
function callArguments(source, start) {
	const found = [];
	let depth = 0;
	let from = start;
	for (const token of source.slice(start).matchAll(/"(?:[^"]|"")*"|'(?:[^']|'')*'|[(),]/g)) {
		const at = start + token.index;
		if (token[0] === "(") depth += 1;
		else if (token[0] === ")" && depth-- === 0) {
			found.push(source.slice(from, at).trim());
			return found;
		} else if (token[0] === "," && depth === 0) {
			found.push(source.slice(from, at).trim());
			from = at + 1;
		}
	}
	found.push(source.slice(from).trim());
	return found;
}

// inheritedNumberFormat is the number format a formula takes from what it
// refers to ("currency" or "percent"), or "" to show the number as it is.
export function inheritedNumberFormat(expression, columns) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counts(source)) return "";
	const type = columns?.[firstReferencedColumn(source)]?.type;
	return inheritable.has(type) ? type : "";
}

// isMoneyFormat says whether a cell format shows money: currency, accounting,
// or a custom code with a currency sign (Millions of money).
export function isMoneyFormat(format) {
	if (!format?.numberFormat) return false;
	if (format.numberFormat === "currency" || format.numberFormat === "accounting") return true;
	return format.numberFormat === "custom" && /[$\u00a3\u20ac\u00a5]/.test(String(format.code || ""));
}

// isScaledCountFormat says whether a cell format shows a count in thousands or
// millions (#,##0.0,,"M"), which a ratio of two counts does not take either.
export function isScaledCountFormat(format) {
	return format?.numberFormat === "custom" && !isMoneyFormat(format) && /[0#],+(?![0#])/.test(String(format.code || "").replace(/"[^"]*"/g, '""'));
}
