// Scheduling a report sheet: a blank sheet's typed cells and formulas, and the
// table and pivot sheets its formulas read, as the server takes them. The server works
// the sheet out again at every run; nothing shown here is sent.
import { state } from "./state.js";
import { aggregateKey, connectedTableForWorksheet, tokenizeFormula } from "./globals.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { isBlankSheetSource, placeOf } from "./blank-sheet-model.js";
import { findWorksheet, isPivotWorksheet } from "./sheet-references.js";
import { sheetColumnKeys, shownKeys } from "./sheet-cells.js";
import { hideLimit, hidesSmallGroups, registerHidingPivots, liveTable, sheetQuery } from "./sheet-totals.js";
import { distinctAggregates, pivotRequest } from "./pivot-panel.js";
import { pivotDataOf } from "./pivot-values.js";
import { showAsLabel } from "./pivot-draft.js";
import { scopeOf } from "./pivot-scope.js";
import { leavesOutPartials } from "./latest-periods.js";
import { isListFormula, isSummaryFormula, maximumListColumns } from "./list-formula.js";
import { relabelSheetColumns } from "./formula-columns.js";
import { sharedRestrictions } from "./restricted-columns.js";
import { shownFormatAt } from "./grid-render.js";
import { pastedCutRead } from "./cut-pasted.js";
import { orderOf } from "./sort-order.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { columnLetters, formatCode, sheetNamesIn } from "./report-schedule-model.js";

// isReportSheet says whether the worksheet showing is a blank sheet, which is
// scheduled as a report.
export const isReportSheet = () => Boolean(state.page) && isBlankSheetSource(state.source) && !state.pivotResult;

function typedOver(table) {
	return Object.keys(table?.formulas || {}).length || Object.values(table?.values || {}).some((value) => value !== "");
}

export { hidesSmallGroups };

// The most columns with a custom order the server takes for one table.
const maximumOrderedColumns = 52;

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
	// The order its sheet shows is the order of a list its formula does not sort.
	const live = liveTable(worksheet);
	const { sort, direction, thenBy } = sheetQuery(live, state.worksheets, true);
	// A list may sort by any column, so every custom order goes, but none of a
	// restricted column.
	const ordered = Object.keys(live.columnLayout?.sortOrders || {}).filter((key) => !key.includes("@") && !restricted.includes(key));
	const sortOrders = ordered.map((column) => ({ column, values: orderOf(live.columnLayout, column) })).filter((order) => order.values?.length).slice(0, maximumOrderedColumns);
	return {
		sheet: worksheet.name, id: worksheet.id, source: table.source, columns,
		...(calculated.length ? { calculatedColumns: calculated } : {}),
		...(restricted.length ? { restricted } : {}),
		...(hidesSmallGroups(state.worksheets, table.source) ? { hidesSmallGroups: true, hideBelow: hideLimit(state.worksheets, table.source), hidingPivots: hidingPivots(table.source) } : {}),
		...(sort && sort !== uniqueRowsColumn ? { sort, direction, ...(thenBy.length ? { thenBy } : {}) } : {}),
		...(sortOrders.length ? { sortOrders } : {}),
	};
}

