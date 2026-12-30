// References to cells on another worksheet: Quotas!B2, 'Q4 targets'!A1:B20.
// They reach blank sheets, whose cells are all typed and kept in the
// workbook, so any of them can be read without a query, and, where the caller
// passes `pivotValues`, pivot sheets as last drawn this session (laid out from
// A1, headings first). A pivot not drawn since the workbook opened is #N/A. A
// sheet that shows a table is read through `tables` (sheet-cells.js), where the
// caller passes it, and is #REF! otherwise. Pure functions over plain workbook data.
import { connectedTableForWorksheet, evaluateFormulaExpression, parseCellReference } from "./globals.js";
import { columnLetter, isBlankSheetSource, maximumBlankSheetColumns, placeOf } from "./blank-sheet-model.js";
import { getPivotData, pivotGridValue } from "./pivot-values.js";
import { sheetError, withReasons } from "./sheet-errors.js";
import { whileWorkingOut } from "./formula-stop.js";
import { findName } from "./defined-names.js";
import { isListFormula } from "./list-formula.js";
import { listHooks } from "./list-hooks.js";
import { cutListError, cutListIn, extentOf, pendingAt, placeKey, spillValues } from "./list-spill.js";
import { asShown, asWritten, inSubtotal, isSubtotal } from "./subtotal.js";
import { hiddenMet, hiddenRefusal, noteHidden } from "./sheet-totals.js";

// pivotRange is the values of a block of a drawn pivot, row by row; whole
// columns (B:B) cover the pivot's rows.
function pivotRange(grid, start, end) {
	if (!/\d/.test(start) && !/\d/.test(end)) [start, end] = [`${start}1`, `${end}${Math.max(1, grid.length)}`];
	const from = parseCellReference(start);
	const to = parseCellReference(end);
	if (from.column < 0 || to.column < 0 || from.globalRow < 1 || to.globalRow < 1) throw new Error("#REF!");
	const values = [];
	for (let row = Math.min(from.globalRow, to.globalRow); row <= Math.max(from.globalRow, to.globalRow); row += 1) {
		for (let column = Math.min(from.column, to.column); column <= Math.max(from.column, to.column); column += 1) values.push(pivotGridValue(grid, row, column));
	}
	return values;
}

const cellKey = (row, letter) => `sheet:${row}\u001f${letter}`;


// findWorksheet is the worksheet with this name, matched as a spreadsheet
// matches sheet names: ignoring case.
export function findWorksheet(worksheets, name) {
	const wanted = String(name || "").toLowerCase();
	return (worksheets || []).find((worksheet) => String(worksheet.name || "").toLowerCase() === wanted) || null;
}

// blankSheetTable is the blank sheet a worksheet shows, or null.
export function blankSheetTable(worksheet) {
	const table = worksheet ? connectedTableForWorksheet(worksheet) : null;
	return table && isBlankSheetSource(table.source) ? table : null;
}

