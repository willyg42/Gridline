// Changing cells: committing the formula bar, clearing a range, the shared edit
// path that records history, undo and redo, and focusing the formula bar.
import { applyFormatChanges, applyOverlayChanges, closedFormula, columnIndexToLetters, evaluateFormulaExpression, formulaDiagnostic, maximumRangeEditCells, tokenizeFormula, translateFormula, connectedTableForWorksheet } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { cellsText, number } from "./format.js";
import { effectiveChanges, lastStepOf, pushAction, sameOverlay } from "./edit-history.js";
import { typedFormat, valueOverlayFromText } from "./cell-input.js";
import { coversEveryRow, withEveryRow, withoutEveryRow } from "./every-row-model.js";
import { oneColumnEach } from "./formula-format.js";
import { calculatedFormulaForCell, cellsEdited, createFormulaRecord, formatForCell, formulaCellKey, formulaForCell, getCellValue, leavesRowsOut, noteLocation, overlayForCell, ownFormatForCell, spilledAt, traceLocator } from "./cell-values.js";
import { applyQueryDefinition, restoreFollowing } from "./query-history.js";
import { activeCell, activeCellAway, renderSelection, revealFocusColumn, selectedCells, selectionOfAreas } from "./grid-selection.js";
import { areasText, columnRuns } from "./selection-areas.js";
import { announce } from "./announce.js";
import { applyNoteChanges } from "./cell-notes-model.js";
import { validateEntry } from "./validation.js";
import { forgetTrace } from "./trace.js";
import { columnByNameProblem } from "./column-by-name.js";
import { allowScanQuestion } from "./column-totals.js";
import { allowSheetScanQuestion } from "./sheet-totals.js";
import { letFormulaGoOn } from "./formula-stop.js";
import { allowSheetCellReads, releaseSheetCells } from "./sheet-cells.js";
import { editRefusal, refuseEdit } from "./protection.js";
import { bringBack, loadSelectionFirst } from "./selection-rows.js";
import { isPivotActive } from "./worksheet-state.js";
import { pageBlocked } from "./panels.js";
import { cellChange, changeHooks, noteChange, viewWords } from "./change-log.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { isEachFormula, isListFormula, listPlan } from "./list-formula.js";
import { calculatedColumnDefinition, openCalculatedColumnDialog } from "./calculated-columns.js";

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

// columnFormulaTyped is what the formula bar holds for a calculated column's
// cell: "same" for the column's own formula left as it is, "changed" for one
// that reads columns by name, which only the column can hold, and "" for
// anything else, which goes over the one cell.
export function columnFormulaTyped(text, row, column) {
	const own = calculatedFormulaForCell(row, column);
	if (!own) return "";
	if (text === own) return "same";
	return text.startsWith("=") && /\[[^\]]+\]/.test(text) ? "changed" : "";
}

// commitFormulaInput applies the formula bar to the active cell. A formula
// that cannot be used is reported; with keepOnError the typed text stays in the
// bar, focused, with the caret where the problem is, so it can be corrected.
// A calculated column's formula changed here changes the whole column: its
// settings open with it, and "column" is returned.
// Typing over a table's cell changes nothing in Snowflake, which a mark and
// its tooltip alone may not make clear: it is said once, the first time.
let saidKept = false;
export const keptInWorkbookMessage = "Kept in your workbook only: the data in Snowflake is not changed. Ctrl+Z undoes it.";

