// A formula typed on or beside a table, taken to a new blank sheet: it reads
// the worksheet it was typed on, and goes in the new sheet's active cell.
import { commitFormulaInput } from "./cell-edits.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { onWorksheet } from "./column-total.js";
import { elements } from "./elements.js";
import { columnLettersOf, lettersToIndex } from "./formula-columns.js";
import { formulaDiagnostic } from "./globals.js";
import { state } from "./state.js";

// blankSheetFormula is that formula as a blank sheet writes it, or "" when a
// cell could not work it out.
export function blankSheetFormula(formula) {
	if (state.pivotResult || !state.worksheetName) return "";
	const columns = state.page?.columns || [];
	if (columnLettersOf(formula).some((letters) => lettersToIndex(letters) >= columns.length)) return "";
	const moved = onWorksheet(formula, state.worksheetName, columns);
	return moved && formulaDiagnostic(moved, "cell", [], { lists: true }).state === "ready" ? moved : "";
}

// typeOnBlankSheet enters it in the active cell of the blank sheet just made.
export function typeOnBlankSheet(formula) {
	if (!isBlankSheetSource(state.source) || !state.page?.rows.length) return;
	elements.formula.value = formula;
	commitFormulaInput();
}
