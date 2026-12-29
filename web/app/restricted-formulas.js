// The cell formulas, on any sheet, that read a column about to be restricted:
// they become #REF! until the restriction is lifted and the column shown. Those
// that read a calculated column built from it go on showing its figures.
import { state } from "./state.js";
import { connectedTableForWorksheet } from "./globals.js";
import { columnKeysFor, indexToLetters, sheetColumnKeysFor } from "./formula-columns.js";
import { sheetColumnKeys } from "./sheet-cells.js";
import { findWorksheet, isPivotWorksheet } from "./sheet-references.js";
import { liveTable } from "./sheet-totals.js";

// addressOf is where the cell kept under `key` is ("C4"), or "" when its row
// is not among those read this session.
function addressOf(table, keys, key) {
	const at = key.lastIndexOf("\u001f");
	const [row, column] = [key.slice(0, at), key.slice(at + 1)];
	if (row.startsWith("sheet:")) return `${column}${row.slice(6)}`;
	const letters = keys?.includes(column) ? indexToLetters(keys.indexOf(column)) : "";
	const place = row.match(/^(?:view:[^\u001e]*\u001e)?(offset|position):(\d+)$/);
	if (letters && place) return `${letters}${Number(place[2]) + (place[1] === "offset" ? 1 : 0)}`;
	const size = table.runtime?.pageSize || table.view?.pageSize || 100;
	for (const { pageIndex, page } of table.runtime?.pageSegments || []) {
		const found = (page?.rowIds || []).indexOf(row);
		if (letters && found >= 0) return `${letters}${(pageIndex - 1) * size + found + 1}`;
	}
	return "";
}

// formulasReading lists them by sheet: [{ sheet, cells, other }], where
// `other` counts those whose address is not known. A formula that already
// lacks the column, hidden there before, is not one of them.
export function formulasReading(source, key) {
	const found = [];
	for (const worksheet of state.worksheets || []) {
		if (!connectedTableForWorksheet(worksheet) || isPivotWorksheet(worksheet)) continue;
		const table = liveTable(worksheet);
		const own = sheetColumnKeys(worksheet.name);
		const ownReads = table.source === source && own?.includes(key);
		const cells = [];
		let other = 0;
		for (const [cell, stored] of Object.entries(table.runtime?.formulas || table.formulas || {})) {
			const formula = typeof stored === "string" ? { expression: stored } : stored;
			if (!formula?.expression) continue;
			const here = ownReads && Object.values(formula.columns || columnKeysFor(formula.expression, own)).includes(key);
			const elsewhere = () => Object.entries(sheetColumnKeysFor(formula.expression, sheetColumnKeys, formula.sheetColumns || {})).some(([sheet, letters]) => Object.values(letters).includes(key)
				&& connectedTableForWorksheet(findWorksheet(state.worksheets, sheet))?.source === source && sheetColumnKeys(sheet)?.includes(key));
			if (!here && !elsewhere()) continue;
			const address = addressOf(table, own, cell);
			if (address) cells.push(address);
			else other += 1;
		}
		if (cells.length || other) found.push({ sheet: worksheet.name, cells: cells.sort((left, right) => left.localeCompare(right, "en-US", { numeric: true })), other });
	}
	return found;
}

// formulasReadingText says it a line for each sheet, naming up to five cells.
// `built` names the calculated column they read, when it is one built from the
// column rather than the column itself.
export function formulasReadingText(found, built = "") {
	return found.map(({ sheet, cells, other }) => {
		const shown = cells.slice(0, 5);
		const more = cells.length - shown.length + other;
		const count = cells.length + other;
		const names = shown.length ? `${shown.join(", ")}${more ? ` and ${more.toLocaleString("en-US")} more` : ""}` : "";
		const who = `${count.toLocaleString("en-US")} ${count === 1 ? "formula" : "formulas"} on ${sheet}${names ? ` (${names})` : ""}`;
		if (built) return `${who} ${count === 1 ? "reads" : "read"} ${built}, built from it, and ${count === 1 ? "keeps" : "keep"} showing what ${count === 1 ? "it does" : "they do"} now.`;
		return `${who} ${count === 1 ? "reads it and becomes" : "read it and become"} #REF! until the restriction is lifted and the column shown again.`;
	});
}
