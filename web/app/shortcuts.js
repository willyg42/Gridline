// The keyboard shortcut sheet: every shortcut the app handles, grouped, shown
// with ? or Ctrl+/ (Command+/ on a Mac) and from the help button. The list is
// data so the tests can press each shortcut through the real handlers and check
// that the list and the handlers agree.
import { elements } from "./elements.js";
import { glossary, startHere } from "./help-content.js";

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
			{ keys: ["Ctrl", "Click"], label: "Add a cell, a dragged range, a row or a column to the selection, or take it out", handler: "mouse" },
			{ keys: ["Shift", "F8"], label: "Add to the selection from the keyboard: the next cells you move to are added. Press it before each further area, Esc to finish", handler: "grid", combos: ["Shift+F8"] },
			{ keys: ["Ctrl", "A"], label: "Select all loaded cells", handler: "grid", combos: ["Ctrl+A"] },
			{ keys: ["Ctrl", "F"], label: "Find in the loaded rows (Enter for next, Shift+Enter for previous)", handler: "document", combos: ["Ctrl+F"] },
			{ keys: ["Ctrl", "G"], label: "Go to a row or cell", handler: "document", combos: ["Ctrl+G"] },
			{ keys: ["Ctrl", "F3"], label: "Name Manager", handler: "document", combos: ["Ctrl+F3"] },
			{ keys: ["Ctrl", "K"], label: "Search rows", handler: "document", combos: ["Ctrl+K"] },
			{ keys: ["Ctrl", "Page Down"], label: "Open the next worksheet (Ctrl+Shift+Page Down where the browser keeps Ctrl+Page Down)", handler: "document", combos: ["Ctrl+PageDown", "Ctrl+Shift+PageDown"] },
			{ keys: ["Ctrl", "Page Up"], label: "Open the previous worksheet", handler: "document", combos: ["Ctrl+PageUp", "Ctrl+Shift+PageUp"] },
			{ keys: ["F6"], label: "Go to the next part of the page: header, toolbar, formula bar, grid or table picker, charts, side panel, sheet tabs, status bar", handler: "document", combos: ["F6"] },
			{ keys: ["Shift", "F6"], label: "Go to the previous part of the page", handler: "document", combos: ["Shift+F6"] },
			{ keys: ["Alt", "Shift", "→"], label: "Group the selected columns, to collapse them with the outline's −", handler: "grid", combos: ["Alt+Shift+ArrowRight"] },
			{ keys: ["Alt", "Shift", "←"], label: "Ungroup the selected columns", handler: "grid", combos: ["Alt+Shift+ArrowLeft"] },
			{ keys: ["Alt", "Shift", "←"], label: "On a pivot: collapse the group the cell is in", handler: "pivot" },
			{ keys: ["Alt", "Shift", "→"], label: "On a pivot: expand the group", handler: "pivot" },
			{ keys: ["Space"], label: "On a pivot: collapse or expand the group named in the cell", handler: "pivot" },
			{ keys: ["Alt", "↓"], label: "On a pivot: filter the field the cell is under, in the Pivot panel", handler: "pivot" },
			{ keys: ["Alt", "F5"], label: "Update the pivot, or on a table refresh its data", handler: "document", combos: ["Alt+F5"] },
			{ keys: ["Ctrl", "Enter"], label: "In the Pivot panel: update the pivot", handler: "pivot" },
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
			{ keys: ["Alt", "↓"], label: "Open the column's filter: its values to tick, sorting and conditions. In a column with a list of allowed values, open that list", handler: "grid", combos: ["Alt+ArrowDown"] },
			{ keys: ["Ctrl", "["], label: "Select the cells the formula reads", handler: "grid", combos: ["Ctrl+["] },
			{ keys: ["Ctrl", "]"], label: "Select the formulas that read the cell", handler: "grid", combos: ["Ctrl+]"] },
			{ keys: ["Ctrl", "Alt", "V"], label: "Paste Special: values, formulas or formats only, or turned", handler: "grid", combos: ["Ctrl+Alt+V"] },
			{ keys: ["Ctrl", "Z"], label: "Undo", handler: "grid", combos: ["Ctrl+Z"] },
			{ keys: ["Ctrl", "Y"], label: "Redo", handler: "grid", combos: ["Ctrl+Y", "Ctrl+Shift+Z"] },
			{ keys: ["F4"], label: "Cycle a cell reference between A1, $A$1, A$1 and $A1 (in the formula bar)", handler: "formula" },
			{ keys: ["↑", "↓", "←", "→"], separate: true, label: "Point at a cell for the formula being typed, after =, an operator, ( or a comma (Shift stretches it to a range)", handler: "formula" },
			{ keys: ["Click"], label: "The same with the mouse: drag or Shift+click for a range, Ctrl+click for another reference, a column's heading for the whole column, a worksheet's tab for its cells", handler: "mouse" },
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

