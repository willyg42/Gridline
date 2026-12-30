// Pointing at cells for the formula being typed, with the arrow keys and the
// mouse (the rules are in point-mode.js). The formula bar keeps the keyboard
// while cells are clicked. Clicking another worksheet's tab goes there with
// the formula held (state.heldFormula): its cells are written with that
// worksheet's name, and Enter goes back and puts the formula in the cell it
// was begun in. A click where no reference can go finishes the formula, or
// keeps it in the bar, with what is wrong, when it cannot be used.
import { actions } from "./actions.js";
import { announce } from "./announce.js";
import { calculatedFormulaForCell, formulaForCell, getCellValue } from "./cell-values.js";
import { commitFormulaInput, formulaProblem } from "./cell-edits.js";
import { elements } from "./elements.js";
import { closeFormulaAssistant, renderFormulaAssistant } from "./formula-assistant.js";
import { booleanText } from "./format.js";
import { refreshFormulaHighlight } from "./formula-highlight.js";
import { activeCell, activeCellAway } from "./grid-selection.js";
import { markPivotPointed, pivotPlaceOf, pivotShown } from "./pivot-selection.js";
import { clickSpot, cyclePointed, nameAt, pointAt, pointStep, stillPointing } from "./point-mode.js";
import { paintPointed, setPointedArea } from "./point-outline.js";
import { activeRowNumber } from "./selection.js";
import { addsToSelection, opensMenu } from "./selection-areas.js";
import { findWorksheet } from "./sheet-references.js";
import { sheetPrefix } from "./sheet-rename.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { connectedTableForWorksheet } from "./globals.js";

// The reference last written by pointing, with the field it is in.
let pointing = null;
// Dragging from a cell or a heading stretches the reference.
let dragging = "";
// The last press in the grid, or on a tab, was used here: the click, the
// double-click and the menu that follow it are not the grid's or the tab's.
let pressUsed = false;
let switching = false;
// The suggestions and the help under the bar cover cells: they make way for a
// mouse that goes to point at one, until something is typed again.
let helpAside = false;
// A cell was clicked for this formula: the mouse is there for the cells, so
// the help gives way under it too.
let byMouse = false;

const caretOf = (field) => ({
	text: field.value,
	caret: field.selectionStart ?? field.value.length,
	selectionEnd: field.selectionEnd ?? field.value.length,
	pointing: pointing?.field === field ? pointing : null,
});

// typedFormula says a formula is being typed in the bar.
const typedFormula = () => document.activeElement === elements.formula && !elements.formula.readOnly && elements.formula.value.startsWith("=");

const originCell = () => ({ row: activeRowNumber(state.selection, state.pageRowNumbers), column: activeCell().column });

// prefixHere leads a reference with this worksheet's name when the formula
// belongs to another.
const prefixHere = () => (state.heldFormula && state.heldFormula.sheetId !== state.activeWorksheetId ? `${sheetPrefix(state.worksheets.find((sheet) => sheet.id === state.activeWorksheetId)?.name || "")}!` : "");

function paintOutline() {
	if (pivotShown()) markPivotPointed();
	else paintPointed();
}

// endPointing takes the outline away: the next click or arrow starts anew.
export function endPointing() {
	dragging = "";
	if (!pointing) return;
	pointing = null;
	setPointedArea(null);
	paintOutline();
}

function outline({ kind, anchor, focus }) {
	const whole = kind === "column";
	setPointedArea({
		sheetId: state.activeWorksheetId, kind,
		top: whole ? 1 : Math.min(anchor.row, focus.row), bottom: whole ? Infinity : Math.max(anchor.row, focus.row),
		left: Math.min(anchor.column, focus.column), right: Math.max(anchor.column, focus.column),
	});
	paintOutline();
}

// write puts a step's text in its field and shows and says what it points at.
function write(field, step, area = step.pointing) {
	field.value = step.text;
	field.setSelectionRange(step.caret, step.caret);
	if (field === elements.formula) {
		state.formulaEditing = true;
		field.removeAttribute?.("aria-invalid");
		if (helpAside) closeFormulaAssistant(field, elements.cellFormulaAssistant);
		else renderFormulaAssistant(field, elements.cellFormulaAssistant, "cell");
	} else field.dispatchEvent(new Event("input", { bubbles: true }));
	pointing = { ...step.pointing, field };
	if (area.anchor) outline(area);
	refreshFormulaHighlight();
	// A long formula shows the reference just written, not its start.
	if (field.scrollWidth > field.clientWidth && step.caret === field.value.length) field.scrollLeft = field.scrollWidth;
	announce(`Pointing at ${step.pointing.reference}`);
	return true;
}