const columnNumber = (letters) => [...String(letters).replaceAll("$", "").toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// lastUsedRow is the last row of a blank sheet with a value or a formula in
// columns `first`..`last` (0-based), or 1 when they are empty.
export function lastUsedRow(table, first, last) {
	let row = 1;
	for (const key of [...Object.keys(table?.values || {}), ...Object.keys(table?.formulas || {})]) {
		const place = placeOf(key);
		if (!place || place.row <= row || place.column < Math.min(first, last) || place.column > Math.max(first, last)) continue;
		if (table.values?.[key] === "" && !table.formulas?.[key]) continue;
		row = place.row;
	}
	return row;
}

// boundedColumns turns whole columns of a blank sheet (A:B) into the cells in
// use (A1:B12), as a spreadsheet reads a whole column.
// `lastRow`, when given, ends the range there instead, so whole columns read
// together (XLOOKUP's keys and results) stay the same size.
export function boundedColumns(table, start, end, lastRow = null) {
	const from = start.replaceAll("$", "").toUpperCase();
	const to = end.replaceAll("$", "").toUpperCase();
	return [`${from}1`, `${to}${lastRow ?? lastUsedRow(table, columnNumber(from), columnNumber(to))}`];
}

// lastUsedRowOf is the last row in use across the columns from start to end.
export const lastUsedRowOf = (table, start, end) => lastUsedRow(table, columnNumber(start), columnNumber(end));

// isPivotWorksheet says whether a worksheet shows a pivot (or is made for one).
export function isPivotWorksheet(worksheet) {
	const table = worksheet ? connectedTableForWorksheet(worksheet) : null;
	const pivot = table?.view?.pivot;
	return Boolean(table && (table.pivotSheet || (pivot?.measures?.length && (pivot.rows?.length || pivot.columns?.length))));
}

// The value a pivot sheet's cell reads as: the pivot as drawn, or #N/A until it is.
function pivotCellValue(grid, row, column) {
	return grid ? pivotGridValue(grid, row, column) : "#N/A";
}

// rangeNumberFormat is "currency" or "percent" when every number in a blank
// sheet's range is shown that way (by its own format or its column's), so a
// calculated column that returns those cells, such as an XLOOKUP of a pasted
// target list, takes their format; otherwise "". Text, such as a heading, is
// not counted.
export function rangeNumberFormat(worksheets, sheetName, start, end) {
	const table = blankSheetTable(findWorksheet(worksheets, sheetName));
	if (!table) return "";
	if (!/\d/.test(start) && !/\d/.test(end)) [start, end] = boundedColumns(table, start, end);
	const from = parseCellReference(start);
	const to = parseCellReference(end);
	if (from.column < 0 || to.column < 0 || from.globalRow < 1 || to.globalRow < 1) return "";
	const formats = table.formats || {};
	const shown = new Set();
	for (let row = Math.min(from.globalRow, to.globalRow); row <= Math.max(from.globalRow, to.globalRow); row += 1) {
		for (let column = Math.min(from.column, to.column); column <= Math.min(maximumBlankSheetColumns - 1, Math.max(from.column, to.column)); column += 1) {
			const letter = columnLetter(column);
			const key = cellKey(row, letter);
			if (typeof table.values?.[key] !== "number" && !table.formulas?.[key]) continue;
			shown.add(formats[key]?.numberFormat || formats[`\u001ecolumn\u001f${letter}`]?.numberFormat || "general");
			if (shown.size > 1) return "";
		}
	}
	const [only] = shown;
	return ["currency", "percent"].includes(only) ? only : "";
}

// sheetReader answers references into the blank sheets among `worksheets`, and
// into their pivot sheets when `pivotValues(worksheet)` gives a drawn pivot's
// grid, and those that show a table through `tables`. `stack` carries the cells
// being worked out, so a loop between sheets is #CYCLE!. `own` is the id of the
// worksheet whose formula is reading: a table read from any other is read as if
// unfiltered (see sheet-cells.js).
export function sheetReader(worksheets, { pivotValues = null, pivotData = null, tables = null, own = "", shownThen = null } = {}) {
	const showsTable = (worksheet) => Boolean(worksheet && tables?.shows(worksheet));
	const pivotGrid = (worksheet) => (pivotValues && isPivotWorksheet(worksheet) ? { grid: pivotValues(worksheet) } : null);
	const reader = {
		own,
		shownThen,
		// as is the same reader for a formula typed on another worksheet, with
		// what that formula keeps of other sheets' filters (shown-then.js).
		as: (other, then = null) => (other === own && then === shownThen ? reader : sheetReader(worksheets, { pivotValues, pivotData, tables, own: other, shownThen: then })),
		reference(sheetName, reference, stack = new Set()) {
			const worksheet = findWorksheet(worksheets, sheetName);
			const table = blankSheetTable(worksheet);
			if (!table) {
				const pivot = pivotGrid(worksheet);
				if (!pivot) return showsTable(worksheet) ? tables.reference(worksheet, reference, stack, reader) : "#REF!";
				const { column, globalRow } = parseCellReference(reference);
				return column < 0 || globalRow < 1 ? "#REF!" : pivotCellValue(pivot.grid, globalRow, column);
			}
			const { column, globalRow } = parseCellReference(reference);
			if (column < 0 || column >= maximumBlankSheetColumns || globalRow < 1) return "#REF!";
			return reader.cell(sheetName, table, globalRow, columnLetter(column), stack);
		},
		range(sheetName, start, end, stack = new Set()) {
			const worksheet = findWorksheet(worksheets, sheetName);
			const table = blankSheetTable(worksheet);
			if (!table) {
				const pivot = pivotGrid(worksheet);
				if (!pivot && showsTable(worksheet)) return tables.range(worksheet, start, end, stack, reader);
				if (!pivot) throw new Error("#REF!");
				if (!pivot.grid) throw new Error("#N/A");
				return pivotRange(pivot.grid, start, end);
			}
			// A figure from a cut list read to its foot would pass for the whole.
			const whole = !/\d/.test(start) && !/\d/.test(end);
			{
				const spills = reader.lists(sheetName, table, stack);
				const [first, second] = whole ? [start, end].map((letters) => ({ column: columnNumber(letters), globalRow: null })) : [start, end].map(parseCellReference);
				const cut = cutListIn(spills, { left: Math.min(first.column, second.column), right: Math.max(first.column, second.column), top: whole ? 1 : Math.min(first.globalRow, second.globalRow), bottom: whole ? Infinity : Math.max(first.globalRow, second.globalRow) });
				if (cut) throw cutListError(cut);
			}
			// Whole columns (A:B) read from row 1 down to the last row used in them.
			if (!/\d/.test(start) && !/\d/.test(end)) {
				const [left, right] = [start, end].map(columnNumber).sort((first, second) => first - second);
				const spills = reader.lists(sheetName, table, stack);
				const listed = spills ? extentOf(spills, left, right).row : 0;
				[start, end] = boundedColumns(table, start, end, listed ? Math.max(listed, lastUsedRow(table, left, right)) : null);
			}
			const from = parseCellReference(start);
			const to = parseCellReference(end);
			const values = [];
			for (let row = Math.min(from.globalRow, to.globalRow); row <= Math.max(from.globalRow, to.globalRow); row += 1) {
				for (let column = Math.min(from.column, to.column); column <= Math.max(from.column, to.column); column += 1) {
					if (column >= maximumBlankSheetColumns) throw new Error("#REF!");
					const value = reader.cell(sheetName, table, row, columnLetter(column), stack);
					// A loop is the whole range's error, not a cell to leave out.
					if (value === "#CYCLE!" && tables) throw new Error(value);
					values.push(value);
				}
			}
			return values;
		},
		// columns are whole columns in an aggregate: a table's stand for
		// themselves, to be totalled in Snowflake.
		columns(sheetName, start, end, stack = new Set()) {
			const worksheet = findWorksheet(worksheets, sheetName);
			if (!showsTable(worksheet)) return reader.range(sheetName, start, end, stack);
			// Few enough rows, all to hand, are read as the cells they are, with
			// what is typed over them, as a range with row numbers is.
			const cells = tables.columns?.(worksheet, start, end, stack, reader);
			if (cells) return cells;
			return { wholeColumns: { start: start.replaceAll("$", "").toUpperCase(), end: end.replaceAll("$", "").toUpperCase() }, sheet: worksheet.id };
		},
		// lookupColumns are whole columns a value is looked up in: their cells, or
		// themselves when the table has too many rows to read them all.
		lookupColumns(sheetName, start, end, stack = new Set()) {
			const worksheet = findWorksheet(worksheets, sheetName);
			if (!showsTable(worksheet)) return reader.range(sheetName, start, end, stack);
			return tables.lookupColumns(worksheet, start, end, stack, reader)
				|| { wholeColumns: { start: start.replaceAll("$", "").toUpperCase(), end: end.replaceAll("$", "").toUpperCase() }, sheet: worksheet.id };
		},
		// rows is a range in an aggregate, which a table may total in Snowflake.
		// `want` is what else is asked of its numbers (see wholeColumnTotals).
		rows(sheetName, start, end, stack = new Set(), want = null) {
			const worksheet = findWorksheet(worksheets, sheetName);
			return showsTable(worksheet) ? tables.rows(worksheet, start, end, stack, reader, want) : reader.range(sheetName, start, end, stack);
		},
		// pivotData answers GETPIVOTDATA from a pivot sheet's drawn values.
		pivotData(sheetName, valueName, pairs) {
			const worksheet = findWorksheet(worksheets, sheetName);
			if (!worksheet || !isPivotWorksheet(worksheet) || !pivotData) return "#REF!";
			const drawn = pivotData(worksheet);
			return drawn ? getPivotData(drawn, valueName, pairs) : "#N/A";
		},
		// lists is where the list formulas of a blank sheet put their rows.
		lists(sheetName, table, stack) {
			return listHooks.spillsFor?.(table, reader.written(sheetName, stack), (record, row) => {
				const { resolvers, explained } = reader.resolversFor(sheetName, table, record, row, stack, true);
				const before = hiddenMet();
				const worked = asWritten(() => whileWorkingOut(record.expression, () => evaluateFormulaExpression(record.expression, resolvers)));
				const result = hiddenMet() !== before && worked !== "#BUSY!" ? hiddenRefusal : worked;
				if (typeof result === "string" && (result.startsWith("#") || result === hiddenRefusal)) throw Object.assign(new Error(result), { reason: explained.reason(result) });
				return result;
			});
		},
		// written works out a value a list formula on a sheet writes.
		written: (sheetName, stack) => (text) => {
			const value = evaluateFormulaExpression(`=${text}`, {
				reference: (reference) => reader.reference(sheetName, reference, stack),
				range: (start, end) => reader.range(sheetName, start, end, stack),
				sheetReference: (otherSheet, reference) => reader.as("").reference(otherSheet, reference, stack),
				sheetRange: (otherSheet, start, end) => reader.as("").range(otherSheet, start, end, stack),
			});
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			return value;
		},
		// lastRow is where whole columns read together end: the last row used in
		// any of them, lists included.
		lastRow(sheetName, table, columns, stack) {
			const spills = reader.lists(sheetName, table, stack);
			return Math.max(...columns.map((letters) => {
				const column = columnNumber(letters);
				const cut = cutListIn(spills, { top: 1, bottom: Infinity, left: column, right: column });
				if (cut) throw cutListError(cut);
				return Math.max(lastUsedRowOf(table, letters, letters), spills ? extentOf(spills, column, column).row : 0);
			}));
		},
		// resolversFor are what the formula of a blank sheet's cell reads with.
		resolversFor(sheetName, table, formula, row, stack, spill = false) {
			// A blank sheet's formula reads tables from outside, whoever asks it.
			const from = reader.as("", formula.shownThen);
			const resolvers = {
				reference: (reference) => reader.reference(sheetName, reference, stack),
				range: (start, end) => reader.range(sheetName, start, end, stack),
				sheetReference: (otherSheet, reference) => from.reference(otherSheet, reference, stack),
				sheetRange: (otherSheet, start, end) => from.range(otherSheet, start, end, stack),
				pivotData: (otherSheet, valueName, pairs) => reader.pivotData(otherSheet, valueName, pairs),
				subtotal: asShown,
				row: () => row,
				isTable: (otherSheet) => !blankSheetTable(findWorksheet(worksheets, otherSheet)),
				spillValues: (reference) => spillValues(reader.lists(sheetName, table, stack), reference, table.formulas),
				...(spill ? { spill } : {}),
				shownThen: (otherSheet) => Boolean(formula.shownThen?.[findWorksheet(worksheets, otherSheet)?.id]),
				list: (argument, want) => listHooks.figures(argument, { formulas: table.formulas, record: formula, blank: true, scalar: reader.written(sheetName, stack), spills: () => reader.lists(sheetName, table, stack) }, want),
			};
			if (tables) {
				Object.assign(resolvers, {
					name: (name) => findName(table.names, name)?.reference || null,
					columns: resolvers.range,
					sheetColumns: (otherSheet, start, end) => from.columns(otherSheet, start, end, stack),
					everyRow: (set) => tables.everyRow?.(set) || set,
					sheetLookup: (otherSheet, start, end) => from.lookupColumns(otherSheet, start, end, stack),
					refused: (why) => { throw sheetError("#VALUE!", why); },
					sheetRows: (otherSheet, start, end, want) => from.rows(otherSheet, start, end, stack, want),
					conditional: ({ conditions, sum, sheet, want = null }) => {
						if (sheet) return tables.conditional({ conditions, sum, sheet, want });
						const times = want?.times || [];
						const last = reader.lastRow(sheetName, table, [...conditions.map((condition) => condition.column), sum, ...times], stack);
						const cells = (letters) => reader.range(sheetName, `${letters}1`, `${letters}${last}`, stack);
						return { cells: conditions.map((condition) => cells(condition.column)), sums: cells(sum), ...(times.length ? { factors: times.map(cells) } : {}) };
					},
					lookup: ({ column: within, value, returns, sheet }) => {
						if (sheet) return tables.lookup({ sheet, column: within, value, returns });
						const last = reader.lastRow(sheetName, table, [within, ...returns], stack);
						const cells = (letters) => reader.range(sheetName, `${letters}1`, `${letters}${last}`, stack);
						return { cells: cells(within), returns: returns.map(cells) };
					},
				});
			}
			const explained = withReasons(resolvers);
			return { resolvers: explained.resolvers, explained };
		},
		cell(sheetName, table, row, letter, stack) {
			const key = cellKey(row, letter);
			const formula = table.formulas?.[key];
			const list = isListFormula(formula?.expression ?? formula);
			if (!formula || list) {
				const column = columnNumber(letter);
				const spills = reader.lists(sheetName, table, stack);
				const found = spills && (list ? spills.anchors.get(placeKey(row, column)) : spills.at.get(placeKey(row, column)));
				if (found) {
					// Waiting and errors are what every formula reading the list gets.
					if (list && found.reason) throw Object.assign(new Error(found.value), { reason: found.reason });
					if (list && String(found.value).startsWith("#")) throw new Error(found.value);
					if (found.value === hiddenRefusal) noteHidden();
					return found.value;
				}
				if (list) return "#VALUE!";
				if (spills && pendingAt(spills, row, column)) throw new Error("#BUSY!");
				return Object.prototype.hasOwnProperty.call(table.values || {}, key) ? table.values[key] : "";
			}
			if (inSubtotal() && isSubtotal(formula.expression)) return "";
			const stackKey = `${String(sheetName).toLowerCase()}!${key}`;
			if (stack.has(stackKey)) return "#CYCLE!";
			const { resolvers, explained } = reader.resolversFor(sheetName, table, formula, row, stack);
			stack.add(stackKey);
			try {
				const result = asWritten(() => whileWorkingOut(formula.expression, () => evaluateFormulaExpression(formula.expression, explained.resolvers)));
				// Rows still on their way, or an error with a reason to say, are the
				// answer of every formula that reads this cell.
				const reason = explained.reason(result);
				if (reason) throw Object.assign(new Error(result), { reason });
				return result;
			} finally {
				stack.delete(stackKey);
			}
		},
	};
	return reader;
}
