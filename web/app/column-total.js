// A formula typed on or beside a table that reads whole columns by letter, as
// a spreadsheet's total does: =SUM(E:E). In a calculated column the same is
// written =SUM([Net sales]), and gives one figure on every row; the total by
// itself belongs in a cell of a blank sheet, =SUM('Worksheet 1'!E:E). Pure
// functions over the formula's text and the columns on screen ({ key, label }).
import { indexToLetters, lettersToIndex } from "./formula-columns.js";

// Text, another sheet's cells, a column in brackets, cells and whole columns,
// names and numbers, each kept whole so nothing inside one is read as another.
const pieces = /"(?:[^"]|"")*"|(?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{1,3}\$?\d*)?|\[[^\]]*\]|\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?(?![\w(.])|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(.])|[A-Za-z_][\w.]*|\d[\d.]*(?:[eE][+-]?\d+)?|[\s\S]/g;

const wholeColumn = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/;
const cells = /^\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?$/;

// The functions that read a whole column of the table by its name in a
// calculated column (calculated-column-engine.js).
const columnFunctions = new Set(["RANK", "RANK.EQ", "PERCENTRANK", "PERCENTRANK.INC", "PERCENTILE", "PERCENTILE.INC", "QUARTILE", "QUARTILE.INC", "NTILE", "MEDIAN", "SUMIF", "COUNTIF", "AVERAGEIF", "SUM", "AVERAGE", "COUNT"]);
// Those that give one answer for it, rather than one for each row.
const totals = new Set([...columnFunctions].filter((name) => !/^(RANK|PERCENTRANK|NTILE)/.test(name)));
// Those that total cells or columns named by letter.
const letterTotals = new Set([...totals, "COUNTA", "MIN", "MAX", "LARGE", "SMALL", "STDEV", "STDEV.S", "STDEV.P", "VAR", "VAR.S", "VAR.P", "SUMIFS", "COUNTIFS", "AVERAGEIFS", "MAXIFS", "MINIFS", "SUMPRODUCT"]);

// walk calls visit(piece, calls, kind) for each piece of a formula, with the
// names of the calls it is inside, innermost last, and "column", "range" or
// "cell" when it is one of this sheet, and joins what it answers.
function walk(expression, visit) {
	const calls = [];
	let name = "";
	let output = "";
	const text = String(expression ?? "");
	for (const { 0: piece, index } of text.matchAll(pieces)) {
		// LOG10( is a function, not the cell LOG10.
		const cell = cells.test(piece) && text[index + piece.length] !== "(";
		output += visit(piece, calls, wholeColumn.test(piece) ? "column" : cell ? (piece.includes(":") ? "range" : "cell") : "");
		if (piece === "(") calls.push(name);
		else if (piece === ")") calls.pop();
		if (piece.trim()) name = /^[A-Za-z_][\w.]*$/.test(piece) ? piece.toUpperCase() : "";
	}
	return output;
}

// wholeColumnsAsNames writes a whole column named by letter as its name where
// a calculated column reads one: =E2/SUM(E:E) is =E2/SUM([Net sales]). It
// answers with the formula and the columns named so.
export function wholeColumnsAsNames(expression, columns) {
	const changed = [];
	const written = walk(expression, (piece, calls) => {
		const range = wholeColumn.exec(piece);
		if (!range || range[1].toUpperCase() !== range[2].toUpperCase() || !columnFunctions.has(calls.at(-1))) return piece;
		const column = columns[lettersToIndex(range[1])];
		if (!column?.label || String(column.label).includes("]")) return piece;
		changed.push({ reference: piece, label: column.label, key: column.key });
		return `[${column.label}]`;
	});
	return { expression: written, changed };
}

const rowCriterion = /\b(?:SUMIF|COUNTIF|AVERAGEIF)\s*\(\s*(?:\[[^\]]*\]|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3})\s*,\s*(?:\[[^\]]*\]|\$?[A-Za-z]{1,3}\$?\d+(?!:))/i;

// isColumnTotal says whether a formula gives one figure for whole columns or
// ranges, whatever the row it is on.
export function isColumnTotal(expression) {
	if (!/^\s*=/.test(String(expression ?? ""))) return false;
	// A criterion that is a column or a cell is each row's own value.
	if (rowCriterion.test(String(expression).replace(/"(?:[^"]|"")*"/g, '""'))) return false;
	let total = false;
	let row = false;
	walk(expression, (piece, calls, kind) => {
		if (piece.toUpperCase() === "WITHIN") row = true;
		if (kind === "column" || kind === "range") {
			if (calls.some((name) => letterTotals.has(name))) total = true;
			else row = true;
		} else if (piece.startsWith("[")) {
			if (calls.some((name) => totals.has(name))) total = true;
			else row = true;
		} else if (kind === "cell") row = true;
		return piece;
	});
	return total && !row;
}

// readsByLetter says whether a formula names a cell or a column of this sheet
// by its letter.
export function readsByLetter(expression) {
	let found = false;
	walk(expression, (piece, calls, kind) => {
		if (kind) found = true;
		return piece;
	});
	return found;
}

const quoted = (name) => `'${String(name).replaceAll("'", "''")}'!`;

// onWorksheet is the formula as another sheet writes it, with this
// worksheet's name before its cells and columns, or "" when it names a column
// the worksheet does not show.
export function onWorksheet(expression, worksheet, columns) {
	const total = isColumnTotal(expression);
	let lost = false;
	const written = walk(expression, (piece, calls, kind) => {
		if (piece.startsWith("[")) {
			const wanted = piece.slice(1, -1).trim().toLowerCase();
			const at = columns.findIndex((column) => [column.label, column.key].some((name) => String(name ?? "").toLowerCase() === wanted));
			// A name for each row's own value has no place on another sheet.
			if (at < 0 || !total) lost = true;
			return `${quoted(worksheet)}${indexToLetters(Math.max(0, at))}:${indexToLetters(Math.max(0, at))}`;
		}
		return kind ? quoted(worksheet) + piece : piece;
	});
	return lost ? "" : written;
}

// ownExamples puts this table's columns in place of the made-up ones a
// message's example names, such as SUM([Pay]), unless the formula or the table
// has them itself. A restricted column is never the example.
export function ownExamples(message, expression, columns, restricted = []) {
	const left = new Set(restricted);
	const open = columns.filter((column) => column.label && !left.has(column.key) && !String(column.label).includes("]"));
	const numbers = open.filter((column) => ["currency", "number", "percent"].includes(column.type)).sort((a, b) => (b.type === "currency") - (a.type === "currency"));
	const texts = open.filter((column) => ["text", "status"].includes(column.type));
	const own = { Pay: numbers[0], Department: texts[0], Level: texts[1], Status: texts[0], Campaign: texts[0] };
	const has = (name) => String(expression).toLowerCase().includes(`[${name.toLowerCase()}]`) || columns.some((column) => String(column.label).toLowerCase() === name.toLowerCase());
	const written = String(message).replace(/\[(Pay|Department|Level|Status|Campaign)\]/g, (text, name) => (own[name] && !has(name) ? `[${own[name].label}]` : text));
	return has("Status") || !own.Status ? written : written.replaceAll('"Active"', '"text"');
}
