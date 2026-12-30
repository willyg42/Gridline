// Input handlers for the controls around the grid: search, paging buttons, the
// reference box and Go To dialog, page size, connected table name, number
// formatting buttons, the formula bar, and global shortcuts.
import { closeFileMenu } from "./file-menu.js";
import { elements } from "./elements.js";
import { moveToRegion } from "./regions.js";
import { cycleReference } from "./globals.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { showToast } from "./toast.js";
import { activeConnectedTable } from "./workbook-access.js";
import { actions } from "./actions.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { persistWorkbook } from "./workbook-persistence.js";
import { editHistoryLimit, mergeLatest, pushAction } from "./edit-history.js";
import { closeColumnsPanel, columnsPanelOpener } from "./columns-panel.js";
import { closeFilterPanel, filterPanelOpener } from "./filters-panel.js";
import { closeColumnStats } from "./column-stats.js";
import { closeConditionalFormatPanel } from "./conditional-format.js";
import { closeOtherPanels, escapeClosesList, pageBlocked } from "./panels.js";
import { columnFormulaTyped, commitFormulaInput, commitFormulaToSelection, onUndoKeydown } from "./cell-edits.js";
import { moveSelection } from "./grid-events.js";
import { closeFormulaAssistant, handleFormulaAssistantKey, overrideDiagnostic, renderFormulaAssistant } from "./formula-assistant.js";
import { pointStep } from "./point-mode.js";
import { announce } from "./announce.js";
import { activeCell, activeCellAway, currentSelectionReference, nameBoxReference, renderSelection } from "./grid-selection.js";
import { adjustSelectionDecimals, applyFormatCode, chooseNumberFormat, clearSelectionFormatting, applySelectionFormat } from "./format-toolbar.js";
import { resetPaging } from "./page-loading.js";
import { countOrStop } from "./row-count.js";
import { showFindBar } from "./find-bar.js";
import {
	cancelJump, goToReference, navigateLocationHistory, navigateToNextPage, navigateToPreviousPage, showGoToDialog,
} from "./navigation.js";
import { goToColumns, nameBoxEntry, registerNameManager, showNameManager } from "./name-manager.js";
import { registerTextToColumns } from "./text-to-columns.js";
import { registerFillByExample } from "./fill-by-example.js";
import { registerPrint } from "./print.js";
import { registerProtection } from "./protection.js";
import { registerCellNotes } from "./cell-notes.js";
import { goToPivotReference, pivotReference, pivotShown } from "./pivot-selection.js";
import { registerPasteSpecial } from "./paste-special.js";
import { registerValidation } from "./validation.js";
import { registerGoToSpecial } from "./go-to-special.js";
import { nameGrid } from "./grid-a11y.js";
import { sheetStep } from "./sheet-tab-keys.js";
import { updatePivotNow } from "./pivot-panel.js";
import { isPivotActive } from "./worksheet-state.js";

let searchTimer;

export function onSearchInput() {
	clearTimeout(searchTimer);
	searchTimer = setTimeout(() => {
		state.search = elements.search.value.trim();
		resetPaging(state.search ? `Searching for “${state.search}”…` : "Clearing search…");
	}, 300);
}

export async function onReferenceKeydown(event) {
	if (event.key === "Enter") {
		event.preventDefault();
		try {
			await nameBoxEntry(elements.reference.value);
		} catch (error) {
			showToast(error.message);
			elements.reference.focus();
			elements.reference.select();
		}
	}
	if (event.key === "Escape") {
		elements.reference.value = pivotReference() ?? nameBoxReference();
		elements.grid.focus({ preventScroll: true });
	}
}

export async function onGoToSubmit(event) {
	event.preventDefault();
	elements.goToHint.classList.remove("error");
	elements.goToInput.ariaInvalid = "false";
	try {
		if (pivotShown()) goToPivotReference(elements.goToInput.value);
		else if (!(await goToColumns(elements.goToInput.value))) await goToReference(elements.goToInput.value);
		elements.goToDialog.close();
		// Closing gives the keyboard back to where Ctrl+G was pressed (a panel's
		// button): the place gone to is in the grid, so the arrows go there.
		elements.grid.focus({ preventScroll: true });
	} catch (error) {
		elements.goToHint.textContent = error.message;
		elements.goToHint.classList.add("error");
		// The reference is marked wrong, and the hint it is described by
		// says why, so a screen reader hears both on the field.
		elements.goToInput.ariaInvalid = "true";
		elements.goToInput.focus();
		elements.goToInput.select();
	}
}

