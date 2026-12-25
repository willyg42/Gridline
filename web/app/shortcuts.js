// The keyboard shortcut sheet: every shortcut the app handles, grouped, shown
// with ? or Ctrl+/ (Command+/ on a Mac) and from the help button. The list is
// data so the tests can press each shortcut through the real handlers and check
// that the list and the handlers agree.
import { elements } from "./elements.js";

// Each shortcut has the keys shown, what it does, which handler acts on it, and
// combos: the presses the tests make, written Ctrl+Shift+Key.
export const shortcutGroups = [
	{
		name: "Move around",
		shortcuts: [
			{ keys: ["↑", "↓", "←", "→"], separate: true, label: "Move one cell", handler: "grid", combos: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] },
			{ keys: ["Shift", "Arrow"], label: "Extend the selection", handler: "grid", combos: ["Shift+ArrowUp", "Shift+ArrowDown", "Shift+ArrowLeft", "Shift+ArrowRight"] },
			{ keys: ["Home"], label: "Go to the first column", handler: "grid", combos: ["Home"] },
			{ keys: ["End"], label: "Go to the last column", handler: "grid", combos: ["End"] },
			{ keys: ["Page Up", "Page Down"], separate: true, label: "Move a screen up or down", handler: "grid", combos: ["PageUp", "PageDown"] },
			{ keys: ["Ctrl", "Arrow"], label: "Go to the edge of the data; past the loaded rows, to the first or last row", handler: "grid", combos: ["Ctrl+ArrowUp", "Ctrl+ArrowDown", "Ctrl+ArrowLeft", "Ctrl+ArrowRight"] },
			{ keys: ["Ctrl", "Home"], label: "Go to the first row and column", handler: "grid", combos: ["Ctrl+Home"] },
			{ keys: ["Ctrl", "End"], label: "Go to the last row and last column", handler: "grid", combos: ["Ctrl+End"] },
			{ keys: ["Tab"], label: "Move right", handler: "grid", combos: ["Tab"] },
			{ keys: ["Shift", "Tab"], label: "Move left", handler: "grid", combos: ["Shift+Tab"] },
			{ keys: ["Enter"], label: "Move down", handler: "grid", combos: ["Enter"] },
			{ keys: ["Shift", "Enter"], label: "Move up", handler: "grid", combos: ["Shift+Enter"] },
			{ keys: ["Ctrl", "Space"], label: "Select the column", handler: "grid", combos: ["Ctrl+Space"] },
			{ keys: ["Shift", "Space"], label: "Select the row", handler: "grid", combos: ["Shift+Space"] },
			{ keys: ["Ctrl", "A"], label: "Select all loaded cells", handler: "grid", combos: ["Ctrl+A"] },
			{ keys: ["Ctrl", "F"], label: "Find in the loaded rows (Enter for next, Shift+Enter for previous)", handler: "document", combos: ["Ctrl+F"] },
			{ keys: ["Ctrl", "G"], label: "Go to a row or cell", handler: "document", combos: ["Ctrl+G"] },
			{ keys: ["Ctrl", "F3"], label: "Name Manager", handler: "document", combos: ["Ctrl+F3"] },
			{ keys: ["Ctrl", "K"], label: "Search rows", handler: "document", combos: ["Ctrl+K"] },
			{ keys: ["F6"], label: "Go to the next part of the page: toolbar, formula bar, grid, side panel, sheet tabs, status bar", handler: "document", combos: ["F6"] },
			{ keys: ["Shift", "F6"], label: "Go to the previous part of the page", handler: "document", combos: ["Shift+F6"] },
			{ keys: ["Alt", "Shift", "→"], label: "Group the selected columns, to collapse them with the outline's −", handler: "grid", combos: ["Alt+Shift+ArrowRight"] },
			{ keys: ["Alt", "Shift", "←"], label: "Ungroup the selected columns", handler: "grid", combos: ["Alt+Shift+ArrowLeft"] },
			{ keys: ["Shift", "F10"], label: "Open the menu for the selection", handler: "browser" },
		],
	},
	{
		name: "Edit",
		shortcuts: [
			{ keys: ["Type"], label: "Replace the cell with what you type", handler: "grid", combos: [..."abcdefghijklmnopqrstuvwxyz0123456789", "?", "/", "Space"] },
			{ keys: ["F2"], label: "Edit the cell in the formula bar", handler: "grid", combos: ["F2"] },
			{ keys: ["="], label: "Start a formula", handler: "grid", combos: ["="] },
			{ keys: ["Enter"], label: "Finish editing and move down (in the formula bar)", handler: "formula" },
			{ keys: ["Tab"], label: "Finish editing and move right (in the formula bar)", handler: "formula" },
			{ keys: ["Ctrl", "Enter"], label: "Put the entry into every selected cell (in the formula bar)", handler: "formula" },
			{ keys: ["Esc"], label: "Cancel editing (in the formula bar)", handler: "formula" },
			{ keys: ["Delete"], label: "Clear the selected cells", handler: "grid", combos: ["Delete", "Backspace"] },
			{ keys: ["Ctrl", "C"], label: "Copy", handler: "clipboard" },
			{ keys: ["Ctrl", "X"], label: "Cut", handler: "clipboard" },
			{ keys: ["Ctrl", "V"], label: "Paste", handler: "clipboard" },
			{ keys: ["Alt", "↓"], label: "Open the list of allowed values in a validated column", handler: "list" },
			{ keys: ["Ctrl", "["], label: "Select the cells the formula reads", handler: "grid", combos: ["Ctrl+["] },
			{ keys: ["Ctrl", "]"], label: "Select the formulas that read the cell", handler: "grid", combos: ["Ctrl+]"] },
			{ keys: ["Ctrl", "Alt", "V"], label: "Paste Special: values, formulas or formats only, or turned", handler: "grid", combos: ["Ctrl+Alt+V"] },
			{ keys: ["Ctrl", "Z"], label: "Undo", handler: "grid", combos: ["Ctrl+Z"] },
			{ keys: ["Ctrl", "Y"], label: "Redo", handler: "grid", combos: ["Ctrl+Y", "Ctrl+Shift+Z"] },
			{ keys: ["F4"], label: "Cycle a cell reference between A1, $A$1, A$1 and $A1 (in the formula bar)", handler: "formula" },
			{ keys: ["Alt", "="], label: "Add up the numbers above or to the left of the cell, or under the selected cells", handler: "grid", combos: ["Alt+="] },
			{ keys: ["Ctrl", ";"], label: "Enter today's date", handler: "grid", combos: ["Ctrl+;"] },
			{ keys: ["Ctrl", "`"], label: "Show formulas instead of values, and back", handler: "grid", combos: ["Ctrl+`"] },
			{ keys: ["Shift", "F2"], label: "Write or edit a note on the cell", handler: "grid", combos: ["Shift+F2"] },
			{ keys: ["Ctrl", "D"], label: "Fill down", handler: "grid", combos: ["Ctrl+D"] },
			{ keys: ["Ctrl", "R"], label: "Fill right", handler: "grid", combos: ["Ctrl+R"] },
			{ keys: ["Ctrl", "E"], label: "Fill a new column from examples you type", handler: "grid", combos: ["Ctrl+E"] },
			{ keys: ["Ctrl", "Shift", "1"], label: "Format as a number with thousands separators and two decimals", handler: "grid", combos: ["Ctrl+Shift+1"] },
			{ keys: ["Ctrl", "Shift", "3"], label: "Format as a date", handler: "grid", combos: ["Ctrl+Shift+3"] },
			{ keys: ["Ctrl", "Shift", "4"], label: "Format as currency", handler: "grid", combos: ["Ctrl+Shift+4"] },
			{ keys: ["Ctrl", "Shift", "5"], label: "Format as a percentage", handler: "grid", combos: ["Ctrl+Shift+5"] },
		],
	},
	{
		name: "File",
		shortcuts: [
			{ keys: ["Ctrl", "O"], label: "Open a workbook", handler: "file", combos: ["Ctrl+O"] },
			{ keys: ["Ctrl", "S"], label: "Save", handler: "file", combos: ["Ctrl+S"] },
			{ keys: ["Ctrl", "Shift", "S"], label: "Save as", handler: "file", combos: ["Ctrl+Shift+S"] },
			{ keys: ["Ctrl", "P"], label: "Print or save as PDF", handler: "file", combos: ["Ctrl+P"] },
		],
	},
	{
		name: "Help and panels",
		shortcuts: [
			{ keys: ["Ctrl", "Shift", "P"], label: "Find and run any command by name", handler: "palette", combos: ["Ctrl+Shift+P"] },
			{ keys: ["?"], label: "Show these shortcuts (outside the grid)", handler: "sheet", combos: ["?"] },
			{ keys: ["Ctrl", "/"], label: "Show these shortcuts", handler: "sheet", combos: ["Ctrl+/"] },
			{ keys: ["Esc"], label: "Close a panel, menu or dialog", handler: "panels" },
		],
	},
];

