// Undo and redo for calculated columns: adding one, changing its formula, and
// removing it. They share the stack of cell edits, sorts, filters and layout.
// An action is { label, domain: "calculated", previous, next, removed } where
// previous and next each hold the list of calculated columns and the column
// layout (and each calculated column's own number format, which Accounting
// sets), and `removed` holds the cell overlays a removal took away (so undoing
// the removal brings them back).
import { state } from "./state.js";
import { editHistoryLimit, pushAction } from "./edit-history.js";
import { layoutSnapshot } from "./layout-history.js";
import { columnFormatKey } from "./cell-values.js";

export const emptyOverlays = () => ({ formulas: {}, values: {}, formats: {}, notes: {} });

// calculatedState is a copy that later changes cannot touch.
export function calculatedState() {
	const formats = {};
	for (const column of state.calculatedColumns) {
		const key = columnFormatKey(column.key);
		if (state.formats?.[key]) formats[key] = structuredClone(state.formats[key]);
	}
	const restricted = state.calculatedColumns.map((column) => column.key).filter((key) => state.columnLayout.restricted?.includes(key));
	return { columns: structuredClone(state.calculatedColumns), layout: layoutSnapshot(state.columnLayout), formats, ...(restricted.length ? { restricted } : {}) };
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// recordCalculatedChange puts the change since `previous` on the undo stack, and
// does nothing when nothing ended up different.
export function recordCalculatedChange(previous, removed = emptyOverlays()) {
	const next = calculatedState();
	if (same(previous.columns, next.columns) && same(previous.formats || {}, next.formats)) return false;
	pushAction(state.editUndo, { label: "Calculated column", domain: "calculated", previous, next, removed }, editHistoryLimit);
	state.editRedo = [];
	return true;
}

// removedOverlays collects the overlay entries about to be deleted for a column.
export function collectOverlays(overlayKeysOfColumn, columnKey) {
	const collected = emptyOverlays();
	for (const name of Object.keys(collected)) {
		for (const key of overlayKeysOfColumn(state[name], columnKey)) collected[name][key] = structuredClone(state[name][key]);
	}
	return collected;
}
