// A hidden column still counts, as in a spreadsheet: a formula or name that
// reads it keeps working. Letters stand for the columns on screen, so such a
// column takes a letter after the last one shown, and is read with the rows.
// Restricted columns are never among them.
import { state } from "./state.js";
import { connectedTableForWorksheet } from "./globals.js";
import { sheetKey } from "./formula-columns.js";
import { sharedRestrictions } from "./restricted-columns.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";

// withHiddenReads is the columns a worksheet shows followed by the hidden ones
// read, in the order their letters follow. The count of unique rows comes
// last: a read of every row has no such column, and no letter may shift for it.
export function withHiddenReads(table, shown) {
	const hidden = shown.length ? hiddenReadKeys(table, shown) : [];
	if (!hidden.length) return shown;
	return [...shown.filter((key) => key !== uniqueRowsColumn), ...hidden, ...shown.filter((key) => key === uniqueRowsColumn)];
}

// tableParts is a worksheet's formulas and names as they are now: the one on
// screen keeps them in the state until it is left.
function tableParts(worksheet, table) {
	if (worksheet.id === state.activeWorksheetId) return state;
	return { formulas: table.runtime?.formulas || table.formulas, names: table.runtime?.names || table.names };
}

// hiddenReadKeys are the hidden columns of `table` that some formula or name
// reads, in the layout's order; `shown` are the columns it shows.
export function hiddenReadKeys(table, shown = []) {
	const layout = table?.columnLayout;
	if (!layout?.hidden?.length) return [];
	const hidden = new Set(layout.hidden);
	const onScreen = new Set(shown);
	const restricted = sharedRestrictions(state.worksheets, table.source);
	for (const key of layout.restricted || []) restricted.add(key);
	const candidates = (layout.order || []).filter((key) => hidden.has(key) && !onScreen.has(key) && !restricted.has(key));
	if (!candidates.length) return [];
	const read = new Set();
	const names = new Set();
	const worksheets = state.worksheets || [];
	const tables = worksheets.map((worksheet) => [worksheet, connectedTableForWorksheet(worksheet)]).filter(([, found]) => found);
	for (const [worksheet, found] of tables) {
		if (found.id !== table.id) continue;
		names.add(sheetKey(worksheet.name));
		const parts = tableParts(worksheet, found);
		for (const formula of Object.values(parts.formulas || {})) for (const key of Object.values(formula?.columns || {})) read.add(key);
		for (const entry of parts.names || []) for (const key of Object.values(entry.columns || {})) read.add(key);
	}
	for (const [worksheet, found] of tables) {
		for (const formula of Object.values(tableParts(worksheet, found).formulas || {})) {
			for (const [sheet, letters] of Object.entries(formula?.sheetColumns || {})) if (names.has(sheet)) for (const key of Object.values(letters)) read.add(key);
		}
	}
	return candidates.filter((key) => read.has(key));
}

// activeHiddenReads is the same for the sheet on screen, whose unique rows are
// grouped by the columns shown, so no other is read with them.
export function activeHiddenReads() {
	if (state.unique || state.pivotResult || !state.columnLayout?.hidden?.length) return [];
	const worksheet = (state.worksheets || []).find((each) => each.id === state.activeWorksheetId);
	const table = worksheet ? connectedTableForWorksheet(worksheet) : null;
	if (!table) return [];
	// The page may still show a column just hidden, so the layout alone says.
	return hiddenReadKeys({ ...table, source: state.source, columnLayout: state.columnLayout });
}