// pivotOf is a pivot sheet a formula reads, as a run reads it again: its
// structured definition and the names its fields and values go by. `places`
// are its value cells as drawn, which is why it must have been shown.
function pivotOf(worksheet, cell) {
	const table = connectedTableForWorksheet(worksheet);
	const refuse = (why) => { throw new Error(`Cell ${cell} reads ${worksheet.name}, ${why}`); };
	if (table.connection) refuse("which is on another connection; a schedule runs on the workbook's main connection.");
	const drawn = pivotDataOf(worksheet.id)?.report;
	const pivot = table.view?.pivot;
	if (!drawn || !pivot) refuse("which has not been shown yet: open that sheet once, then schedule.");
	const request = pivotRequest(scopeOf(table.view), { source: table.source, calculatedColumns: table.calculatedColumns, worksheets: state.worksheets, pivot });
	const asked = distinctAggregates(pivot.measures.filter((measure) => !measure.from)).map(aggregateKey);
	const values = drawn.values.map(({ measure, names }) => {
		const shownAs = measure.from ? "a value of a compared table" : showAsLabel(measure);
		return { names, measure: Math.max(0, asked.indexOf(aggregateKey(measure))), ...(shownAs ? { shownAs } : {}) };
	});
	const restricted = [...sharedRestrictions(state.worksheets, table.source)];
	const below = hideLimit(state.worksheets, table.source);
	const partials = leavesOutPartials(pivot);
	return {
		places: drawn.places,
		entry: {
			sheet: worksheet.name, spec: request, fields: drawn.fields, values, cells: {},
			...(partials ? { wholePeriods: true, ...(pivot.latestPeriods ? { latestPeriods: pivot.latestPeriods } : {}) } : {}),
			...(restricted.length ? { restricted } : {}),
			...(below ? { hideBelow: below } : {}),
		},
	};
}

// hidingPivots are the pivots of a table that hide its small groups, as the
// sheets have them: the server gives a formula a figure one of them shows.
export function hidingPivots(source, connection = "") {
	const found = [];
	for (const worksheet of state.worksheets || []) {
		const table = connectedTableForWorksheet(worksheet);
		const pivot = table?.view?.pivot;
		if (table?.source !== source || (table.connection || "") !== connection || !pivot?.hideBelow || !pivot.measures) continue;
		const spec = pivotRequest(scopeOf(table.view), { source, calculatedColumns: table.calculatedColumns, worksheets: state.worksheets, pivot, columnLayout: table.columnLayout });
		const asked = distinctAggregates(pivot.measures.filter((measure) => !measure.from)).map(aggregateKey);
		// A pivot that leaves partial periods out is not over the rows it says.
		const partial = leavesOutPartials(pivot);
		const plain = partial ? [] : [...new Set(pivot.measures.filter((measure) => !measure.from && !showAsLabel(measure)).map((measure) => asked.indexOf(aggregateKey(measure))))].filter((at) => at >= 0);
		found.push({ spec, plain, ...(partial ? { partial } : {}) });
	}
	return found.slice(0, 8);
}

registerHidingPivots(hidingPivots);

// pivotCells are the single cells of other sheets a formula points at, but for
// the pivot GETPIVOTDATA names, which it finds by its items.
function pivotCells(expression) {
	let tokens;
	try {
		tokens = tokenizeFormula(expression.replace(/^\s*=/, ""));
	} catch {
		return [];
	}
	return tokens.filter((token, index) => token.type === "sheetcell" && !(tokens[index - 4]?.value?.toUpperCase?.() === "GETPIVOTDATA" && tokens[index - 1]?.value === ","));
}

function addPivotCells(pivot, name, expression, cell) {
	for (const token of pivotCells(expression)) {
		if (token.sheet.toLowerCase() !== name.toLowerCase()) continue;
		const at = placeOfCell(token.value);
		const place = at && pivot.places[at.row - 1]?.[at.column];
		if (!place) throw new Error(`Cell ${cell} reads ${token.sheet}!${token.value}, which holds no value of that pivot. A scheduled sheet reads a pivot's values only, so type the label.`);
		if (place.path.some(({ value }) => value !== null && typeof value === "object")) throw new Error(`Cell ${cell} reads an Other line of ${token.sheet}, which a scheduled sheet cannot work out.`);
		pivot.entry.cells[`${columnLetters(at.column)}${at.row}`] = place;
	}
}

