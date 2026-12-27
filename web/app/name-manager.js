// Defined names in the interface: typing a new name into the name box names
// the selection, typing a known one goes to its cells, and the Name Manager
// (Ctrl+F3) lists the worksheet's names to add, change, rename or delete.
import { columnIndexToLetters } from "./globals.js";
import { elements } from "./elements.js";
import { state, rollingPageLimit } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { announce } from "./announce.js";
import { absoluteReference, defineName, findName, parseNamedReference, removeName, renameInFormula } from "./defined-names.js";
import { currentSelectionReference, renderSelection, selectColumn } from "./grid-selection.js";
import { spanSelection } from "./selection.js";
import { goToReference } from "./navigation.js";
import { goToPivotReference, pivotShown } from "./pivot-selection.js";

// The column keys on screen, in order, which a name's letters stand for.
function screenKeys() {
	return state.page?.columns?.map((column) => column.key) || null;
}

// selectionNameReference is what a name given to the selection stands for:
// whole columns for a column selection, otherwise its cells, all of them for
// a selection that runs past the loaded rows.
export function selectionNameReference() {
	const { selection } = state;
	if (selection.mode === "columns") {
		const [first, last] = [selection.anchorColumn, selection.focusColumn].sort((left, right) => left - right);
		return `$${columnIndexToLetters(first)}:$${columnIndexToLetters(last)}`;
	}
	return absoluteReference(parseNamedReference(currentSelectionReference()));
}

// nameForSelection is the name that stands for exactly the selection, so the
// name box can show it as a spreadsheet does.
export function nameForSelection() {
	if (!state.names?.length || !state.page?.rows.length) return "";
	let reference;
	try { reference = selectionNameReference(); } catch { return ""; }
	return state.names.find((entry) => entry.reference === reference)?.name || "";
}

function namesChanged() {
	state.formulaValueCache.clear();
	actions.persistWorkbook();
	renderNameOptions();
	actions.renderVirtualRows(true);
	renderSelection(false);
}

// nameSelection gives the selection a name, or moves an existing name to it.
export function nameSelection(name) {
	const reference = selectionNameReference();
	const existed = Boolean(findName(state.names, name));
	state.names = defineName(state.names, name, reference, "", screenKeys());
	namesChanged();
	const message = `${existed ? "Moved" : "Named"} ${reference.replaceAll("$", "")} “${findName(state.names, name).name}”`;
	showToast(message);
	announce(message);
}

// goToName selects the cells a name stands for. A range longer than the rows
// the grid can hold is selected from its first row, as Ctrl+Shift+Down would.
export async function goToName(entry) {
	if (entry.missing) throw new Error(`“${entry.name}” refers to a column that is not shown`);
	const parsed = parseNamedReference(entry.reference);
	if (!parsed) throw new Error(`“${entry.name}” does not refer to cells`);
	if (parsed.kind === "columns") {
		if (parsed.endColumn >= state.page.columns.length) throw new Error(`“${entry.name}” refers to columns this worksheet does not show`);
		selectColumn(parsed.startColumn);
		if (parsed.endColumn !== parsed.startColumn) selectColumn(parsed.endColumn, true);
		return true;
	}
	const plain = entry.reference.replaceAll("$", "");
	if (parsed.endRow - parsed.startRow + 1 <= rollingPageLimit * state.pageSize) return goToReference(plain);
	const arrived = await goToReference(`${columnIndexToLetters(parsed.startColumn)}${parsed.startRow}`);
	if (!arrived) return arrived;
	state.selection = spanSelection(state.selection, parsed.startRow, parsed.endRow, parsed.endColumn, state.pageRowNumbers);
	renderSelection(true);
	return arrived;
}

// goToColumns selects the whole columns a reference such as C:C or C:E names,
// as their letters above the grid do; false when it names none.
export async function goToColumns(text) {
	const value = String(text || "").trim();
	if (parseNamedReference(value)?.kind !== "columns") return false;
	if (!state.page?.columns?.length) throw new Error("Open a worksheet before selecting a column");
	await goToName({ name: value, reference: value });
	elements.grid.focus({ preventScroll: true });
	return true;
}