export function commitFormulaInput({ keepOnError = false } = {}) {
	if (!state.page?.rows.length) return;
	if (refuseEdit("content")) {
		state.formulaEditing = false;
		return;
	}
	// The cell was scrolled far out of view while its text was typed: the grid
	// goes back to it, and the text goes in there.
	if (activeCellAway()) {
		finishAway(elements.formula.value, () => commitFormulaInput());
		return;
	}
	const { row, column } = activeFormulaTarget();
	const key = formulaCellKey(row, column);
	const next = elements.formula.value.trim();
	const previous = overlayForCell(row, column);
	state.formulaEditing = false;
	// Enter over a list's own value leaves the list, rather than typing over it.
	const listed = !previous && spilledAt(row, column);
	if (listed && next === String(listed.value)) return true;
	const typed = columnFormulaTyped(next, row, column);
	if (typed === "same") return true;
	if (typed === "changed") {
		const definition = calculatedColumnDefinition(state.page.columns[column].key);
		renderSelection(false);
		// The settings give the keyboard back to where it was: the grid.
		elements.grid?.focus?.({ preventScroll: true });
		openCalculatedColumnDialog(definition, { formula: next });
		return "column";
	}
	let nextOverlay = null;
	let warning = "";
	let beside = [];
	try {
		const columns = isBlankSheetSource(state.source) ? oneColumnEach(next) : null;
		({ overlay: nextOverlay, warning } = validateEntry(state.page.columns[column], overlayFromInput(columns?.[0] ?? next, state.page.columns[column], true, { from: formulaForCell(row, column) })));
		if (columns) beside = cellsBeside(row, column, columns);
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
	const formats = typedFormatChange(next, row, column);
	if (sameOverlay(previous, nextOverlay) && !formats.length && beside.every((change) => sameOverlay(change.previous, change.next))) return true;
	commitEditAction("Cell edit", [{ key, previous, next: nextOverlay }, ...beside], "content", formats);
	actions.persistWorkbook();
	actions.render();
	if (warning) actions.showToast(warning);
	else if (!saidKept && nextOverlay?.kind === "value" && !isBlankSheetSource(state.source)) {
		saidKept = true;
		actions.showToast(keptInWorkbookMessage);
	}
	// The worked-out value, which is not otherwise said.
	const shownCell = elements.body.querySelector?.(`td[data-row="${row}"][data-column="${column}"]`);
	const icon = shownCell?.querySelector?.(".cf-icon")?.textContent || "";
	const shown = shownCell ? (icon ? shownCell.textContent.replace(icon, "") : shownCell.textContent) : undefined;
	// With a range selected, only the active cell was filled, as Enter does.
	const cell = `${columnIndexToLetters(column)}${actions.globalRowNumber(row)}`;
	const several = selectedCells().length > 1;
	if (beside.length) actions.showToast(`${beside.length + 1} columns: one XLOOKUP in each cell from ${cell}`);
	if (nextOverlay?.kind === "formula" && shown !== undefined) announce(`${cell} is ${shown || "empty"}${several ? `. Only ${cell} was filled, not the rest of the selection` : ""}`);
	return true;
}

// cellsBeside are the changes that put the other columns of a lookup in the
// cells to the right of its first, which must be empty, or hold such a lookup
// of the same value already.
function cellsBeside(row, column, formulas) {
	// The formula up to what it returns, which the cells of one lookup share.
	const sought = (text) => String(text).slice(0, String(text).indexOf(",", String(text).indexOf(",") + 1) + 1);
	return formulas.slice(1).map((text, at) => {
		const beside = column + at + 1;
		const target = state.page.columns[beside];
		const name = `${columnIndexToLetters(beside)}${actions.globalRowNumber(row)}`;
		if (!target) throw new Error(`This XLOOKUP returns ${formulas.length} columns, and the sheet ends before ${name}. Type it further left.`);
		const previous = overlayForCell(row, beside);
		if (previous && !(previous.kind === "formula" && sought(previous.value.expression) === sought(text))) throw new Error(`This XLOOKUP fills ${formulas.length} cells to the right, and ${name} is not empty. Clear it, or type the formula elsewhere.`);
		return { key: formulaCellKey(row, beside), previous, next: validateEntry(target, overlayFromInput(text, target, true)).overlay };
	});
}

// formulaProblem is why what is typed in the bar cannot be entered in the
// active cell, or "" when it can be.
export function formulaProblem() {
	const text = elements.formula.value.trim();
	if (!state.page?.rows.length) return "";
	const { row, column } = activeFormulaTarget();
	if (columnFormulaTyped(text, row, column)) return "";
	try {
		validateEntry(state.page.columns[column], overlayFromInput(text, state.page.columns[column], true));
		return "";
	} catch (error) {
		return error.message;
	}
}

// finishAway goes back to the active cell, puts the typed text in the bar
// again and finishes the edit. Text that could not go in stays in the bar, or,
// once another cell or sheet is chosen, is said not to have been entered.
function finishAway(text, finish) {
	const { selection, activeWorksheetId: sheet } = state;
	const putBack = (message) => {
		// Someone who went elsewhere meanwhile would enter it in another cell.
		if (state.selection !== selection || state.activeWorksheetId !== sheet) {
			actions.showToast("The typed text was not entered: its cell was left before it could be loaded again");
			return;
		}
		elements.formula.value = text;
		state.formulaEditing = true;
		elements.formula.focus();
		actions.showToast(message);
	};
	state.formulaEditing = false;
	bringBack().then((arrived) => {
		if (!arrived || activeCellAway()) {
			putBack("The cell could not be loaded again, so the text is still in the formula bar. Press Enter to try again.");
			return;
		}
		elements.formula.value = text;
		finish();
	}).catch((error) => putBack(error.message));
}

// commitFormulaToSelection (Ctrl+Enter) puts the formula bar into every
// selected cell, a block or separate cells, as one undoable change. A
// formula's relative references move with each cell, as when it is filled.
export function commitFormulaToSelection() {
	if (!state.page?.rows.length || refuseEdit("content")) return false;
	const typedText = elements.formula.value;
	if (loadSelectionFirst("Fill selection", () => {
		elements.formula.value = typedText;
		commitFormulaToSelection();
	})) return false;
	const cells = selectedCells();
	if (cells.length > 10000) {
		actions.showToast("Range edits are limited to 10,000 cells at a time");
		return false;
	}
	const { row: activeRow, column: activeColumn } = activeFormulaTarget();
	const text = elements.formula.value.trim();
	// A calculated column already has its formula in every row.
	if (columnFormulaTyped(text, activeRow, activeColumn)) return commitFormulaInput();
	const changes = [];
	const formats = [];
	const warnings = new Set();
	const held = formulaForCell(activeRow, activeColumn);
	const record = held && closedFormula(text, "cell") === held.expression ? { from: held, copied: true } : {};
	try {
		for (const { row, column } of cells) {
			// The active cell showing its own table value keeps it as it is.
			if (row === activeRow && column === activeColumn && !overlayForCell(row, column) && !text.startsWith("=") && text === String(getCellValue(row, column) ?? "")) continue;
			const input = text.startsWith("=")
				? translateFormula(text, actions.globalRowNumber(row) - actions.globalRowNumber(activeRow), column - activeColumn)
				: text;
			const { overlay: next, warning } = validateEntry(state.page.columns[column], overlayFromInput(input, state.page.columns[column], true, record));
			if (warning) warnings.add(warning);
			changes.push({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next });
			formats.push(...typedFormatChange(input, row, column));
		}
	} catch (error) {
		actions.showToast(error.message);
		return false;
	}
	state.formulaEditing = false;
	if (commitEditAction(cells.length > 1 ? "Fill selection" : "Cell edit", changes, "content", formats)) {
		actions.persistWorkbook();
		actions.render();
	}
	const warned = [...warnings][0];
	if (cells.length > 1) actions.showToast(`${cellsText(cells.length)} filled${warned ? `. ${warned}` : ""}`);
	else if (warned) actions.showToast(warned);
	return true;
}

// setEveryRow puts the selected formulas that a filter narrows in ALLROWS, or
// takes it away from those that are in one, as one undoable change.
export function setEveryRow(on) {
	if (!state.page?.rows.length || refuseEdit("content")) return false;
	const cells = selectedCells();
	const changes = [];
	for (const { row, column } of cells.slice(0, 10000)) {
		const formula = formulaForCell(row, column);
		if (!formula) continue;
		// What it covers is known once it has been worked out.
		getCellValue(row, column);
		if (on ? !leavesRowsOut(formula) : !coversEveryRow(formula.expression)) continue;
		changes.push({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next: overlayFromInput((on ? withEveryRow : withoutEveryRow)(formula.expression), state.page.columns[column], true) });
	}
	if (!commitEditAction(on ? "Use every row" : "Follow the filter", changes)) return false;
	actions.persistWorkbook();
	actions.render();
	if (changes.length > 1) actions.showToast(`${changes.length.toLocaleString("en-US")} formulas now ${on ? "cover every row, whatever the filter" : "follow the filter"}`);
	return true;
}

// typedFormatChange is the change of format that typed text brings to a cell
// ($1,200 or 10%), as a list for the same undo step: empty when the text brings
// none, or the cell or its column has a number format already.
export function typedFormatChange(text, row, column) {
	const format = typedFormat(text, state.page.columns[column]);
	if (!format || formatForCell(row, column)?.numberFormat) return [];
	const previous = ownFormatForCell(row, column);
	return [{ key: formulaCellKey(row, column), previous, next: { ...previous, ...format } }];
}

// `record` is { from, copied } as createFormulaRecord takes them.
export function overlayFromInput(input, column, blankAsValue = true, record = {}) {
	// Parentheses left open are closed, as on Enter in a spreadsheet.
	const text = String(input ?? "").startsWith("=") ? closedFormula(String(input), "cell") : String(input ?? "");
	if (text.startsWith("=") && isListFormula(text) && !isEachFormula(text) && isBlankSheetSource(state.source)) {
		const diagnostic = formulaDiagnostic(text, "cell", [], { lists: true });
		if (diagnostic.state !== "ready") throw Object.assign(new Error(diagnostic.message), { position: diagnostic.position });
		try {
			listPlan(text, { scalar: () => 1 });
		} catch (error) {
			throw new Error(error.reason ? `This formula ${error.reason.summary} ${error.reason.detail}`.trim() : error.message);
		}
		allowAgain(text);
		return { kind: "formula", value: createFormulaRecord(text, record.from, record) };
	}
	if (text.startsWith("=")) {
		const diagnostic = formulaDiagnostic(text, "cell");
		if (diagnostic.state !== "ready") throw Object.assign(new Error(diagnostic.message), { position: diagnostic.position });
		const byName = columnByNameProblem(text);
		if (byName) throw Object.assign(new Error(byName.message), { position: byName.position });
		tokenizeFormula(text.slice(1));
		// A name not defined yet is allowed: the cell shows #NAME? until it is.
		const validation = evaluateFormulaExpression(text, { name: () => "A1", reference: () => 0, range: () => [0], columns: () => [0], conditional: () => ({ rows: 0, numbers: 0, sum: 0 }), lookup: () => ({ found: true, values: [0] }), sheetReference: () => 0, sheetRange: () => [0], pivotData: () => 0, list: () => [0], spillValues: () => [0] });
		if (validation === "#FORMULA!" || validation === "#NAME?") throw new Error(`Invalid or unsupported formula: ${validation}`);
		allowAgain(text);
		return { kind: "formula", value: createFormulaRecord(text, record.from, record) };
	}
	return valueOverlayFromText(text, column, blankAsValue);
}

// allowAgain lets a formula typed in ask again what was declined or failed.
function allowAgain(text) {
	// About reading the whole table.
	allowScanQuestion(() => actions.renderVirtualRows(true));
	// Or about another worksheet's table, or rows of it that could not be read.
	const [totals, cells, stopped] = [allowSheetScanQuestion(), allowSheetCellReads(), letFormulaGoOn(text)];
	if (totals || cells || stopped) {
		state.formulaValueCache?.clear();
		queueMicrotask(() => actions.renderVirtualRows(true));
	}
}

function applyOverlay(key, overlay) {
	delete state.formulas[key];
	delete state.values[key];
	if (overlay?.kind === "formula") state.formulas[key] = overlay.value;
	if (overlay?.kind === "value") state.values[key] = overlay.value;
}

// growForCells makes a blank sheet large enough for the cells changed: a
// paste redone after the sheet was opened again may reach past its rows.
function growForCells(changes) {
	if (isBlankSheetSource(state.source)) actions.growBlankSheet(changes.map((change) => change.key));
}

// A content action may also carry format changes (a paste that brings formats),
// so one undo takes back both.
export function commitEditAction(label, changes, domain = "content", formatChanges = []) {
	// Every change to cells, formats and notes comes through here, so this is
	// where a protected worksheet refuses them.
	if (refuseEdit(protectedKind(domain))) return false;
	const effective = effectiveChanges(changes);
	// A cell typed over or cleared is no longer what was pasted from a cut list.
	const unmarked = domain !== "content" ? [] : effective.filter((change) => (state.formats?.[change.key]?.cutList || state.formats?.[change.key]?.partial) && !formatChanges.some((each) => each.key === change.key))
		.map(({ key }) => ({ key, previous: state.formats[key], next: { ...state.formats[key], cutList: undefined, partial: undefined } }));
	const formats = domain === "content" ? effectiveChanges([...formatChanges, ...unmarked]) : [];
	if (!effective.length && !formats.length) return false;
	growForCells([...effective, ...formats]);
	if (domain === "format") applyFormatChanges(state.formats, effective, "next");
	else if (domain === "note") applyNoteChanges(state.notes, effective, "next");
	else for (const change of effective) applyOverlay(change.key, change.next);
	if (formats.length) applyFormatChanges(state.formats, formats, "next");
	pushAction(state.editUndo, { label, domain, changes: effective, ...(formats.length ? { formatChanges: formats } : {}) });
	forgetTrace();
	state.editRedo = [];
	forgetWorkedOut(state.editUndo.at(-1));
	releaseSheetCells();
	logCellChange(state.editUndo.at(-1));
	return true;
}

// logCellChange records typing over a table's cells, or a note, in the Query
// history: which cells, under which sort, never what was typed. A blank sheet
// is all typing. Undone where its row is not shown, it is named as it was then.
function logCellChange(action, step = "", place = undefined) {
	if (!changeHooks.onChange || !["content", "note"].includes(action.domain) || !action.changes.length || isBlankSheetSource(state.source)) return;
	const where = place === undefined ? changedPlace(action) : place;
	const labelOf = (key) => state.availableColumns.find((column) => column.key === key)?.label || key;
	const found = Boolean(where?.from || where?.goTo);
	if (found) action.logged = { place: where.name, view: viewWords(state, labelOf) };
	const named = found || (where && !where.columns && action.logged) ? action.logged : { place: where?.name || "a pivot value" };
	noteChange(cellChange({ domain: action.domain, changes: action.changes, labelOf, step, ...named }));
}

function applyEditAction(action, property) {
	if (action.domain === "format") applyFormatChanges(state.formats, action.changes, property);
	else if (action.domain === "note") applyNoteChanges(state.notes, action.changes, property);
	else applyOverlayChanges(state.formulas, state.values, action.changes, property);
	if (action.formatChanges) applyFormatChanges(state.formats, action.formatChanges, property);
	forgetTrace();
	forgetWorkedOut(action);
	releaseSheetCells();
}

// forgetWorkedOut has the formulas that read the cells an action changed
// worked out again. A format or a note changes no value.
function forgetWorkedOut(action) {
	if (action.domain === "content") cellsEdited(action.changes.map((change) => change.key));
}

// changedPlace is where an action's cells are on this sheet: the block they
// fill (or, for scattered cells, the first of them) by row and column index,
// with its name to say ("E3", "E3:F9", "E3 and 4 more cells", "column E").
// Cells on a row that is not loaded give the reference to go to (`goTo`), and
// ones this sort or filter does not show give the name alone.
export function changedPlace(action) {
	const changes = [...(action.changes || []), ...(action.formatChanges || [])];
	if (!changes.length || !state.page?.rows.length || state.pivotResult) return null;
	const { rows } = traceLocator();
	const columns = new Map(state.page.columns.map((column, index) => [column.key, index]));
	const cells = new Map();
	const wholeColumns = new Set();
	for (const { key } of changes) {
		const at = key.lastIndexOf("\u001f");
		const column = columns.get(key.slice(at + 1));
		if (column === undefined) continue;
		const row = rows.get(key.slice(0, at));
		if (key.startsWith("\u001ecolumn\u001f")) wholeColumns.add(column);
		else if (row !== undefined) cells.set(`${row},${column}`, { row, column });
	}
	const range = (list) => ({ first: list.reduce((least, value) => Math.min(least, value), Infinity), last: list.reduce((most, value) => Math.max(most, value), -Infinity) });
	if (wholeColumns.size) {
		const { first, last } = range([...wholeColumns]);
		const runs = columnRuns([...wholeColumns]);
		// Columns selected apart: those between them were left alone.
		if (runs.length > 1) return { name: `columns ${areasText(runs.map(({ from, to }) => ({ startColumn: from, endColumn: to, from: 1, to: Infinity })), (index) => columnIndexToLetters(index)).replaceAll(/([A-Z]+):\1(?![A-Z])/g, "$1")}`, columns: { first, last }, runs };
		const letters = [first, last].map(columnIndexToLetters);
		return { name: first === last ? `column ${letters[0]}` : `columns ${letters.join(" to ")}`, columns: { first, last } };
	}
	if (!cells.size) {
		const where = noteLocation(changes[0].key);
		if (!where.globalRow) return { name: where.reason === "Its column is not shown" ? "a column not shown" : "a row not shown here" };
		const reference = `${columnIndexToLetters(where.column)}${where.globalRow}`;
		return { name: changes.length > 1 ? `${reference} and ${cellsText(changes.length - 1).replace(/^([\d,.]+) /, "$1 more ")}` : reference, goTo: reference };
	}
	const list = [...cells.values()];
	const down = range(list.map((cell) => cell.row));
	const across = range(list.map((cell) => cell.column));
	const nameOf = (row, column) => `${columnIndexToLetters(column)}${actions.globalRowNumber(row)}`;
	const count = new Set(changes.map((change) => change.key)).size;
	if ((down.last - down.first + 1) * (across.last - across.first + 1) === count && cells.size === count) {
		const [start, end] = [nameOf(down.first, across.first), nameOf(down.last, across.last)];
		return { name: start === end ? start : `${start}:${end}`, from: { row: down.first, column: across.first }, to: { row: down.last, column: across.last } };
	}
	const [cell] = list;
	return { name: `${nameOf(cell.row, cell.column)} and ${cellsText(count - 1).replace(/^([\d,.]+) /, "$1 more ")}`, from: cell, to: cell };
}

// showChangedPlace makes the cells undo or redo changed the selection, as a
// spreadsheet does, bringing them into view. The keyboard stays where it is.
function showChangedPlace(place) {
	if (!place) return;
	if (place.goTo) {
		Promise.resolve(actions.goToReference?.(place.goTo)).catch(() => {});
		return;
	}
	if (place.runs) state.selection = selectionOfAreas(place.runs.map(({ from, to }) => ({ from: 1, to: Infinity, startColumn: from, endColumn: to })));
	else if (place.columns) state.selection = { mode: "columns", anchorRow: state.page.rows.length - 1, anchorColumn: place.columns.last, focusRow: activeCell().row, focusColumn: place.columns.first };
	else if (place.from) state.selection = { mode: "cells", anchorRow: place.from.row, anchorColumn: place.from.column, focusRow: place.to.row, focusColumn: place.to.column };
	else return;
	renderSelection(!place.columns);
	if (place.columns) revealFocusColumn();
}

// takeStep applies a cell edit's undo ("previous") or redo ("next"), and says
// which cells it changed.
function takeStep(action, property, done) {
	growForCells([...(action.changes || []), ...(action.formatChanges || [])]);
	const place = changedPlace(action);
	actions.showToast(`${action.label} ${done}${place ? ` in ${place.name}` : ""}`, null);
	applyEditAction(action, property);
	logCellChange(action, property === "previous" ? "undone" : "redone", place);
	actions.persistWorkbook();
	actions.render();
	showChangedPlace(place);
}

// Steps put back whole by the feature they belong to: the colour rules, a
// chart deleted, a column restricted and the table's name.
const steps = {
	rules: (rules) => actions.restoreConditionalRules(rules),
	chart: (step) => actions.restoreChartStep(step),
	restriction: (step) => actions.restoreRestriction(step),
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

// onUndoKeydown is Ctrl+Z and Ctrl+Y outside the grid: in the header, the
// toolbar, a panel, or nowhere in particular. A text box keeps the keys for
// its typing, and a dialog over the page is not the sheet's.
const typedIn = "textarea, [contenteditable=''], [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='color'], [type='range'])";
export function onUndoKeydown(event) {
	if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.target?.closest?.(typedIn)) return;
	if (pageBlocked()) return;
	const key = event.key.toLowerCase();
	if (key !== "z" && (key !== "y" || event.shiftKey)) return;
	event.preventDefault();
	if (key === "y" || event.shiftKey) redoEdit();
	else undoEdit();
}

// saidWithRows is true for a sort, filter, search or calculated column taken
// back on a sheet of rows: "Undid the filter: Rows 1-21" is announced once they are read, so the
// message on screen is not read out as well. A pivot announces only itself.
const saidWithRows = (action) => ["query", "calculated"].includes(action.domain) && !isPivotActive(state.pivot);

// Steps that change cells: what is in them, their formats or their notes.
const cellDomains = new Set(["content", "format", "note"]);

// nothingToUndo says so, and where the last step was when another worksheet
// has one: each keeps its own steps, and the message's button takes that one back.
function nothingToUndo() {
	const others = (state.worksheets || []).filter((sheet) => sheet.id !== state.activeWorksheetId);
	const last = lastStepOf(others.map((sheet) => [sheet, connectedTableForWorksheet(sheet)?.runtime?.editUndo]));
	if (!last) {
		actions.showToast("Nothing to undo");
		return;
	}
	const { sheet, action } = last;
	actions.showToast(`Nothing to undo on this sheet. The last change was on ${sheet.name}: ${action.label}`, { label: "Undo it", run: () => {
		if (!state.worksheets.includes(sheet)) return;
		actions.switchWorksheet(sheet.id);
		undoAction(action);
	} });
}

export function undoEdit() {
	const action = state.editUndo.at(-1);
	if (!action) {
		nothingToUndo();
		return;
	}
	if (refusesAction(action)) return;
	state.editUndo.pop();
	state.editRedo.push(action);
	if (cellDomains.has(action.domain)) {
		takeStep(action, "previous", "undone");
		return;
	}
	actions.showToast(`${action.label} undone`, null, { quiet: saidWithRows(action) });
	if (action.domain === "query") {
		restoreFollowing(action, true);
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
	steps[action.domain]?.(action.previous);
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
	if (cellDomains.has(action.domain)) {
		takeStep(action, "next", "restored");
		return;
	}
	actions.showToast(`${action.label} ${steps[action.domain] ? "redone" : "restored"}`, null, { quiet: saidWithRows(action) });
	if (action.domain === "query") {
		restoreFollowing(action, false);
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
	steps[action.domain]?.(action.next);
}

// restoreSelectionValues takes away what was typed over the selected cells,
// so each shows Snowflake's value again; one undo puts the typing back.
export function restoreSelectionValues() {
	if (!state.page?.rows.length || refuseEdit("content")) return false;
	if (loadSelectionFirst("Restore Snowflake values", restoreSelectionValues)) return false;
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
	if (loadSelectionFirst(label === "Cut range" ? "Cut" : "Delete", () => clearSelectionOverlays(label))) return;
	const blank = isBlankSheetSource(state.source);
	const all = selectedCells();
	// Of a blank sheet only the cells with something in them change.
	const cells = blank ? all.filter(({ row, column }) => overlayForCell(row, column)) : all;
	if (cells.length > maximumRangeEditCells) {
		actions.showToast(`${label === "Cut range" ? "Cutting" : "Clearing"} is limited to ${number.format(maximumRangeEditCells)} cells at a time`);
		return false;
	}
	const changes = cells.map(({ row, column }) => ({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next: blank ? null : { kind: "value", value: "" } }));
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
