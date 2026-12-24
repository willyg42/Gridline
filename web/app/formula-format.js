// The format a typed formula shows when it has none of its own: as in other
// spreadsheets, =SUM(E:E) over a currency column reads as currency, and
// =AVERAGE(G2:G40) over a percent column as a percentage. The result takes the
// type of the first column the formula refers to, unless the formula counts or
// measures (COUNT, LEN and the like), whose answer is a plain number.
const counting = /^=\s*(COUNT|COUNTA|COUNTBLANK|COUNTIF|COUNTIFS|ROWS|COLUMNS|LEN|ROW|COLUMN|RANK|MATCH|DAYS|NETWORKDAYS|YEAR|MONTH|DAY|WEEKDAY|WEEKNUM)\s*\(/i;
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

// inheritedNumberFormat is the number format a formula takes from what it
// refers to ("currency" or "percent"), or "" to show the number as it is.
export function inheritedNumberFormat(expression, columns) {
	const source = String(expression || "");
	if (!source.startsWith("=") || counting.test(source)) return "";
	const type = columns?.[firstReferencedColumn(source)]?.type;
	return inheritable.has(type) ? type : "";
}
