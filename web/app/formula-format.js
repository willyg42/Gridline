// The format a typed formula shows when it has none of its own: as in other
// spreadsheets, =SUM(E:E) over a currency column reads as currency, and
// =AVERAGE(G2:G40) over a percent column as a percentage. The result takes the
// type of the first column the formula refers to, unless the formula counts or
// measures (COUNT, LEN and the like), whose answer is a plain number.
const counting = /^=\s*(COUNT|COUNTA|COUNTBLANK|COUNTIF|COUNTIFS|ROWS|COLUMNS|LEN|ROW|COLUMN|RANK|RANK\.EQ|PERCENTRANK|PERCENTRANK\.INC|MATCH|DAYS|NETWORKDAYS|YEAR|MONTH|DAY|WEEKDAY|WEEKNUM|ISOWEEKNUM)\s*\(/i;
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
	if (!source.startsWith("=") || counting.test(source)) return null;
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
	if (!source.startsWith("=") || counting.test(source)) return null;
	const plain = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)).replace(/(?:'[^']*'|[A-Za-z_][\w.]*)!\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{1,3}\$?\d*)?/g, (text) => " ".repeat(text.length));
	const match = /(?<![A-Za-z0-9_.$])\$?([A-Za-z]{1,3})\$?(\d+):\$?[A-Za-z]{1,3}\$?\d+(?![A-Za-z0-9_(])/.exec(plain);
	if (!match || match.index !== /(?<![A-Za-z0-9_.$])\$?[A-Za-z]{1,3}(?:\$?\d+|:)/.exec(plain)?.index) return null;
	return { column: columnIndex(match[1]), row: Number(match[2]) };
}

// A pivot sheet's cell (=Pivot!B2) or a GETPIVOTDATA formula takes the format
// the pivot shows that value with, as a formula over a currency column does.
const sheetName = String.raw`(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))`;
const getPivotDataStart = new RegExp(String.raw`^=\s*GETPIVOTDATA\s*\(\s*"((?:[^"]|"")*)"\s*,\s*${sheetName}!`, "i");
const sheetCell = new RegExp(String.raw`(?<![A-Za-z0-9_.$'])${sheetName}!\$?([A-Za-z]{1,3})\$?(\d+)(?![\d:A-Za-z(])`);

// inheritedPivotFormat is the cell format a formula takes from the pivot it
// reads, or null. `pivotDataFor(sheet)` gives a pivot sheet's drawn data by
// the sheet's name; `formatAt(data, row, column)` and `valueFormat(data, name)`
// read it.
export function inheritedPivotFormat(expression, pivotDataFor, { formatAt, valueFormat }) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counting.test(source)) return null;
	const sheetOf = (match, offset) => (match[offset] !== undefined ? match[offset].replaceAll("''", "'") : match[offset + 1]);
	const lookup = getPivotDataStart.exec(source);
	if (lookup) {
		const data = pivotDataFor(sheetOf(lookup, 2));
		return data ? valueFormat(data, lookup[1].replaceAll('""', '"')) : null;
	}
	const unquoted = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length));
	const cell = sheetCell.exec(unquoted);
	if (!cell) return null;
	const data = pivotDataFor(sheetOf(cell, 1));
	return data ? formatAt(data, Number(cell[4]), columnIndex(cell[3])) : null;
}

// Another sheet's column, whole or as a range: 'Worksheet 1'!E:E or Sales!E2:E90.
const sheetColumnReference = new RegExp(String.raw`(?<![A-Za-z0-9_.$'])${sheetName}!\$?([A-Za-z]{1,3})\$?\d*:\$?[A-Za-z]{1,3}\$?\d*`);

// inheritedSheetColumnFormat is "currency" or "percent" when the formula's
// first reference to another sheet's columns is to such a column, as
// =SUMIFS('Worksheet 1'!E:E, …) over Net sales reads as currency; otherwise
// "". `columnsFor(sheet)` gives that sheet's columns, A first, or null.
export function inheritedSheetColumnFormat(expression, columnsFor) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counting.test(source)) return "";
	const unquoted = source.replace(/"[^"]*"/g, (text) => " ".repeat(text.length));
	const match = sheetColumnReference.exec(unquoted);
	if (!match) return "";
	const sheet = match[1] !== undefined ? match[1].replaceAll("''", "'") : match[2];
	const type = columnsFor(sheet)?.[columnIndex(match[3])]?.type;
	return inheritable.has(type) ? type : "";
}

// inheritedNumberFormat is the number format a formula takes from what it
// refers to ("currency" or "percent"), or "" to show the number as it is.
export function inheritedNumberFormat(expression, columns) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counting.test(source)) return "";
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

// isRatio says whether a formula is one amount divided by another, as
// =B2/C2, =A2/GETPIVOTDATA(…) or =SUM(E:E)/SUM(F:F): money over money is then
// a ratio, not money. Dividing by a plain number or a count (=A2/12,
// =SUM(E:E)/COUNT(E:E)) keeps the amount's format.
const amount = String.raw`(?:(?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?\$?[A-Za-z]{1,3}\$?\d+|(?:GETPIVOTDATA|SUM|SUMIF|SUMIFS)\s*\(.*\)`;
const ratioShape = new RegExp(String.raw`^=\s*(?:${amount})\s*/\s*(${amount})\s*$`, "i");
export function isRatio(expression) {
	const source = String(expression || "");
	const match = ratioShape.exec(source);
	if (!match) return false;
	// One division at the top: no other operator outside parentheses and quotes.
	let depth = 0;
	let divisions = 0;
	for (const character of source.slice(1).replace(/"[^"]*"/g, "")) {
		if (character === "(") depth += 1;
		else if (character === ")") depth -= 1;
		else if (depth === 0 && character === "/") divisions += 1;
		else if (depth === 0 && "+-*^&".includes(character)) return false;
	}
	return divisions === 1;
}
