// References to cells on another worksheet: Quotas!B2, 'Q4 targets'!A1:B20.
// For now they reach blank sheets, whose cells are all typed and kept in the
// workbook, so any of them can be read without a query. A cell on a sheet that
// shows a table is not loaded unless that sheet is open, so it is #REF!.
// Pure functions over plain workbook data.
import { connectedTableForWorksheet, evaluateFormulaExpression, parseCellReference } from "./globals.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";

const cellKey = (row, letter) => `sheet:${row}\u001f${letter}`;
const columnLetter = (index) => String.fromCharCode(65 + index);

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

// sheetReader answers references into the blank sheets among `worksheets`. `stack`
// carries the cells being worked out, so a loop between sheets is #CYCLE!.
export function sheetReader(worksheets) {
	const reader = {
		reference(sheetName, reference, stack = new Set()) {
			const table = blankSheetTable(findWorksheet(worksheets, sheetName));
			if (!table) return "#REF!";
			const { column, globalRow } = parseCellReference(reference);
			if (column < 0 || column > 25 || globalRow < 1) return "#REF!";
			return reader.cell(sheetName, table, globalRow, columnLetter(column), stack);
		},
		range(sheetName, start, end, stack = new Set()) {
			const table = blankSheetTable(findWorksheet(worksheets, sheetName));
			if (!table) throw new Error("#REF!");
			const from = parseCellReference(start);
			const to = parseCellReference(end);
			const values = [];
			for (let row = Math.min(from.globalRow, to.globalRow); row <= Math.max(from.globalRow, to.globalRow); row += 1) {
				for (let column = Math.min(from.column, to.column); column <= Math.max(from.column, to.column); column += 1) {
					if (column > 25) throw new Error("#REF!");
					values.push(reader.cell(sheetName, table, row, columnLetter(column), stack));
				}
			}
			return values;
		},
		cell(sheetName, table, row, letter, stack) {
			const key = cellKey(row, letter);
			const formula = table.formulas?.[key];
			if (!formula) return Object.prototype.hasOwnProperty.call(table.values || {}, key) ? table.values[key] : "";
			const stackKey = `${String(sheetName).toLowerCase()}!${key}`;
			if (stack.has(stackKey)) return "#CYCLE!";
			stack.add(stackKey);
			try {
				return evaluateFormulaExpression(formula.expression, {
					reference: (reference) => reader.reference(sheetName, reference, stack),
					range: (start, end) => reader.range(sheetName, start, end, stack),
					sheetReference: (otherSheet, reference) => reader.reference(otherSheet, reference, stack),
					sheetRange: (otherSheet, start, end) => reader.range(otherSheet, start, end, stack),
				});
			} finally {
				stack.delete(stackKey);
			}
		},
	};
	return reader;
}
