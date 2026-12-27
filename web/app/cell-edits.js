// Changing cells: committing the formula bar, clearing a range, the shared edit
// path that records history, undo and redo, and focusing the formula bar.
import { applyFormatChanges, applyOverlayChanges, closedFormula, evaluateFormulaExpression, formulaDiagnostic, tokenizeFormula, translateFormula } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { cellsText, number } from "./format.js";
import { effectiveChanges, pushAction, sameOverlay } from "./edit-history.js";
import { valueOverlayFromText } from "./cell-input.js";
import { createFormulaRecord, formulaCellKey, getCellValue, overlayForCell } from "./cell-values.js";
import { applyQueryDefinition } from "./query-history.js";
import { activeCell, currentSelectionReference, renderSelection, selectedCells } from "./grid-selection.js";
import { announce } from "./announce.js";
import { applyNoteChanges } from "./cell-notes-model.js";
import { validateEntry } from "./validation.js";
import { forgetTrace } from "./trace.js";
import { allowScanQuestion } from "./column-totals.js";
import { allowSheetScanQuestion } from "./sheet-totals.js";
import { editRefusal, refuseEdit } from "./protection.js";
import { isPivotActive } from "./worksheet-state.js";

// protectedKind is what a recorded action changes, as sheet protection asks;
// sorting, filtering and column layout are not protected.
const protectedKind = (domain) => ({ content: "content", format: "format", note: "note", calculated: "calculated", rules: "format" })[domain] || "";

// refusesAction tells the person when undoing or redoing `action` is refused.
// Taking a calculated column away or back also takes away or brings back what
// was typed, formatted or noted in it, so those count too.
function refusesAction(action) {
	const kind = protectedKind(action.domain);
	if (!kind) return false;
	if (refuseEdit(kind)) return true;
	if (action.domain !== "calculated" || !action.removed) return false;
	const kindOf = { formulas: "content", values: "content", notes: "note", formats: "format" };
	const touched = Object.entries(action.removed).filter(([, part]) => part && typeof part === "object" && Object.keys(part).length).map(([name]) => kindOf[name]).filter(Boolean);
	const refused = touched.find((touchedKind) => editRefusal(touchedKind));
	return refused ? refuseEdit(refused) : false;
}

export function activeFormulaTarget() {
	return activeCell();
}

// commitFormulaInput applies the formula bar to the active cell. A formula
// that cannot be used is reported; with keepOnError the typed text stays in the
// bar, focused, with the caret where the problem is, so it can be corrected.
export function commitFormulaInput({ keepOnError = false } = {}) {
	if (!state.page?.rows.length) return;
	if (refuseEdit("content")) {
		state.formulaEditing = false;
		return;
	}
	const { row, column } = activeFormulaTarget();
	const key = formulaCellKey(row, column);
	const next = elements.formula.value.trim();
	const previous = overlayForCell(row, column);
	state.formulaEditing = false;
	let nextOverlay = null;
	let warning = "";
	try {
		({ overlay: nextOverlay, warning } = validateEntry(state.page.columns[column], overlayFromInput(next, state.page.columns[column], true)));
	} catch (error) {
		actions.showToast(error.message);
		if (keepOnError) {
			state.formulaEditing = true;
			elements.formula.value = next;
			// The bar is marked invalid until it is typed in again, so a screen
			// reader says so as well as the message.
			elements.formula.setAttribute?.("aria-invalid", "true");
			elements.formula.focus();
			const at = Math.min(next.length, Number.isInteger(error.position) ? error.position : next.length);
			elements.formula.setSelectionRange?.(at, at);
			return false;
		}
		renderSelection(false);
		return false;
	}
	if (sameOverlay(previous, nextOverlay)) return true;
	commitEditAction("Cell edit", [{ key, previous, next: nextOverlay }]);
	actions.persistWorkbook();
	actions.render();
	if (warning) actions.showToast(warning);
	// The worked-out value, which is not otherwise said.
	const shownCell = elements.body.querySelector?.(`td[data-row="${row}"][data-column="${column}"]`);
	const icon = shownCell?.querySelector?.(".cf-icon")?.textContent || "";
	const shown = shownCell ? (icon ? shownCell.textContent.replace(icon, "") : shownCell.textContent) : undefined;
	if (nextOverlay?.kind === "formula" && shown !== undefined) announce(`${currentSelectionReference()} is ${shown || "empty"}`);
	return true;
}