function placeOfCell(reference) {
	const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(reference);
	if (!match) return null;
	const column = [...match[1].toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
	return { row: Number(match[2]), column };
}

// tablesHidingSmallGroups are the sources a pivot of the workbook hides small
// groups of.
export function tablesHidingSmallGroups() {
	const sources = (state.worksheets || []).map((worksheet) => connectedTableForWorksheet(worksheet)).filter((table) => table?.source && !table.connection).map((table) => table.source);
	return [...new Set(sources)].filter((source) => hidesSmallGroups(state.worksheets, source));
}

// tableNow is a report's table as the workbook has it now, or null.
export function tableNow({ sheet, source }) {
	const worksheet = findWorksheet(state.worksheets, sheet);
	const table = worksheet ? connectedTableForWorksheet(worksheet) : null;
	if (table?.source !== source) return null;
	return { hidesSmallGroups: hidesSmallGroups(state.worksheets, source), calculatedColumns: calculatedColumnSpecs(table.calculatedColumns, state.worksheets) };
}

// reportDefinition is the export the sheet showing is scheduled as. It throws,
// naming the cell, for what only the browser could work out.
export function reportDefinition(format = "xlsx") {
	const cells = [];
	const tables = new Map();
	const pivots = new Map();
	const keys = new Set([...Object.keys(state.values || {}), ...Object.keys(state.formulas || {})]);
	const placed = [...keys].map((key) => ({ key, place: placeOf(key) })).filter(({ place }) => place).sort((a, b) => a.place.row - b.place.row || a.place.column - b.place.column);
	for (const { key, place } of placed) {
		// Its letters as the screen reads them now: a column hidden or restricted
		// since it was typed moves the ones after it.
		const stored = state.formulas?.[key];
		const formula = stored ? relabelSheetColumns(stored, sheetColumnKeys) : null;
		const value = state.values?.[key];
		if (!formula && (value === undefined || value === null || value === "")) continue;
		const cell = `${columnLetters(place.column)}${place.row}`;
		const entry = { cell };
		if (formula) {
			if (formula.missing || formula.sheetMissing) throw new Error(`Cell ${cell} points at a column that is not shown there now (#REF!). Show it again, once any restriction on it is lifted, or change the formula.`);
			if (isSummaryFormula(formula.expression)) throw new Error(`Cell ${cell} is a grouped summary (GROUPBY or PIVOTBY), which a scheduled sheet cannot work out. Schedule a pivot of the table instead, or total with SUMIFS over a list.`);
			entry.formula = formula.expression;
			for (const name of sheetNamesIn(formula.expression)) {
				const worksheet = findWorksheet(state.worksheets, name);
				if (worksheet && isPivotWorksheet(worksheet)) {
					const key = worksheet.name.toLowerCase();
					if (!pivots.has(key)) pivots.set(key, pivotOf(worksheet, cell));
					addPivotCells(pivots.get(key), name, formula.expression, cell);
					continue;
				}
				const table = tableOf(name, cell);
				if (!table) continue;
				if (formula.shownThen?.[table.id]) throw new Error(`Cell ${cell} keeps the filters ${table.sheet} had when it was typed, which a run cannot follow. Clear the filters and type the formula again.`);
				tables.set(table.sheet.toLowerCase(), table);
			}
		} else if (typeof value === "number" && Number.isFinite(value)) entry.number = value;
		else entry.text = String(value);
		const code = formatCode(shownFormatAt(place.row - 1, place.column));
		if (code) entry.code = code;
		if (formula && isListFormula(formula.expression)) {
			if (formula.listSpan) entry.span = formula.listSpan;
			// The format each column of the list shows its numbers in.
			const codes = Array.from({ length: maximumListColumns }, (_, at) => formatCode(shownFormatAt(place.row, place.column + at)));
			while (codes.length && !codes.at(-1)) codes.pop();
			if (codes.length) entry.spillCodes = codes;
		}
		const cut = formula ? pastedCutRead(key) : 0;
		if (cut) entry.cutRows = cut;
		cells.push(entry);
	}
	if (!cells.length) throw new Error("This sheet is empty: type the report, then schedule it.");
	if (!tables.size && !pivots.size) throw new Error("No formula here reads a table worksheet or a pivot, such as =SUM(Orders!E:E), so there is nothing to work out again at each run.");
	return {
		format,
		report: {
			sheet: state.worksheetName,
			cells,
			tables: [...tables.values()].map(({ id, ...table }) => (void id, table)),
			...(pivots.size ? { pivots: [...pivots.values()].map(({ entry }) => entry) } : {}),
		},
	};
}
