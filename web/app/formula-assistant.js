// The formula assistant: the suggestion list, function help, and diagnostic
// shown under a formula input. It serves the formula bar ("cell" mode) and the
// calculated column dialog ("calculated" mode). The decisions are in
// formula-assistant-model.js and the formula parsing in formula-authoring.js.
import { formulaDiagnostic, formulaFunctions, formulaSuggestions, helpForMode, insertFormulaSuggestion } from "./globals.js";
import { state } from "./state.js";
import { activeFunctionName, movedSuggestionIndex, selectedSuggestionIndex, shouldShowAssistant } from "./formula-assistant-model.js";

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
	const diagnostic = formulaDiagnostic(input.value, mode, columns);
	const items = formulaSuggestions(input.value, input.selectionStart ?? input.value.length, mode, columns);
	const prior = formulaEditorState.get(input);
	const requestedIndex = Number.isInteger(selectedIndexOverride) ? selectedIndexOverride : (prior?.selectedIndex || 0);
	const selectedIndex = selectedSuggestionIndex(requestedIndex, items.length);
	formulaEditorState.set(input, { input, panel, mode, items, selectedIndex });
	panel.replaceChildren();
	if (!shouldShowAssistant(input.value, document.activeElement === input)) {
		panel.hidden = true;
		return diagnostic;
	}
	if (items.length) {
		const list = document.createElement("div");
		list.className = "formula-assistant-list";
		items.forEach((item, index) => {
			const button = document.createElement("button");
			button.type = "button";
			button.className = `formula-suggestion${index === selectedIndex ? " active" : ""}`;
			button.innerHTML = `<strong></strong><span></span>`;
			button.querySelector("strong").textContent = item.label;
			button.querySelector("span").textContent = item.description;
			button.addEventListener("pointerdown", (event) => event.preventDefault());
			button.addEventListener("click", () => acceptFormulaSuggestion(input, index));
			list.append(button);
		});
		panel.append(list);
	}
	const helpItem = items[selectedIndex] || activeFunctionHelp(input.value.slice(0, input.selectionStart ?? input.value.length), mode);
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
	message.className = `formula-diagnostic ${diagnostic.state}`;
	message.textContent = diagnostic.message;
	panel.append(message);
	panel.hidden = false;
	return diagnostic;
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
export function handleFormulaAssistantKey(event, input) {
	const editor = formulaEditorState.get(input);
	if (!editor || editor.panel.hidden) return false;
	if (["ArrowDown", "ArrowUp"].includes(event.key) && editor.items.length) {
		event.preventDefault();
		editor.selectedIndex = movedSuggestionIndex(editor.selectedIndex, event.key, editor.items.length);
		formulaEditorState.set(input, editor);
		renderFormulaAssistant(input, editor.panel, editor.mode, editor.selectedIndex);
		return true;
	}
	if (["Tab", "Enter"].includes(event.key) && editor.items.length) {
		event.preventDefault();
		return acceptFormulaSuggestion(input, editor.selectedIndex);
	}
	if (event.key === "Escape") {
		event.preventDefault();
		editor.panel.hidden = true;
		return true;
	}
	return false;
}
