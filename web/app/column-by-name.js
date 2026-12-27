// A cell formula that names a column in brackets, as a calculated column does:
// =SUM('Orders'![Net sales]) or =SUM([Net sales]). Cells name columns by
// letter, so what to write instead is said before the formula is applied.
import { state } from "./state.js";
import { indexToLetters } from "./formula-columns.js";
import { sheetColumnKeys, sheetColumnsShown } from "./sheet-cells.js";
import { findWorksheet } from "./sheet-references.js";

// Text in quotes, and a sheet's name before a cell, may hold brackets of their own.
const namedColumn = /"(?:[^"]|"")*"|'(?:[^']|'')+'(?!!\s*\[)|(?:('(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?\s*\[([^\]]*)\]/g;
const plain = (name) => String(name || "").trim().toLowerCase().replace(/[\s_]+/g, " ");

// columnByNameProblem is { message, position } for the first column named in
// brackets in a cell formula, or null when there is none.
export function columnByNameProblem(expression) {
	const text = String(expression || "");
	if (!text.startsWith("=")) return null;
	const match = [...text.matchAll(namedColumn)].find((found) => found[2] !== undefined);
	if (!match) return null;
	return { position: match.index, message: match[1] ? onSheet(match[1], match[2]) : onThisSheet(match[2]) };
}

function onSheet(written, name) {
	const sheet = written.startsWith("'") ? written.slice(1, -1).replaceAll("''", "'") : written;
	const worksheet = findWorksheet(state.worksheets, sheet);
	if (!worksheet) return `There is no worksheet named ${sheet}.`;
	const letter = letterOf(name, sheetColumnsShown(sheet) || (sheetColumnKeys(sheet) || []).map((key) => ({ key })));
	if (letter) return `A cell formula names columns by letter: for ${name.trim()} write ${written}!${letter}:${letter}, or ${written}!${letter}2 for one cell.`;
	if (!sheetColumnsShown(sheet)) return `A cell formula names columns by letter, such as ${written}!B:B. Open ${worksheet.name} to see which letter ${name.trim()} has.`;
	return `A cell formula names columns by letter, such as ${written}!B:B, and ${worksheet.name} shows no column named ${name.trim()}.`;
}

function onThisSheet(name) {
	const letter = letterOf(name, state.page?.columns || []);
	if (letter) return `A cell formula names columns by letter: for ${name.trim()} write ${letter}:${letter}, or ${letter}2 for one cell. [${name.trim()}] works in a calculated column.`;
	return `A cell formula names columns by letter, such as B:B. [${name.trim()}] works in a calculated column.`;
}

function letterOf(name, columns) {
	const wanted = plain(name);
	const index = columns.findIndex((column) => plain(column.label) === wanted || plain(column.key) === wanted);
	return index < 0 ? "" : indexToLetters(index);
}
