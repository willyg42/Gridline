// Export edits: the values and formulas typed into the grid, as a CSV file of
// their own. They live in the browser, not in Snowflake, so a server export of
// the table's rows cannot contain them; this lists them (worksheet, row, column,
// what was typed) so nothing typed is lost when the data is exported.
import { buildCsv } from "./csv.js";

export const editsHeaders = ["Worksheet", "Row", "Column", "Kind", "Typed value or formula"];

// splitEditKey takes an overlay key apart: the row identity and the column key.
export function splitEditKey(key) {
	const at = String(key).lastIndexOf("\u001f");
	return at < 0 ? { identity: String(key), column: "" } : { identity: key.slice(0, at), column: key.slice(at + 1) };
}

// rowLabel is what to call the row in the file: its number in the view when it
// was identified by position, else the row's own identifier.
export function rowLabel(identity) {
	const text = String(identity);
	const position = /(?:^|\u001e)(?:position|offset):(\d+)$/.exec(text);
	if (position) return String(Number(position[1]));
	return text.replace(/^view:[^\u001e]*\u001e/, "");
}

const spreadsheetTrigger = /^[=+\-@\t\r]/;

// safeText keeps a spreadsheet from running typed text as a formula: a leading
// apostrophe is the usual marker that the cell holds text.
export function safeText(text) {
	const value = String(text ?? "");
	return spreadsheetTrigger.test(value) ? `'${value}` : value;
}

// describeEdits lists every typed value and formula, in row then column order.
export function describeEdits({ formulas = {}, values = {} }, worksheetName, columnLabels = {}) {
	const rows = [];
	for (const [key, record] of Object.entries(formulas)) {
		const { identity, column } = splitEditKey(key);
		const expression = typeof record === "string" ? record : record?.expression;
		if (!expression) continue;
		rows.push({ worksheet: worksheetName, row: rowLabel(identity), column: columnLabels[column] || column, kind: "formula", typed: expression });
	}
	for (const [key, value] of Object.entries(values)) {
		if (Object.prototype.hasOwnProperty.call(formulas, key)) continue;
		const { identity, column } = splitEditKey(key);
		rows.push({ worksheet: worksheetName, row: rowLabel(identity), column: columnLabels[column] || column, kind: "value", typed: value === null || value === undefined ? "" : String(value) });
	}
	return rows.sort((a, b) => (Number(a.row) - Number(b.row)) || String(a.row).localeCompare(String(b.row)) || a.column.localeCompare(b.column));
}

// editsCsv is the file's text.
export function editsCsv(rows) {
	return buildCsv(editsHeaders, rows.map((edit) => [safeText(edit.worksheet), edit.row, safeText(edit.column), edit.kind, safeText(edit.typed)]));
}

export function editsFileName(worksheetName) {
	const safe = String(worksheetName || "").replace(/[^a-z0-9_-]+/gi, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "") || "worksheet";
	return `${safe}-edits.csv`;
}

// editsNote is added to an export's message when typed cells exist: they are not
// in a file the server writes, unless an Excel file lists them on its Edits sheet.

// The server accepts at most this many typed cells with an export.
export const maxSheetEdits = 5000;
// notesNote says that a file leaves out the sheet's cell notes, which are
// kept in the workbook, not in Snowflake: "" when there are none.
export function notesNote(count) {
	if (!(count > 0)) return "";
	return ` ${count === 1 ? "The cell note on this sheet is" : `The ${count} cell notes on this sheet are`} not in the file: notes stay in the workbook (Show all notes lists them).`;
}

export function editsNote(count, onSheet = false) {
	if (!(count > 0)) return "";
	if (onSheet) return ` ${count === 1 ? "1 typed cell is" : `${count} typed cells are`} on the Edits sheet.`;
	return ` ${count === 1 ? "1 typed cell is" : `${count} typed cells are`} not in this file; File › Export edits lists ${count === 1 ? "it" : "them"}.`;
}