// pointWithArrow writes the cell an arrow points at into the formula being
// typed. Reports whether it did; elsewhere in the text the arrows move the caret.
export function pointWithArrow(event) {
	if (event.ctrlKey || event.metaKey || event.altKey || state.pivotResult || !state.page?.rows.length || !state.selection) return false;
	const field = elements.formula;
	const at = caretOf(field);
	if (!stillPointing(at) && activeCellAway()) return false;
	const step = pointStep({
		...at,
		key: event.key,
		shiftKey: event.shiftKey,
		origin: originCell(),
		bounds: { first: actions.globalRowNumber(0), last: actions.globalRowNumber(state.page.rows.length - 1), columns: state.page.columns.length },
		prefix: prefixHere(),
	});
	if (!step) return false;
	event.preventDefault();
	helpAside = false;
	write(field, step);
	const { focus } = step.pointing;
	document.querySelector(`#gridBody td[data-row="${(state.pageRowNumbers || []).indexOf(focus.row)}"][data-column="${focus.column}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	return true;
}

// cycleWithF4 steps the reference just pointed at through its $ forms. False
// when the caret is not on one, for F4 to step the one it is in.
export function cycleWithF4() {
	const at = caretOf(elements.formula);
	if (!stillPointing(at)) return false;
	const step = cyclePointed(at);
	return Boolean(step) && write(elements.formula, step);
}

// placeOf is what was pressed: a cell, a column's heading, a row's number, or
// null for a place with no cells.
function placeOf(target) {
	if (pivotShown()) return pivotPlaceOf(target);
	const cell = target?.closest?.("td, th");
	if (!cell) return null;
	if (cell.dataset.rowHeader !== undefined) return { kind: "row" };
	if (cell.dataset.column === undefined) return null;
	const column = Number(cell.dataset.column);
	if (cell.dataset.row === undefined) return { kind: "column", column };
	return { kind: "cell", row: actions.globalRowNumber(Number(cell.dataset.row)), column };
}

function use(event) {
	event.preventDefault();
	event.stopImmediatePropagation();
	pressUsed = true;
}

// columnName is how a calculated column's formula names a column of the
// grid, or "" for one that it cannot read.
function columnName(index) {
	const shown = state.page?.columns?.[index];
	const column = state.availableColumns.find((each) => each.key === shown?.key);
	if (!column) return "";
	const label = column.label || column.key;
	const same = (each) => String(each.label || each.key).toLowerCase() === label.toLowerCase();
	return `[${label.includes("]") || state.availableColumns.filter(same).length > 1 ? column.key : label}]`;
}

// inColumnFormula says the field holds a calculated column's formula: its
// settings beside the grid, or the bar on one of its cells with a name in it.
function inColumnFormula(field) {
	if (field === elements.calculatedColumnFormula) return true;
	if (state.heldFormula || !/\[[^\]]+\]/.test(field.value)) return false;
	const { row, column } = activeCell();
	return Boolean(calculatedFormulaForCell(row, column));
}

function pointWithMouse(field, place, event) {
	const add = addsToSelection(event);
	if (inColumnFormula(field)) {
		const name = place.column === undefined || state.pivotResult ? "" : columnName(place.column);
		const step = name && nameAt({ ...caretOf(field), name, add });
		if (step) write(field, step, { kind: "column", anchor: place, focus: place });
		return;
	}
	if (place.kind === "row") {
		showToast("A formula can't read a whole row. Click a cell, or drag across the cells it should read");
		return;
	}
	const step = pointAt({ ...caretOf(field), place, kind: place.kind, extend: event.shiftKey, add, origin: pivotShown() ? place : originCell(), prefix: prefixHere() });
	if (!step || !write(field, step)) return;
	dragging = place.kind;
	byMouse = true;
}

// typedInBar says the bar holds something typed for the active cell: not
// only its own contents, opened with F2 or a double-click.
function typedInBar() {
	if (document.activeElement !== elements.formula || elements.formula.readOnly || !state.formulaEditing) return false;
	if (activeCellAway()) return true;
	const { row, column } = activeCell();
	const value = getCellValue(row, column);
	return elements.formula.value !== (formulaForCell(row, column)?.expression || calculatedFormulaForCell(row, column) || (value === null || value === undefined ? "" : booleanText(value)));
}

// refused reports the problem of what is in the bar, which keeps the
// keyboard and the text. False when there is none.
function refused() {
	return Boolean(formulaProblem()) && commitFormulaInput({ keepOnError: true }) === false;
}

// finishThenPress enters what is typed, then gives the press to the grid. The
// cells are redrawn by it, so the press goes to the one now in that place.
function finishThenPress(event, menu) {
	const cell = event.target.closest?.("td, th");
	const { row, column, rowHeader } = cell?.dataset || {};
	const place = rowHeader !== undefined ? `#gridBody [data-row-header="${rowHeader}"]` : column === undefined ? "" : row === undefined ? `#gridHead th[data-column="${column}"]` : `#gridBody td[data-row="${row}"][data-column="${column}"]`;
	const done = commitFormulaInput({ keepOnError: true });
	if (done === false || done === "column") {
		use(event);
		return;
	}
	elements.grid.focus({ preventScroll: true });
	const target = place && !menu && !event.target.isConnected ? document.querySelector(place) : null;
	if (!target) return;
	use(event);
	pressUsed = false;
	target.dispatchEvent(new MouseEvent("mousedown", event));
}

function onGridPress(event) {
	pressUsed = false;
	dragging = "";
	const field = document.activeElement;
	const inBar = typedFormula() || typedInBar();
	if (!inBar && field !== elements.calculatedColumnFormula) return;
	// The scroll bars only scroll, and leave the keyboard in the field.
	const box = elements.grid.getBoundingClientRect();
	if (event.target === elements.grid && (event.clientX - box.left > elements.grid.clientWidth || event.clientY - box.top > elements.grid.clientHeight)) {
		event.preventDefault();
		return;
	}
	const control = event.target.closest?.("button, input, select, a, .column-resizer");
	if (control && !control.classList.contains("column-select-handle")) return;
	const menu = event.button !== 0 || opensMenu(event);
	if (!menu && clickSpot(caretOf(field))) {
		use(event);
		const place = placeOf(event.target);
		if (place) pointWithMouse(field, place, event);
		return;
	}
	if (!state.heldFormula && !typedInBar()) return;
	if (state.heldFormula) {
		use(event);
		finishHeldFormula();
	} else if (activeCellAway()) {
		// The grid goes back to the formula's cell first, to put it in there.
		use(event);
		if (commitFormulaInput({ keepOnError: true }) !== false) elements.grid.focus({ preventScroll: true });
	} else finishThenPress(event, menu);
}

function onGridMove(event) {
	if (!dragging) return;
	if (event.buttons === 0) {
		dragging = "";
		return;
	}
	const place = placeOf(event.target);
	const field = elements.formula;
	const at = caretOf(field);
	if (place?.kind !== dragging || !stillPointing(at)) return;
	const { focus } = pointing;
	if (focus.column === place.column && focus.row === place.row) return;
	const step = pointAt({ ...at, place, kind: place.kind, extend: true, prefix: prefixHere() });
	if (step) write(field, step);
}

// Moved by hand: a redraw under a still mouse also reports a move.
function onGridHover(event) {
	if (elements.cellFormulaAssistant.hidden || !(event.movementX || event.movementY) || !typedFormula() || !clickSpot(caretOf(elements.formula))) return;
	helpAside = true;
	closeFormulaAssistant(elements.formula, elements.cellFormulaAssistant);
}

const swallow = (event) => {
	if (!pressUsed) return;
	event.preventDefault();
	event.stopImmediatePropagation();
};

// goToSheet opens a worksheet with the formula held, to point at its cells,
// or goes back to the formula's own.
function goToSheet(id) {
	if (id === state.activeWorksheetId) return;
	const home = state.heldFormula?.sheetId || state.activeWorksheetId;
	if (id === home) {
		returnToFormula();
		return;
	}
	const sheet = state.worksheets.find((each) => each.id === id);
	if (!sheet) return;
	if (!connectedTableForWorksheet(sheet)?.source) {
		showToast(`${sheet.name} has no cells to point at yet. The formula is still in the formula bar`);
		return;
	}
	if (findWorksheet(state.worksheets, sheet.name) !== sheet) {
		showToast(`Two worksheets are named ${sheet.name}, so a formula reads the first of them. Rename one to point at this one`);
		return;
	}
	state.heldFormula = { sheetId: home };
	keepTyping(() => actions.switchWorksheet(id));
	// The list left open would lie over the cells about to be clicked.
	renderFormulaAssistant(elements.formula, elements.cellFormulaAssistant, "cell");
}

// keepTyping runs a change of worksheet with the formula, its caret and the
// keyboard left in the bar, unless the bar has just lost the keyboard.
function keepTyping(change, { focus = true } = {}) {
	const field = elements.formula;
	const { text, caret, selectionEnd } = caretOf(field);
	switching = true;
	try {
		change();
	} finally {
		field.value = text;
		if (focus && document.activeElement !== field) field.focus({ preventScroll: true });
		field.setSelectionRange(caret, selectionEnd);
		switching = false;
	}
	field.classList.add("has-formula");
	field.readOnly = false;
	state.formulaEditing = true;
	refreshFormulaHighlight();
}

// returnToFormula goes back to the worksheet a held formula was begun on,
// with the formula in the bar as it was typed. True when there was one.
export function returnToFormula(options) {
	const held = state.heldFormula;
	if (!held) return false;
	// The worksheet may be gone; its formula has nowhere to go then.
	const home = state.worksheets.some((sheet) => sheet.id === held.sheetId);
	keepTyping(() => {
		state.heldFormula = null;
		if (home) actions.switchWorksheet(held.sheetId);
	}, options);
	if (!home || !state.page?.rows.length) showToast(`The formula was not entered, because its worksheet could not be shown: ${elements.formula.value}`);
	return home;
}

// finishHeldFormula goes back and enters the formula there. False when it
// could not be used and is still in the bar.
function finishHeldFormula(options) {
	if (!returnToFormula(options)) return true;
	endPointing();
	const done = commitFormulaInput({ keepOnError: true }) !== false;
	if (done && document.activeElement === elements.formula) elements.grid.focus({ preventScroll: true });
	return done;
}

// leaveHeldFormula is the bar losing the keyboard while another worksheet is
// shown: the formula is entered where it belongs. True when that was so. Only
// the window losing the keyboard, or the change of worksheet itself, leaves
// the formula as it is.
export function leaveHeldFormula() {
	if (switching) return true;
	if (!state.heldFormula) return false;
	if (document.activeElement !== elements.formula) finishHeldFormula({ focus: false });
	return true;
}

function onTabPress(event) {
	pressUsed = false;
	const tab = event.target.closest?.('[role="tab"]');
	if (!tab || !(typedFormula() || typedInBar())) return;
	const id = tab.dataset.worksheetId;
	const menu = event.button !== 0 || opensMenu(event);
	if (!menu && clickSpot(caretOf(elements.formula))) {
		use(event);
		goToSheet(id);
		return;
	}
	if (!state.heldFormula && !typedInBar()) return;
	if (state.heldFormula) {
		use(event);
		if (finishHeldFormula() && !menu) actions.switchWorksheet(id);
	} else if (activeCellAway()) {
		use(event);
		if (commitFormulaInput({ keepOnError: true }) !== false) elements.grid.focus({ preventScroll: true });
	} else if (refused()) use(event);
}

export function registerPointing() {
	// Before the grid's own handlers, and its headings', which are inside it.
	elements.grid.addEventListener("mousedown", onGridPress, true);
	elements.grid.addEventListener("mouseover", onGridMove, true);
	elements.grid.addEventListener("mousemove", onGridHover, { passive: true });
	elements.sheetTabs?.addEventListener("mousedown", onTabPress, true);
	elements.formula.addEventListener("input", () => { helpAside = false; });
	elements.formula.addEventListener("focus", () => { helpAside = false; byMouse = false; });
	elements.cellFormulaAssistant?.addEventListener("mousemove", (event) => { if (byMouse) onGridHover(event); }, { passive: true });
	// A press on the help under the bar is not the end of the formula.
	elements.cellFormulaAssistant?.addEventListener("mousedown", (event) => { if (!event.target.closest("a")) event.preventDefault(); });
	for (const type of ["click", "dblclick", "contextmenu"]) {
		elements.grid.addEventListener(type, swallow, true);
		// A tab pressed from the keyboard, with no pointer, is its own.
		elements.sheetTabs?.addEventListener(type, (event) => { if (event.detail || type === "contextmenu") swallow(event); }, true);
	}
	document.addEventListener("mouseup", () => { dragging = ""; });
	// A menu or a click asked for with the keyboard is not the press's.
	document.addEventListener("keydown", () => { pressUsed = false; }, true);
	// The caret moved off the reference, or the field left: it is no longer pointed at.
	for (const field of [elements.formula, elements.calculatedColumnFormula]) {
		for (const type of ["keyup", "click", "input", "blur"]) field?.addEventListener(type, () => { if (!switching && pointing?.field === field && (type === "input" || (type === "blur" && document.activeElement !== field) || !stillPointing(caretOf(field)))) endPointing(); });
	}
}