// commitFormulaToSelection (Ctrl+Enter) puts the formula bar into every
// selected cell, a block or separate cells, as one undoable change. A
// formula's relative references move with each cell, as when it is filled.
export function commitFormulaToSelection() {
	if (!state.page?.rows.length || refuseEdit("content")) return false;
	const cells = selectedCells();
	if (cells.length > 10000) {
		actions.showToast("Range edits are limited to 10,000 cells at a time");
		return false;
	}
	const { row: activeRow, column: activeColumn } = activeFormulaTarget();
	const text = elements.formula.value.trim();
	const changes = [];
	const warnings = new Set();
	try {
		for (const { row, column } of cells) {
			// The active cell showing its own table value keeps it as it is.
			if (row === activeRow && column === activeColumn && !overlayForCell(row, column) && !text.startsWith("=") && text === String(getCellValue(row, column) ?? "")) continue;
			const input = text.startsWith("=")
				? translateFormula(text, actions.globalRowNumber(row) - actions.globalRowNumber(activeRow), column - activeColumn)
				: text;
			const { overlay: next, warning } = validateEntry(state.page.columns[column], overlayFromInput(input, state.page.columns[column], true));
			if (warning) warnings.add(warning);
			changes.push({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next });
		}
	} catch (error) {
		actions.showToast(error.message);
		return false;
	}
	state.formulaEditing = false;
	if (commitEditAction(cells.length > 1 ? "Fill selection" : "Cell edit", changes)) {
		actions.persistWorkbook();
		actions.render();
	}
	const warned = [...warnings][0];
	if (cells.length > 1) actions.showToast(`${cellsText(cells.length)} filled${warned ? `. ${warned}` : ""}`);
	else if (warned) actions.showToast(warned);
	return true;
}

export function overlayFromInput(input, column, blankAsValue = true) {
	// Parentheses left open are closed, as on Enter in a spreadsheet.
	const text = String(input ?? "").startsWith("=") ? closedFormula(String(input), "cell") : String(input ?? "");
	if (text.startsWith("=")) {
		const diagnostic = formulaDiagnostic(text, "cell");
		if (diagnostic.state !== "ready") throw Object.assign(new Error(diagnostic.message), { position: diagnostic.position });
		tokenizeFormula(text.slice(1));
		// A name not defined yet is allowed: the cell shows #NAME? until it is.
		const validation = evaluateFormulaExpression(text, { name: () => "A1", reference: () => 0, range: () => [0], columns: () => [0], conditional: () => ({ rows: 0, numbers: 0, sum: 0 }), lookup: () => ({ found: true, values: [0] }), sheetReference: () => 0, sheetRange: () => [0], pivotData: () => 0 });
		if (validation === "#FORMULA!" || validation === "#NAME?") throw new Error(`Invalid or unsupported formula: ${validation}`);
		// A formula typed in may ask about reading the whole table again.
		allowScanQuestion(() => actions.renderVirtualRows(true));
		// Or about reading another worksheet's whole table.
		if (allowSheetScanQuestion()) {
			state.formulaValueCache?.clear();
			queueMicrotask(() => actions.renderVirtualRows(true));
		}
		return { kind: "formula", value: createFormulaRecord(text) };
	}
	return valueOverlayFromText(text, column, blankAsValue);
}

function applyOverlay(key, overlay) {
	delete state.formulas[key];
	delete state.values[key];
	if (overlay?.kind === "formula") state.formulas[key] = overlay.value;
	if (overlay?.kind === "value") state.values[key] = overlay.value;
}

// A content action may also carry format changes (a paste that brings formats),
// so one undo takes back both.
export function commitEditAction(label, changes, domain = "content", formatChanges = []) {
	// Every change to cells, formats and notes comes through here, so this is
	// where a protected worksheet refuses them.
	if (refuseEdit(protectedKind(domain))) return false;
	const effective = effectiveChanges(changes);
	const formats = domain === "content" ? effectiveChanges(formatChanges) : [];
	if (!effective.length && !formats.length) return false;
	if (domain === "format") applyFormatChanges(state.formats, effective, "next");
	else if (domain === "note") applyNoteChanges(state.notes, effective, "next");
	else for (const change of effective) applyOverlay(change.key, change.next);
	if (formats.length) applyFormatChanges(state.formats, formats, "next");
	pushAction(state.editUndo, { label, domain, changes: effective, ...(formats.length ? { formatChanges: formats } : {}) });
	forgetTrace();
	state.editRedo = [];
	state.formulaValueCache.clear();
	return true;
}

function applyEditAction(action, property) {
	if (action.domain === "format") applyFormatChanges(state.formats, action.changes, property);
	else if (action.domain === "note") applyNoteChanges(state.notes, action.changes, property);
	else applyOverlayChanges(state.formulas, state.values, action.changes, property);
	if (action.formatChanges) applyFormatChanges(state.formats, action.formatChanges, property);
	forgetTrace();
	state.formulaValueCache.clear();
}

// Steps put back whole by the feature they belong to: the colour rules, a
// chart deleted and the table's name.
const steps = {
	rules: (rules) => actions.restoreConditionalRules(rules),
	chart: (step) => actions.restoreChartStep(step),
	tableName: (name) => actions.restoreTableName(name),
};

// undoAction is a message's own Undo button. It takes back `action` while it
// is the last change, as Ctrl+Z would; false once something was done since,
// it was undone already, or another worksheet is open.
export function undoAction(action) {
	if (state.editUndo.at(-1) !== action) return false;
	undoEdit();
	return true;
}

// onUndoKeydown is Ctrl+Z and Ctrl+Y outside the grid (the charts, the
// Conditional formatting panel); a text box keeps the keys for its typing.
export function onUndoKeydown(event) {
	if (!(event.ctrlKey || event.metaKey) || event.altKey || event.target?.closest?.("input, textarea")) return;
	const key = event.key.toLowerCase();
	if (key !== "z" && (key !== "y" || event.shiftKey)) return;
	event.preventDefault();
	if (key === "y" || event.shiftKey) redoEdit();
	else undoEdit();
}

