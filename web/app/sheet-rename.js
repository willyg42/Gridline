// Formulas follow a worksheet that is renamed: 'Orders'!C3 becomes 'Sales'!C3
// in every worksheet's cells and calculated columns, and in what undo and redo
// would put back, as in other spreadsheets.
import { state } from "./state.js";
import { sheetRangesIn } from "./calculated-specs.js";
import { mapColumnLetters, sheetKey } from "./formula-columns.js";

const same = (letters) => letters;

// sheetPrefix is how a formula writes a worksheet's name, quoted when it must be.
export const sheetPrefix = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`);

// renamedFormula is a cell formula's record (or bare text) with one
// worksheet's new name; the same one when it does not read that worksheet.
export function renamedFormula(formula, from, to) {
	const expression = typeof formula === "string" ? formula : formula?.expression;
	if (!expression) return formula;
	const next = mapColumnLetters(expression, same, (sheet, letters) => letters, (sheet, prefix) => (sheetKey(sheet) === sheetKey(from) ? `${sheetPrefix(to)}!` : prefix));
	if (next === expression) return formula;
	if (typeof formula === "string") return next;
	const sheetColumns = formula.sheetColumns && Object.fromEntries(Object.entries(formula.sheetColumns).map(([sheet, letters]) => [sheet === sheetKey(from) ? sheetKey(to) : sheet, letters]));
	return { ...formula, expression: next, ...(sheetColumns ? { sheetColumns } : {}) };
}

function renamedCalculated(text, from, to) {
	let next = String(text);
	for (const range of sheetRangesIn(next).reverse()) {
		if (sheetKey(range.sheet) !== sheetKey(from)) continue;
		const written = next.slice(range.index, range.index + range.length);
		next = next.slice(0, range.index) + sheetPrefix(to) + written.slice(written.lastIndexOf("!")) + next.slice(range.index + range.length);
	}
	return next;
}

// renameSheetInFormulas rewrites every formula of the workbook that reads the
// worksheet renamed from `from` to `to`.
export function renameSheetInFormulas(from, to) {
	const holders = [state, ...(state.worksheets || []).flatMap((sheet) => (sheet.objects || []).flatMap((table) => [table, table.runtime]))].filter(Boolean);
	const seen = new Set();
	const once = (part) => part && !seen.has(part) && seen.add(part);
	for (const holder of holders) {
		if (once(holder.formulas)) for (const [key, formula] of Object.entries(holder.formulas)) holder.formulas[key] = renamedFormula(formula, from, to);
		for (const action of [...(holder.editUndo || []), ...(holder.editRedo || [])]) {
			for (const change of action.changes || []) {
				for (const overlay of [change?.previous, change?.next]) if (overlay?.kind === "formula" && once(overlay)) overlay.value = renamedFormula(overlay.value, from, to);
			}
		}
		for (const column of Array.isArray(holder.calculatedColumns) ? holder.calculatedColumns : []) {
			if (!once(column)) continue;
			for (const part of ["expression", "compiledExpression"]) if (column[part]) column[part] = renamedCalculated(column[part], from, to);
		}
	}
	state.formulaValueCache?.clear();
}
