// The formula assistant: the suggestion list, function help, and diagnostic
// shown under a formula input. It serves the formula bar ("cell" mode) and the
// calculated column dialog ("calculated" mode). The decisions are in
// formula-assistant-model.js and the formula parsing in formula-authoring.js.
import { formulaDiagnostic, formulaFunctions, formulaSuggestions, helpForMode, insertFormulaSuggestion } from "./globals.js";
import { state } from "./state.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { activeFunctionName, coversPointing, movedSuggestionIndex, selectedSuggestionIndex, shouldShowAssistant, suggestionsAnnouncement } from "./formula-assistant-model.js";
import { announce, cancelAnnouncement } from "./announce.js";
import { columnByNameProblem } from "./column-by-name.js";
import { offeredColumns } from "./restricted-columns.js";

const formulaEditorState = new Map();
const acceptedHandlers = new Map();

// onSuggestionAccepted registers what to do after a suggestion is accepted in
// the given mode (the calculated column dialog re-validates its draft).
export function onSuggestionAccepted(mode, handler) {
	acceptedHandlers.set(mode, handler);
}

// authoringColumns are the columns a calculated formula may refer to.
export function authoringColumns() {
	return state.availableColumns.map((column) => ({ key: column.key, label: column.label, type: column.type }));
}

function activeFunctionHelp(value, mode) {
	const name = activeFunctionName(value);
	return helpForMode(formulaFunctions(mode).find((item) => item.name === name) || null, mode);
}

