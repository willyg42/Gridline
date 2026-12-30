// Scheduling a report sheet: a blank sheet's typed cells and formulas, and the
// table sheets its formulas read, as the server takes them. The server works
// the sheet out again at every run; nothing shown here is sent.
import { state } from "./state.js";
import { connectedTableForWorksheet } from "./globals.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { isBlankSheetSource, placeOf } from "./blank-sheet-model.js";
import { findWorksheet, isPivotWorksheet } from "./sheet-references.js";
import { shownKeys } from "./sheet-cells.js";
import { sharedRestrictions } from "./restricted-columns.js";
import { shownFormatAt } from "./grid-render.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { columnLetters, formatCode, sheetNamesIn } from "./report-schedule-model.js";

// isReportSheet says whether the worksheet showing is a blank sheet, which is
// scheduled as a report.
export const isReportSheet = () => Boolean(state.page) && isBlankSheetSource(state.source) && !state.pivotResult;

function typedOver(table) {
	return Object.keys(table?.formulas || {}).length || Object.values(table?.values || {}).some((value) => value !== "");
}

// hidesSmallGroups says whether a pivot of this table, on any worksheet, hides
// small groups.
const hidesSmallGroups = (worksheets, source) => worksheets.some((worksheet) => {
	const table = connectedTableForWorksheet(worksheet);
	return table?.source === source && Boolean(table.view?.pivot?.hideBelow);
});

function tableOf(name, cell) {
	const worksheet = findWorksheet(state.worksheets, name);
	const table = worksheet && !isPivotWorksheet(worksheet) ? connectedTableForWorksheet(worksheet) : null;
	// A pivot, another blank sheet or a sheet that is gone is refused by the
	// server, which names the cell.
	if (!table?.source || isBlankSheetSource(table.source)) return null;
	const refuse = (why) => { throw new Error(`Cell ${cell} reads ${worksheet.name}, ${why}`); };
	if (table.connection) refuse("which is on another connection; a schedule runs on the workbook's main connection.");
	if (typedOver(table)) refuse("which has cells typed over its data. A run reads Snowflake, so its figures would differ.");
	const columns = shownKeys(table).filter((key) => key !== uniqueRowsColumn);
	if (!columns.length) refuse("which has not been shown yet: open that worksheet once, then schedule.");
	const restricted = [...sharedRestrictions(state.worksheets, table.source)];
	const calculated = calculatedColumnSpecs(table.calculatedColumns, state.worksheets);
	return {
		sheet: worksheet.name, id: worksheet.id, source: table.source, columns,
		...(calculated.length ? { calculatedColumns: calculated } : {}),
		...(restricted.length ? { restricted } : {}),
		...(hidesSmallGroups(state.worksheets, table.source) ? { hidesSmallGroups: true } : {}),
	};
}

// reportDefinition is the export the sheet showing is scheduled as. It throws,
// naming the cell, for what only the browser could work out.
export function reportDefinition(format = "xlsx") {
	const cells = [];
	const tables = new Map();
	const keys = new Set([...Object.keys(state.values || {}), ...Object.keys(state.formulas || {})]);
	const placed = [...keys].map((key) => ({ key, place: placeOf(key) })).filter(({ place }) => place).sort((a, b) => a.place.row - b.place.row || a.place.column - b.place.column);
	for (const { key, place } of placed) {
		const formula = state.formulas?.[key];
		const value = state.values?.[key];
		if (!formula && (value === undefined || value === null || value === "")) continue;
		const cell = `${columnLetters(place.column)}${place.row}`;
		const entry = { cell };
		if (formula) {
			entry.formula = formula.expression;
			for (const name of sheetNamesIn(formula.expression)) {
				const table = tableOf(name, cell);
				if (!table) continue;
				if (formula.shownThen?.[table.id]) throw new Error(`Cell ${cell} keeps the filters ${table.sheet} had when it was typed, which a run cannot follow. Clear the filters and type the formula again.`);
				tables.set(table.sheet.toLowerCase(), table);
			}
		} else if (typeof value === "number" && Number.isFinite(value)) entry.number = value;
		else entry.text = String(value);
		const code = formatCode(shownFormatAt(place.row - 1, place.column));
		if (code) entry.code = code;
		cells.push(entry);
	}
	if (!cells.length) throw new Error("This sheet is empty: type the report, then schedule it.");
	if (!tables.size) throw new Error("No formula here reads a table worksheet, such as =SUM(Orders!E:E), so there is nothing to work out again at each run.");
	return {
		format,
		report: {
			sheet: state.worksheetName,
			cells,
			tables: [...tables.values()].map(({ id, ...table }) => (void id, table)),
		},
	};
}
