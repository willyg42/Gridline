// Autosum (Alt+=): puts SUM formulas where autosum-model.js says, as one undoable edit.
import { actions } from "./actions.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { autosumPlan, isNumberValue } from "./autosum-model.js";
import { createFormulaRecord, formulaCellKey, getCellValue, overlayForCell } from "./cell-values.js";
import { commitEditAction } from "./cell-edits.js";
import { currentRangeReference } from "./fill.js";
import { refuseSeparateCells, selectionBounds } from "./grid-selection.js";
import { loadSelectionFirst } from "./selection-rows.js";

export function autosumSelection() {
	if (!state.page?.rows.length) return false;
	if (refuseSeparateCells("AutoSum") || loadSelectionFirst("AutoSum", autosumSelection)) return false;
	const plan = autosumPlan(selectionBounds(), {
		rowCount: state.page.rows.length,
		columnCount: state.page.columns.length,
		isNumber: (row, column) => isNumberValue(getCellValue(row, column)),
		reference: (startRow, startColumn, endRow, endColumn) => currentRangeReference({ startRow, startColumn, endRow, endColumn }),
	});
	if (!plan.targets) {
		showToast(plan.message);
		return false;
	}
	const changes = plan.targets.map((target) => ({
		key: formulaCellKey(target.row, target.column),
		previous: overlayForCell(target.row, target.column),
		next: { kind: "formula", value: createFormulaRecord(target.formula) },
	}));
	if (!commitEditAction("Autosum", changes)) return false;
	actions.persistWorkbook();
	actions.render();
	return true;
}