// renderFormulaAssistant draws the assistant for an input and returns the
// diagnostic for its current formula.
export function renderFormulaAssistant(input, panel, mode, selectedIndexOverride = null) {
	const columns = mode === "calculated" ? authoringColumns() : [];
	const typed = formulaDiagnostic(input.value, mode, columns, { lists: isBlankSheetSource(state.source) });
	// A cell names columns by letter: one in brackets is not ready to apply.
	const byName = mode === "cell" && typed.state === "ready" ? columnByNameProblem(input.value) : null;
	const diagnostic = byName ? { state: "error", ...byName } : typed;
	// A restricted column is not suggested, though a formula naming it still works.
	const items = formulaSuggestions(input.value, input.selectionStart ?? input.value.length, mode, offeredColumns(columns, state.columnLayout));
	const prior = formulaEditorState.get(input);
	const requestedIndex = Number.isInteger(selectedIndexOverride) ? selectedIndexOverride : (prior?.selectedIndex || 0);
	const selectedIndex = selectedSuggestionIndex(requestedIndex, items.length);
	// A suggestion picked with the arrows is what Enter inserts; typing on
	// makes the list an offer again, which only Tab takes.
	const picked = Number.isInteger(selectedIndexOverride);
	formulaEditorState.set(input, { input, panel, mode, items, selectedIndex, picked });
	panel.replaceChildren();
	const shown = shouldShowAssistant(input.value, document.activeElement === input)
		&& !(mode === "cell" && coversPointing(input.value.slice(0, input.selectionStart ?? input.value.length), state.heldFormula, state.activeWorksheetId));
	describeAsCombobox(input, shown ? items : [], selectedIndex, prior, mode);
	if (!shown) {
		panel.hidden = true;
		return diagnostic;
	}
	if (items.length) {
		const list = document.createElement("div");
		list.className = "formula-assistant-list";
		list.id = `${idOf(input)}Suggestions`;
		list.setAttribute("role", "listbox");
		list.setAttribute("aria-label", "Formula suggestions");
		items.forEach((item, index) => {
			const button = document.createElement("button");
			button.type = "button";
			button.id = `${list.id}-${index}`;
			button.tabIndex = -1;
			button.setAttribute("role", "option");
			button.setAttribute("aria-selected", index === selectedIndex ? "true" : "false");
			button.className = `formula-suggestion${index === selectedIndex ? " active" : ""}`;
			button.innerHTML = `<strong></strong><span></span>`;
			button.querySelector("strong").textContent = item.label;
			button.querySelector("span").textContent = item.description;
			// Heard as "SUM: Adds numbers…", not run together.
			button.setAttribute("aria-label", `${item.label}: ${item.description}`);
			button.addEventListener("pointerdown", (event) => event.preventDefault());
			button.addEventListener("click", () => acceptFormulaSuggestion(input, index));
			list.append(button);
		});
		panel.append(list);
	}
	// Just after "LOOKUP(" or a comma the help is for the function being
	// written, as a spreadsheet's argument tip is, until a name is typed or the
	// list is moved through.
	const before = input.value.slice(0, input.selectionStart ?? input.value.length);
	const enclosing = activeFunctionHelp(before, mode);
	const browsing = /[A-Za-z_\[]$/.test(before) || Number.isInteger(selectedIndexOverride) || selectedIndex > 0;
	const helpItem = (!browsing && enclosing) || items[selectedIndex] || enclosing;
	if (helpItem) {
		const help = document.createElement("div");
		help.className = "formula-assistant-help";
		for (const [tag, text] of [["strong", helpItem.signature], ["span", helpItem.description], ["code", helpItem.example]]) {
			const node = document.createElement(tag);
			node.textContent = text;
			help.append(node);
		}
		panel.append(help);
	}
	const reference = document.createElement("a");
	reference.className = "formula-reference-link";
	reference.href = helpItem ? `/functions.html#${encodeURIComponent(helpItem.name)}` : "/functions.html";
	reference.target = "_blank";
	reference.rel = "noopener";
	reference.textContent = helpItem ? `${helpItem.name} in the function reference` : "Function reference";
	panel.append(reference);
	const message = document.createElement("div");
	message.id = `${idOf(input)}Diagnostic`;
	message.className = `formula-diagnostic ${diagnostic.state}`;
	message.textContent = diagnostic.message;
	panel.append(message);
	panel.hidden = false;
	return diagnostic;
}

// overrideDiagnostic replaces the assistant's status line when a later check
// (compiling the formula) finds a problem the typing check did not, so the
// panel never says a formula is ready above an error.
export function overrideDiagnostic(panel, diagnostic) {
	const message = panel?.querySelector?.(".formula-diagnostic");
	if (!message) return;
	message.className = `formula-diagnostic ${diagnostic.state}`;
	message.textContent = diagnostic.message;
}

// setOn sets an attribute, or removes it for null; inputs in tests may have neither.
function setOn(element, name, value) {
	if (value === null) element.removeAttribute?.(name);
	else element.setAttribute?.(name, value);
}

let generated = 0;
function idOf(input) {
	if (!input.id) input.id = `formulaInput${++generated}`;
	return input.id;
}

// describeAsCombobox gives the input the combobox pattern a screen reader
// knows: whether suggestions are open, which list they are in and which one
// is chosen, and the formula's diagnostic as its description. When the list
// first appears, or its length changes, it says so once.
function describeAsCombobox(input, items, selectedIndex, prior, mode) {
	const id = idOf(input);
	setOn(input, "role", "combobox");
	setOn(input, "aria-autocomplete", "list");
	setOn(input, "aria-expanded", items.length ? "true" : "false");
	// Its own description (the formula bar's error line) stays, with the diagnostic after it.
	// The calculated column dialog's hint says the diagnostic already.
	const own = (input.getAttribute?.("aria-describedby") || "").split(/\s+/).filter((part) => part && part !== `${id}Diagnostic`);
	setOn(input, "aria-describedby", (mode === "calculated" && own.length ? own : [...own, `${id}Diagnostic`]).join(" "));
	if (items.length) {
		setOn(input, "aria-controls", `${id}Suggestions`);
		setOn(input, "aria-activedescendant", `${id}Suggestions-${selectedIndex}`);
	} else {
		setOn(input, "aria-controls", null);
		setOn(input, "aria-activedescendant", null);
	}
	const said = suggestionsAnnouncement(prior?.shownCount || 0, items.length);
	formulaEditorState.get(input).shownCount = items.length;
	if (said) {
		announce(said, { delay: suggestionsDelay });
		suggestionsSaid = said;
	} else if (!items.length) withdrawSuggestions();
}

// Typing at speed opens and closes the list between two keys: how many there
// are is said once the list has stayed open for a moment, and never after it closed.
const suggestionsDelay = 250;
let suggestionsSaid = "";
function withdrawSuggestions() {
	cancelAnnouncement(suggestionsSaid);
	suggestionsSaid = "";
}

// closeFormulaAssistant hides the assistant and tells a screen reader so.
export function closeFormulaAssistant(input, panel) {
	panel.hidden = true;
	setOn(input, "aria-expanded", "false");
	setOn(input, "aria-activedescendant", null);
	const editor = formulaEditorState.get(input);
	if (editor) editor.shownCount = 0;
	withdrawSuggestions();
}

function acceptFormulaSuggestion(input, index) {
	const editor = formulaEditorState.get(input);
	const suggestion = editor?.items[index];
	if (!suggestion) return false;
	const inserted = insertFormulaSuggestion(input.value, suggestion);
	input.value = inserted.value;
	input.setSelectionRange(inserted.caret, inserted.caret);
	input.focus();
	if (editor.mode === "cell") state.formulaEditing = true;
	renderFormulaAssistant(input, editor.panel, editor.mode);
	acceptedHandlers.get(editor.mode)?.();
	return true;
}

// handleFormulaAssistantKey handles the keys the assistant owns (arrows, Tab,
// Enter, Escape) and returns whether it used the event.
export function handleFormulaAssistantKey(event, input, { escapeLeavesHelp = false } = {}) {
	const editor = formulaEditorState.get(input);
	if (!editor || editor.panel.hidden) return false;
	if (["ArrowDown", "ArrowUp"].includes(event.key) && editor.items.length) {
		event.preventDefault();
		editor.selectedIndex = movedSuggestionIndex(editor.selectedIndex, event.key, editor.items.length);
		formulaEditorState.set(input, editor);
		renderFormulaAssistant(input, editor.panel, editor.mode, editor.selectedIndex);
		return true;
	}
	// Tab takes the suggestion shown. Enter takes one picked with the arrows,
	// and otherwise commits what was typed, as it does with the list closed.
	if (editor.items.length && (event.key === "Tab" || (event.key === "Enter" && editor.picked))) {
		event.preventDefault();
		return acceptFormulaSuggestion(input, editor.selectedIndex);
	}
	// Escape closes a list of suggestions and stays in the formula. In the
	// formula bar (escapeLeavesHelp), help about the function being typed is
	// only closed, and the same Escape goes on to leave the edit, so one
	// press is enough; in a dialog it stays one press per step.
	if (event.key === "Escape") {
		const list = editor.items.length > 0 || !escapeLeavesHelp;
		if (list) event.preventDefault();
		closeFormulaAssistant(input, editor.panel);
		return list;
	}
	return false;
}