export function onPageSizeChange() {
	state.pageSize = Number(elements.pageSize.value);
	resetPaging(`Loading ${number.format(state.pageSize)} rows…`);
}

export function onConnectedTableRename() {
	const table = activeConnectedTable();
	const nextName = elements.connectedTableName.value.trim();
	if (!table) return;
	if (!nextName) {
		elements.connectedTableName.value = table.name;
		return;
	}
	// A blank sheet's heading is its worksheet's name: renaming one renames both.
	if (isBlankSheetSource(table.source)) {
		actions.renameActiveWorksheet(nextName);
		return;
	}
	if (nextName === table.name) return;
	pushAction(state.editUndo, { label: "Rename table", domain: "tableName", previous: table.name, next: nextName }, editHistoryLimit);
	state.editRedo = [];
	restoreTableName(nextName);
	showToast(`Renamed connected table to ${nextName}`);
}

// restoreTableName gives the connected table a name: a rename, or its Undo
// and Redo.
export function restoreTableName(name) {
	const table = activeConnectedTable();
	if (!table) return;
	table.name = name;
	elements.connectedTableName.value = name;
	elements.connectedTableName.closest?.("h1")?.setAttribute("aria-label", name);
	nameGrid(name);
	persistWorkbook();
}

export function onConnectedTableNameKeydown(event) {
	// Both leave the box for the grid, as the name box and the formula bar do,
	// so Ctrl+Z there takes the new name back; leaving the box renames.
	if (event.key === "Enter") {
		event.preventDefault();
		elements.grid.focus({ preventScroll: true });
	}
	if (event.key === "Escape") {
		event.preventDefault();
		elements.connectedTableName.value = activeConnectedTable()?.name || "";
		elements.grid.focus({ preventScroll: true });
	}
}

export function onConnectedTableFrameMouseDown() {
	elements.connectedTableFrame.classList.add("selected");
	elements.connectedTableFrame.setAttribute("aria-selected", "true");
}

// assistCell shows the help for the formula in the bar. A calculated column's
// own formula is not the one cell's, so it says what Enter does with it.
function assistCell() {
	renderFormulaAssistant(elements.formula, elements.cellFormulaAssistant, "cell");
	if (!state.page?.rows.length || state.pivotResult) return;
	const { row, column } = activeCell();
	const typed = columnFormulaTyped(elements.formula.value.trim(), row, column);
	const label = state.page.columns[column]?.label;
	if (typed) overrideDiagnostic(elements.cellFormulaAssistant, { state: "ready", message: typed === "same" ? `The formula of every row of ${label}. Change it to change the whole column.` : `Enter opens the settings of ${label}, to change this formula in every row.` });
}

export function onFormulaInput() {
	// Typing ends pointing: the arrows move the caret again.
	pointing = null;
	// A refused formula being corrected is no longer marked invalid.
	elements.formula.removeAttribute?.("aria-invalid");
	state.formulaEditing = true;
	assistCell();
}

// The reference the arrow keys last wrote into the formula (point mode).
let pointing = null;