function renderStart() {
	const body = elements.helpStart;
	if (!body || body.childElementCount) return;
	for (const topic of startHere) {
		const section = document.createElement("section");
		const heading = document.createElement("h3");
		heading.textContent = topic.question;
		// "How do I…" is answered in numbered steps; any other question in plain sentences.
		const numbered = topic.question.startsWith("How do I") && topic.steps.length > 1;
		section.append(heading);
		if (numbered) {
			const steps = document.createElement("ol");
			for (const step of topic.steps) {
				const item = document.createElement("li");
				item.textContent = step;
				steps.append(item);
			}
			section.append(steps);
		} else {
			for (const step of topic.steps) {
				const line = document.createElement("p");
				line.textContent = step;
				section.append(line);
			}
		}
		body.append(section);
	}
}

function renderWords() {
	const body = elements.helpWords;
	if (!body || body.childElementCount) return;
	for (const entry of glossary) {
		const term = document.createElement("dt");
		term.textContent = entry.term;
		const meaning = document.createElement("dd");
		meaning.textContent = entry.meaning;
		body.append(term, meaning);
	}
}

const panels = () => ({ start: elements.helpStart, words: elements.helpWords, shortcuts: elements.shortcutList });

// showHelpTab shows one of Help's tabs, as tabs do: one panel at a time, the
// chosen tab selected and the only one in the Tab order.
export function showHelpTab(name, focusTab = false) {
	const shown = panels();
	if (!shown[name]) name = "start";
	if (name === "start") renderStart();
	if (name === "words") renderWords();
	if (name === "shortcuts") renderSheet(navigator.userAgentData?.platform || navigator.platform);
	for (const [key, panel] of Object.entries(shown)) if (panel) panel.hidden = key !== name;
	for (const tab of elements.helpTabs || []) {
		const on = tab.dataset.helpTab === name;
		tab.ariaSelected = on ? "true" : "false";
		tab.tabIndex = on ? 0 : -1;
		if (on && focusTab) tab.focus();
	}
}

// showHelp opens Help on a tab: the ? button on Start here, the ? key on the
// shortcuts, as a newcomer and a keyboard user each look for first. `topic` is
// the heading (a question, or a word explained) to open it at.
export function showHelp(tab = "start", topic = "") {
	const dialog = elements.shortcutDialog;
	if (!dialog) return;
	showHelpTab(tab);
	if (!dialog.open) dialog.showModal();
	if (!topic) return;
	const heading = [...(panels()[tab]?.querySelectorAll?.("h3, dt") || [])].find((each) => each.textContent === topic);
	if (!heading) return;
	// Reached by the keyboard and read out, as following a link to it would.
	heading.tabIndex = -1;
	heading.focus({ preventScroll: true });
	heading.scrollIntoView({ block: "start" });
}

export function showShortcutSheet() {
	showHelp("shortcuts");
}

export function registerShortcutSheet() {
	if (!elements.shortcutDialog) return;
	elements.helpButton?.addEventListener("click", () => showHelp("start"));
	document.getElementById("welcomeHelp")?.addEventListener("click", () => showHelp("start"));
	document.getElementById("conn_help")?.addEventListener("click", () => showHelp("words"));
	const tabs = elements.helpTabs || [];
	tabs.forEach((tab, index) => {
		tab.addEventListener("click", () => showHelpTab(tab.dataset.helpTab, true));
		tab.addEventListener("keydown", (event) => {
			const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
			const to = step ? (index + step + tabs.length) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
			if (to < 0) return;
			event.preventDefault();
			showHelpTab(tabs[to].dataset.helpTab, true);
		});
	});
	elements.closeShortcuts?.addEventListener("click", () => elements.shortcutDialog.close());
	document.addEventListener("keydown", (event) => {
		// On the grid, ? is typed into the cell; the grid has already handled it.
		if (event.defaultPrevented || !isShortcutSheetKey(event)) return;
		event.preventDefault();
		showShortcutSheet();
	});
}