// saidWithRows is true for a sort, filter or search taken back on a sheet of
// rows: "Undid the filter: Rows 1-21" is announced once they are read, so the
// message on screen is not read out as well. A pivot announces only itself.
const saidWithRows = (action) => action.domain === "query" && !isPivotActive(state.pivot);

export function undoEdit() {
	const action = state.editUndo.at(-1);
	if (!action) {
		actions.showToast("Nothing to undo");
		return;
	}
	if (refusesAction(action)) return;
	state.editUndo.pop();
	state.editRedo.push(action);
	actions.showToast(`${action.label} undone`, null, { quiet: saidWithRows(action) });
	if (action.domain === "query") {
		applyQueryDefinition(action.previous, `Undoing the ${action.label.toLowerCase()}…`);
		return;
	}
	if (action.domain === "layout") {
		actions.restoreColumnLayout(action.previous);
		return;
	}
	if (action.domain === "calculated") {
		actions.restoreCalculatedColumns(action.previous, action.removed, true);
		return;
	}
	if (action.domain === "pivot") {
		actions.restorePivot(action.previous);
		return;
	}
	if (action.domain === "pivotView") {
		actions.restorePivotView(action.previous, "Going back to the view before…");
		return;
	}
	if (action.domain === "pivotStyle") {
		actions.restorePivotStyle(action.previous);
		return;
	}
	if (steps[action.domain]) {
		steps[action.domain](action.previous);
		return;
	}
	applyEditAction(action, "previous");
	actions.persistWorkbook();
	actions.render();
}

export function redoEdit() {
	const action = state.editRedo.at(-1);
	if (!action) {
		actions.showToast("Nothing to redo");
		return;
	}
	if (refusesAction(action)) return;
	state.editRedo.pop();
	state.editUndo.push(action);
	actions.showToast(`${action.label} ${steps[action.domain] ? "redone" : "restored"}`, null, { quiet: saidWithRows(action) });
	if (action.domain === "query") {
		applyQueryDefinition(action.next, `Restoring the ${action.label.toLowerCase()}…`);
		return;
	}
	if (action.domain === "layout") {
		actions.restoreColumnLayout(action.next);
		return;
	}
	if (action.domain === "calculated") {
		actions.restoreCalculatedColumns(action.next, action.removed, false);
		return;
	}
	if (action.domain === "pivot") {
		actions.restorePivot(action.next);
		return;
	}
	if (action.domain === "pivotView") {
		actions.restorePivotView(action.next, "Returning to an earlier view…");
		return;
	}
	if (action.domain === "pivotStyle") {
		actions.restorePivotStyle(action.next);
		return;
	}
	if (steps[action.domain]) {
		steps[action.domain](action.next);
		return;
	}
	applyEditAction(action, "next");
	actions.persistWorkbook();
	actions.render();
}

// restoreSelectionValues takes away what was typed over the selected cells,
// so each shows Snowflake's value again; one undo puts the typing back.
export function restoreSelectionValues() {
	if (!state.page?.rows.length || refuseEdit("content")) return false;
	const cells = selectedCells();
	if (cells.length > 10000) {
		actions.showToast("Range edits are limited to 10,000 cells at a time");
		return false;
	}
	const changes = cells.map(({ row, column }) => ({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next: null })).filter((change) => change.previous);
	if (!changes.length || !commitEditAction(changes.length === 1 ? "Restore Snowflake value" : "Restore Snowflake values", changes)) {
		actions.showToast("Nothing was typed over these cells");
		return false;
	}
	actions.persistWorkbook();
	actions.render();
	actions.showToast(changes.length === 1 ? "Snowflake's value is back" : `Snowflake's values are back in ${cellsText(changes.length)}`);
	return true;
}

export function clearSelectionOverlays(label = "Clear range") {
	if (!state.page?.rows.length || refuseEdit("content")) return;
	const cells = selectedCells();
	if (cells.length > 10000) {
		actions.showToast("Range edits are limited to 10,000 cells at a time");
		return false;
	}
	const changes = cells.map(({ row, column }) => ({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next: { kind: "value", value: "" } }));
	if (!commitEditAction(label, changes)) {
		actions.showToast("The selected cells are already blank");
		return false;
	}
	actions.persistWorkbook();
	actions.render();
	actions.showToast(`${cellsText(changes.length)} cleared`);
	return true;
}

export function focusFormulaBar() {
	if (!state.page?.rows.length || refuseEdit("content")) return;
	state.formulaEditing = true;
	elements.formula.focus();
	elements.formula.select();
}

// startTypingInCell replaces the active cell's contents with text typed on the
// grid and leaves the caret after it, so typing continues in the formula bar.
export function startTypingInCell(text) {
	if (!state.page?.rows.length || refuseEdit("content")) return;
	elements.formula.value = text;
	state.formulaEditing = true;
	elements.formula.focus();
	elements.formula.setSelectionRange(text.length, text.length);
}