// pointWithArrow writes the cell an arrow points at into the formula being
// typed, as a spreadsheet's point mode does (see point-mode.js). Reports
// whether it did; elsewhere in the text the arrows move the caret.
function pointWithArrow(event) {
	if (event.ctrlKey || event.metaKey || event.altKey || state.pivotResult || !state.page?.rows.length || !state.selection || activeCellAway()) return false;
	const field = elements.formula;
	const step = pointStep({
		text: field.value,
		caret: field.selectionStart ?? field.value.length,
		selectionEnd: field.selectionEnd ?? field.value.length,
		key: event.key,
		shiftKey: event.shiftKey,
		pointing,
		origin: activeCell(),
		bounds: { rows: state.page.rows.length, columns: state.page.columns.length },
		rowNumber: (row) => actions.globalRowNumber(row),
	});
	if (!step) return false;
	event.preventDefault();
	field.value = step.text;
	field.setSelectionRange(step.caret, step.caret);
	pointing = step.pointing;
	state.formulaEditing = true;
	renderFormulaAssistant(field, elements.cellFormulaAssistant, "cell");
	document.querySelector(`#gridBody td[data-row="${step.pointing.focus.row}"][data-column="${step.pointing.focus.column}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	announce(`Pointing at ${step.pointing.reference}`);
	return true;
}

// What the bar showed when it took focus: with the same text and nothing
// typed, Tab and Enter only move on (see onFormulaKeydown).
let shownOnFocus = null;
const untouched = () => !state.formulaEditing && elements.formula.value === shownOnFocus;

export function onFormulaFocus() {
	pointing = null;
	shownOnFocus = elements.formula.value;
	assistCell();
}

export function onFormulaKeydown(event) {
	// Where a reference can go (after =, an operator, ( or a comma) there is no
	// word for a suggestion to finish, so the arrows point at cells, as in a
	// spreadsheet; after a partial name (=SU) they move through the suggestions.
	if (pointWithArrow(event)) return;
	if (handleFormulaAssistantKey(event, elements.formula, { escapeLeavesHelp: true })) return;
	// F4 steps the reference at the caret through A1, $A$1, A$1 and $A1.
	if (event.key === "F4" && !event.ctrlKey && !event.metaKey && !event.altKey) {
		event.preventDefault();
		const cycled = cycleReference(elements.formula.value, elements.formula.selectionStart ?? 0);
		if (cycled) {
			elements.formula.value = cycled.text;
			elements.formula.setSelectionRange(cycled.start, cycled.end);
			onFormulaInput();
		}
		return;
	}
	// Ctrl+Enter puts the entry into every selected cell and keeps the selection.
	if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey) {
		event.preventDefault();
		if ([false, "column"].includes(commitFormulaToSelection())) return;
		elements.grid.focus({ preventScroll: true });
		renderSelection(false);
		return;
	}
	// Tab through a bar nothing was typed in is only moving focus: Tab goes
	// on to the grid and Shift+Tab back to the name box, with no edit made and
	// the active cell where it was.
	if (event.key === "Tab" && untouched() && !event.ctrlKey && !event.metaKey && !event.altKey) {
		if (event.shiftKey) return;
		event.preventDefault();
		elements.grid.focus({ preventScroll: true });
		return;
	}
	// Enter and Tab finish the edit and move on, as they do on the grid.
	const movement = { Enter: [event.shiftKey ? -1 : 1, 0], Tab: [0, event.shiftKey ? -1 : 1] }[event.key];
	if (movement) {
		event.preventDefault();
		// Enter with nothing typed moves on without writing the value back.
		if (untouched()) {
			elements.grid.focus({ preventScroll: true });
			moveSelection(movement, false, event.key);
			return;
		}
		const committed = commitFormulaInput({ keepOnError: true });
		if (committed === "column" || (committed === false && state.formulaEditing)) return;
		elements.grid.focus({ preventScroll: true });
		if (committed) moveSelection(movement, false, event.key);
	}
	if (event.key === "Escape") {
		event.preventDefault();
		state.formulaEditing = false;
		renderSelection(false);
		elements.grid.focus({ preventScroll: true });
	}
}

export function onFormulaBlur() {
	closeFormulaAssistant(elements.formula, elements.cellFormulaAssistant);
	if (state.formulaEditing) commitFormulaInput();
}

// closePanelsOnEscape closes the open side panels. When keyboard focus was inside
// one, it goes back to the button that opened it (or the grid), not to a control
// that is no longer on screen.
function closePanelsOnEscape(event) {
	// Escape on an open dropdown closes the dropdown, not the panel it sits in.
	if (escapeClosesList(event)) return;
	// A question over the page ("Read the whole table?") takes Escape for
	// itself: the panel it was asked from stays, with what was typed in it.
	if (pageBlocked()) return;
	// The File menu, when open, is what Escape closes first.
	if (elements.fileMenu?.open) {
		closeFileMenu({ focusButton: true });
		return;
	}
	const panels = [
		[elements.filterPanel, closeFilterPanel, filterPanelOpener()],
		[elements.columnsPanel, closeColumnsPanel, columnsPanelOpener()],
		[elements.columnStatsPanel, closeColumnStats, elements.grid],
		[elements.conditionalFormatPanel, closeConditionalFormatPanel, elements.grid],
	];
	let refocus = null;
	for (const [panel, close, opener] of panels) {
		if (panel?.hidden !== false) continue;
		if (panel.contains?.(document.activeElement)) refocus = opener;
		close();
	}
	// The pivot panel and the docked panels (Query history and the like) close
	// too, wherever focus is, unless something inside used Escape first (a menu,
	// the formula suggestions).
	const blocked = event?.defaultPrevented;
	const openDocked = [...(document.querySelectorAll?.("dialog[open]") || [])].filter((dialog) => !dialog.matches?.(":modal"));
	const pivotOpen = elements.pivotPanel?.hidden === false;
	if (!blocked && (pivotOpen || openDocked.length)) {
		// From inside the pivot panel, to the pivot it built, so Ctrl+End and
		// the arrows work there at once; with no pivot built yet, back to the
		// Pivot button that opened it.
		if (elements.pivotPanel?.contains?.(document.activeElement)) refocus = state.pivotResult && elements.pivotBanner?.hidden === false ? elements.grid : elements.pivotButton;
		else if (openDocked.some((dialog) => dialog.contains?.(document.activeElement))) refocus = elements.grid;
		closeOtherPanels("");
	}
	refocus?.focus({ preventScroll: true });
}

// onRefreshClick reads the result again from a new query session and puts the
// selection back where it was, so refreshing deep in a table does not send the
// person back to row 1. A row that no longer exists lands on the last one.
// On a pivot that waits for Update (its search or filters changed on a large
// table), refreshing is asking for it too, unless the refresh was automatic.
export async function onRefreshClick({
	automatic = false,
	updatePivot = () => actions.loadPivot({ fresh: true }),
	reset = () => resetPaging("Refreshing query result…", { clearCache: true }),
	current = currentSelectionReference,
	goTo = (place) => goToReference(place, { recordHistory: false }),
} = {}) {
	const place = state.page?.rows.length ? current() : "";
	const { others } = state.selection || {};
	const kept = place && others ? { sheet: state.activeWorksheetId, others, selection: JSON.stringify([state.selection.mode, place]) } : null;
	await reset();
	// The other areas selected stay too, by their rows and columns.
	const again = () => {
		if (!kept || kept.sheet !== state.activeWorksheetId || state.selection.others || JSON.stringify([state.selection.mode, current()]) !== kept.selection) return;
		state.selection.others = kept.others;
		renderSelection(false);
	};
	if (!automatic && ["outdated", "unheld"].includes(state.pivotStatus) && isPivotActive(state.pivot)) await updatePivot();
	if (!place || !state.page?.rows.length || state.connectedTableError) return;
	if (place === current()) return again();
	try {
		await goTo(place);
		again();
	} catch {
		// The new result no longer has that place; stay at the top.
	}
}

export function onDocumentKeydown(event) {
	if (event.key === "Escape") closePanelsOnEscape(event);
	const plainChord = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
	if (plainChord && event.key.toLowerCase() === "k") {
		event.preventDefault();
		elements.search.focus();
	}
	if (plainChord && event.key.toLowerCase() === "f" && showFindBar()) {
		event.preventDefault();
	}
	if (plainChord && event.key.toLowerCase() === "g") {
		event.preventDefault();
		showGoToDialog();
	}
	if (plainChord && event.key === "F3") {
		event.preventDefault();
		showNameManager();
	}
	// Ctrl+Page Down and Up open the next and the previous worksheet; typing
	// in a field or a dialog keeps the keys for itself. The toolbar's and the
	// status bar's dropdowns have no use for them.
	const sheetMove = sheetStep(event);
	const dropdown = event.target?.closest?.("select");
	if (sheetMove && !event.target?.closest?.("input, textarea, dialog") && (!dropdown || dropdown.closest(".toolbar, .sheet-footer"))) {
		event.preventDefault();
		actions.openAdjacentSheet(sheetMove);
	}
	// Alt+F5 updates the pivot, or on a table reads its data again.
	if (event.key === "F5" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
		event.preventDefault();
		if (!pageBlocked()) updateNow();
	}
	// F6 and Shift+F6 go between the toolbar, formula bar, grid, side panel,
	// sheet tabs and status bar.
	if (event.key === "F6" && !event.ctrlKey && !event.metaKey && !event.altKey) {
		event.preventDefault();
		moveToRegion(event.shiftKey);
	}
}

// updateNow is Alt+F5: the pivot built again (with the Pivot panel's changes,
// when it is open), or a table's rows read again.
export function updateNow() {
	if (!updatePivotNow()) elements.refresh.click();
}

// searchShortcutLabel is the key hint for focusing the search box: Command on
// Apple platforms, Control elsewhere.
export function searchShortcutLabel(platform) {
	return /mac|iphone|ipad/i.test(String(platform || "")) ? "⌘ K" : "Ctrl K";
}

// onSearchKeydown: Escape in a search box with text clears it (the browser
// does, as a search box does); Escape in an empty one goes back to the grid.
export function onSearchKeydown(event) {
	if (event.key !== "Escape" || elements.search.value) return;
	event.preventDefault();
	elements.grid.focus({ preventScroll: true });
}

export function registerToolbarEvents() {
	elements.searchShortcut.textContent = searchShortcutLabel(globalThis.navigator?.platform);
	elements.search.addEventListener("input", onSearchInput);
	elements.search.addEventListener("keydown", onSearchKeydown);
	elements.matchingCountButton.addEventListener("click", countOrStop);
	elements.previous.addEventListener("click", () => {
		navigateToPreviousPage();
	});
	elements.next.addEventListener("click", () => {
		navigateToNextPage();
	});
	elements.locationBack.addEventListener("click", () => navigateLocationHistory("back"));
	elements.locationForward.addEventListener("click", () => navigateLocationHistory("forward"));
	elements.reference.addEventListener("keydown", onReferenceKeydown);
	// A click into the name box selects the reference, so what is typed
	// replaces it (H1 becomes E1000000000, not a mix of both).
	elements.reference.addEventListener("focus", () => elements.reference.select());
	elements.reference.addEventListener("mouseup", (event) => {
		if (!elements.reference.dataset.selectedOnFocus) return;
		delete elements.reference.dataset.selectedOnFocus;
		event.preventDefault();
	});
	elements.reference.addEventListener("mousedown", () => {
		if (document.activeElement !== elements.reference) elements.reference.dataset.selectedOnFocus = "true";
	});
	registerNameManager();
	registerTextToColumns();
	registerFillByExample();
	registerPrint();
	registerProtection();
	registerCellNotes();
	registerPasteSpecial();
	registerValidation();
	registerGoToSpecial();
	elements.goToForm.addEventListener("submit", onGoToSubmit);
	elements.cancelGoTo.addEventListener("click", () => { cancelJump(); elements.goToDialog.close(); });
	// Escape closes the dialog without the Cancel button; it stops a loading jump too.
	elements.goToDialog.addEventListener?.("close", cancelJump);
	elements.pageSize.addEventListener("change", onPageSizeChange);
	elements.refresh.addEventListener("click", () => onRefreshClick({ automatic: state.automaticRefresh === true }));
	elements.connectedTableName.addEventListener("change", onConnectedTableRename);
	elements.connectedTableName.addEventListener("keydown", onConnectedTableNameKeydown);
	elements.connectedTableFrame.addEventListener("mousedown", onConnectedTableFrameMouseDown);
	// Arrowing through the closed menu changes it at every step; the steps of
	// one run of keys are one choice, so one Ctrl+Z goes back to before it.
	// A pick with the mouse is a choice of its own.
	let arrowing = false;
	let lastStep = null;
	elements.numberFormat.addEventListener("keydown", (event) => {
		if (!["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key) && event.key.length !== 1) return;
		arrowing = true;
		setTimeout(() => (arrowing = false));
	});
	elements.numberFormat.addEventListener("blur", () => (lastStep = null));
	elements.numberFormat.addEventListener("change", () => {
		const keyed = arrowing;
		const before = state.editUndo.at(-1);
		chooseNumberFormat(elements.numberFormat.value);
		const added = state.editUndo.at(-1);
		if (added === before) return;
		if (keyed && lastStep && before === lastStep) mergeLatest(state.editUndo);
		lastStep = keyed ? state.editUndo.at(-1) : null;
	});
	elements.formatCode.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			if (applyFormatCode(elements.formatCode.value)) elements.formatCode.blur();
		} else if (event.key === "Escape") {
			event.preventDefault();
			elements.formatCode.blur();
		}
	});
	// Left, the box goes back to the format in use, or away.
	elements.formatCode.addEventListener("blur", () => actions.renderFormattingToolbar());
	elements.decreaseDecimals.addEventListener("click", () => adjustSelectionDecimals(-1));
	elements.increaseDecimals.addEventListener("click", () => adjustSelectionDecimals(1));
	for (const button of elements.alignmentButtons) {
		button.addEventListener("click", () => applySelectionFormat({ alignment: button.dataset.alignment }, "Cell alignment"));
	}
	elements.clearFormatting.addEventListener("click", clearSelectionFormatting);
	elements.formula.addEventListener("input", onFormulaInput);
	elements.formula.addEventListener("blur", () => elements.formula.removeAttribute?.("aria-invalid"));
	elements.formula.addEventListener("focus", onFormulaFocus);
	elements.formula.addEventListener("keydown", onFormulaKeydown);
	// "Ask again" on a #BLOCKED! cell enters its formula again, which asks again.
	elements.formulaError?.addEventListener("click", (event) => {
		if (!event.target.closest?.("[data-ask-again]")) return;
		state.formulaEditing = true;
		if (commitFormulaInput() === false) return;
		elements.grid.focus({ preventScroll: true });
		renderSelection(false);
	});
	elements.formula.addEventListener("blur", onFormulaBlur);
	document.addEventListener("keydown", onDocumentKeydown);
	document.addEventListener("keydown", onUndoKeydown);
}
