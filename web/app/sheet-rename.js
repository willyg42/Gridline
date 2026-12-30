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

// rewriteCellFormulas puts every cell formula of the workbook, and every one
// undo or redo would put back, through `change`.
function rewriteCellFormulas(change, once) {
	for (const holder of formulaHolders()) {
		if (once(holder.formulas)) for (const [key, formula] of Object.entries(holder.formulas)) holder.formulas[key] = change(formula);
		for (const action of [...(holder.editUndo || []), ...(holder.editRedo || [])]) {
			for (const edit of action.changes || []) {
				for (const overlay of [edit?.previous, edit?.next]) if (overlay?.kind === "formula" && once(overlay)) overlay.value = change(overlay.value);
			}
		}
	}
	state.formulaValueCache?.clear();
}

const formulaHolders = () => [state, ...(state.worksheets || []).flatMap((sheet) => (sheet.objects || []).flatMap((table) => [table, table.runtime]))].filter(Boolean);

function onceEach() {
	const seen = new Set();
	return (part) => part && !seen.has(part) && seen.add(part);
}

// renameSheetInFormulas rewrites every formula of the workbook that reads the
// worksheet renamed from `from` to `to`.
export function renameSheetInFormulas(from, to) {
	const once = onceEach();
	rewriteCellFormulas((formula) => renamedFormula(formula, from, to), once);
	for (const holder of formulaHolders()) {
		for (const column of Array.isArray(holder.calculatedColumns) ? holder.calculatedColumns : []) {
			if (!once(column)) continue;
			for (const part of ["expression", "compiledExpression"]) if (column[part]) column[part] = renamedCalculated(column[part], from, to);
		}
	}
}

// lostSheet is what a formula writes for a worksheet whose pivot was removed:
// its references pointed at the pivot's cells, so they are #REF!, never the
// rows that now stand in the same places.
const lostSheet = "#REF!";

// breakSheetReferences turns every reference to a worksheet into #REF!, keeping
// what each formula said so restoreSheetReferences can put it back.
export function breakSheetReferences(sheetId, name) {
	rewriteCellFormulas((formula) => {
		const broken = renamedFormula(formula, name, lostSheet);
		if (broken === formula) return formula;
		const record = typeof broken === "string" ? { expression: broken } : broken;
		return { ...record, lost: { sheet: sheetId, was: formula, expression: record.expression } };
	}, onceEach());
}

// restoreSheetReferences undoes it, for the worksheet now called `name`. A
// formula copied or filled from a broken one keeps its own addresses.
export function restoreSheetReferences(sheetId, name) {
	rewriteCellFormulas((formula) => {
		const lost = formula?.lost;
		if (lost?.sheet !== sheetId) return formula;
		if (formula.expression === lost.expression) {
			// The name it was read under may have changed since.
			const written = typeof lost.was === "string" ? lost.was : lost.was.expression;
			const before = sheetNameIn(written, formula.expression);
			return before ? renamedFormula(lost.was, before, name) : lost.was;
		}
		const { lost: dropped, ...record } = formula;
		void dropped;
		return renamedFormula(record, lostSheet, name);
	}, onceEach());
}

// sheetNameIn is the worksheet `written` reads where `broken` says #REF!.
function sheetNameIn(written, broken) {
	const names = (expression) => {
		const found = [];
		mapColumnLetters(expression, same, (sheet, letters) => letters, (sheet, prefix) => { found.push(sheet); return prefix; });
		return found;
	};
	const after = names(broken);
	return names(written).find((sheet, at) => after[at] === lostSheet) || "";
}