// nameBoxEntry handles Enter in the name box: a known name goes to its cells,
// a reference goes there, and any other word becomes a name for the selection.
export async function nameBoxEntry(text) {
	const value = String(text || "").trim();
	// On a pivot the name box counts the pivot's own cells.
	if (pivotShown()) return goToPivotReference(value);
	const known = findName(state.names, value);
	if (known) return goToName(known);
	if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(value) && !/^[A-Za-z]+\d+$/.test(value)) {
		if (!state.page?.rows.length) throw new Error("Open a worksheet before naming cells");
		nameSelection(value);
		elements.grid.focus({ preventScroll: true });
		return true;
	}
	if (await goToColumns(value)) return true;
	// A range longer than the grid holds is selected as a long selection.
	const parsed = parseNamedReference(value);
	if (parsed?.kind === "cells" && parsed.endRow - parsed.startRow + 1 > rollingPageLimit * state.pageSize) return goToName({ name: value, reference: value });
	return goToReference(value);
}

// renderNameOptions lists the names under the name box.
export function renderNameOptions() {
	const list = elements.definedNameOptions;
	if (!list) return;
	list.replaceChildren(...(state.names || []).map((entry) => {
		const option = document.createElement("option");
		option.value = entry.name;
		option.label = entry.reference;
		return option;
	}));
}

// The name being changed in the Name Manager's form, if any.
let editing = "";

function setNameHint(message, error = false) {
	elements.nameManagerHint.textContent = message;
	elements.nameManagerHint.classList.toggle("error", error);
}

function fillNameForm(entry) {
	editing = entry?.name || "";
	elements.nameManagerName.value = entry?.name || "";
	elements.nameManagerReference.value = entry?.reference || (state.page?.rows.length ? selectionNameReference() : "");
	elements.nameManagerDelete.hidden = !entry;
	elements.nameManagerSave.textContent = entry ? "Save" : "Add";
	setNameHint(entry ? `Changing “${entry.name}”.` : "A new name for the cells in Refers to.");
}

function renderNameManager() {
	const rows = (state.names || []).map((entry) => {
		const row = document.createElement("tr");
		const name = document.createElement("td");
		const button = document.createElement("button");
		button.type = "button";
		button.className = "name-manager-pick";
		button.textContent = entry.name;
		button.title = `Change ${entry.name}`;
		button.addEventListener("click", () => fillNameForm(entry));
		name.append(button);
		const reference = document.createElement("td");
		reference.textContent = entry.reference;
		const go = document.createElement("td");
		const goButton = document.createElement("button");
		goButton.type = "button";
		goButton.className = "button ghost";
		goButton.textContent = "Go to";
		goButton.addEventListener("click", () => {
			elements.nameManagerDialog.close();
			goToName(entry).catch((error) => showToast(error.message));
		});
		go.append(goButton);
		row.append(name, reference, go);
		return row;
	});
	elements.nameManagerRows.replaceChildren(...rows);
	elements.nameManagerEmpty.hidden = rows.length > 0;
	elements.nameManagerTable.hidden = rows.length === 0;
}

export function showNameManager() {
	if (!state.page?.rows.length) {
		showToast("Open a worksheet before naming cells");
		return;
	}
	renderNameManager();
	fillNameForm(null);
	if (!elements.nameManagerDialog.open) elements.nameManagerDialog.showModal();
	elements.nameManagerName.focus();
}

function onNameManagerSubmit(event) {
	event.preventDefault();
	try {
		state.names = defineName(state.names, elements.nameManagerName.value, elements.nameManagerReference.value, editing, screenKeys());
	} catch (error) {
		setNameHint(error.message, true);
		return;
	}
	const saved = findName(state.names, elements.nameManagerName.value.trim());
	// A renamed name keeps working in the formulas that use it.
	if (editing && editing !== saved.name) {
		for (const formula of Object.values(state.formulas)) {
			if (formula && typeof formula === "object") formula.expression = renameInFormula(formula.expression, editing, saved.name);
		}
	}
	namesChanged();
	renderNameManager();
	fillNameForm(null);
	setNameHint(`Saved “${saved.name}” for ${saved.reference}.`);
}

function onNameManagerDelete() {
	if (!editing) return;
	const removed = editing;
	state.names = removeName(state.names, removed);
	namesChanged();
	renderNameManager();
	fillNameForm(null);
	setNameHint(`Deleted “${removed}”. Formulas that use it show #NAME?.`);
}

export function registerNameManager() {
	renderNameOptions();
	elements.nameManagerForm.addEventListener("submit", onNameManagerSubmit);
	elements.nameManagerDelete.addEventListener("click", onNameManagerDelete);
	elements.nameManagerClose.addEventListener("click", () => elements.nameManagerDialog.close());
	elements.nameManagerNew.addEventListener("click", () => { fillNameForm(null); elements.nameManagerName.focus(); });
}