// combosFor lists the presses a handler is documented to act on.
export function combosFor(handler) {
	return new Set(shortcutGroups.flatMap((group) => group.shortcuts).filter((shortcut) => shortcut.handler === handler).flatMap((shortcut) => shortcut.combos || []));
}

// keyLabel shows one key for this platform: Command and Option on Apple keyboards.
export function keyLabel(key, platform) {
	const apple = /mac|iphone|ipad/i.test(String(platform || ""));
	if (!apple) return key;
	return { Ctrl: "⌘", Shift: "⇧", Alt: "⌥" }[key] || key;
}

// typingInto reports whether a key press goes to a text field, where ? is a character.
function typingInto(target) {
	if (!target || typeof target.closest !== "function") return false;
	return Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
}

// isShortcutSheetKey reports whether a key press asks for the shortcut sheet.
export function isShortcutSheetKey(event) {
	const modifier = event.ctrlKey || event.metaKey;
	if (modifier && !event.shiftKey && !event.altKey && (event.key === "/" || event.code === "Slash")) return true;
	return event.key === "?" && !modifier && !event.altKey && !typingInto(event.target);
}

function renderSheet(platform) {
	const body = elements.shortcutList;
	body.replaceChildren();
	for (const group of shortcutGroups) {
		const section = document.createElement("section");
		const heading = document.createElement("h3");
		heading.textContent = group.name;
		const list = document.createElement("dl");
		for (const shortcut of group.shortcuts) {
			const keys = document.createElement("dt");
			shortcut.keys.forEach((key, index) => {
				if (index) keys.append(shortcut.separate ? " " : "+");
				const cap = document.createElement("kbd");
				cap.textContent = keyLabel(key, platform);
				keys.append(cap);
			});
			const label = document.createElement("dd");
			label.textContent = shortcut.label;
			list.append(keys, label);
		}
		section.append(heading, list);
		body.append(section);
	}
}

export function showShortcutSheet() {
	const dialog = elements.shortcutDialog;
	if (!dialog || dialog.open) return;
	renderSheet(navigator.userAgentData?.platform || navigator.platform);
	dialog.showModal();
}

export function registerShortcutSheet() {
	if (!elements.shortcutDialog) return;
	elements.helpButton?.addEventListener("click", showShortcutSheet);
	elements.closeShortcuts?.addEventListener("click", () => elements.shortcutDialog.close());
	document.addEventListener("keydown", (event) => {
		// On the grid, ? is typed into the cell; the grid has already handled it.
		if (event.defaultPrevented || !isShortcutSheetKey(event)) return;
		event.preventDefault();
		showShortcutSheet();
	});
}
