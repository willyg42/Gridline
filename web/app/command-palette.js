// The command palette: Ctrl+Shift+P (Command+Shift+P on a Mac) or the ⌕
// button opens a search over the command registry. Arrow keys move, Enter
// runs, Escape closes, and focus goes back to where it was. A command that is
// unavailable is listed greyed out with its reason; running it says the reason.
import { announce } from "./announce.js";
import { actions } from "./actions.js";
import { elements } from "./elements.js";
import { focusPanelOf, moveToRegion } from "./regions.js";
import { onClosed } from "./dialog-close.js";
import { showToast } from "./toast.js";
import { isUnavailable, unavailableReason } from "./availability.js";
import { commands, helpTopics, isPaletteKey, rankCommands, shortcutText, withRecent } from "./commands.js";
import { goToReference, showGoToDialog } from "./navigation.js";
import { columnIndexToLetters, columnMatches } from "./globals.js";
import { showNameManager } from "./name-manager.js";
import { openNoteEditor, openNoteList } from "./cell-notes.js";
import { openPasteSpecial } from "./paste-special.js";
import { openValidationDialog, toggleInvalidCircles } from "./validation.js";
import { removeTrace, showTrace } from "./trace.js";
import { showGoToSpecial } from "./go-to-special.js";
import { showFindBar } from "./find-bar.js";
import { showHelp, showShortcutSheet } from "./shortcuts.js";
import { glossary, startHere } from "./help-content.js";
import { updatePivotNow } from "./pivot-panel.js";
import { openColumnFilter, sortColumn } from "./filters-panel.js";
import { pivotShown, togglePivotGroup } from "./pivot-selection.js";
import { openCalculatedColumnDialog } from "./calculated-columns.js";
import { state } from "./state.js";
import { copySheetAsShown, copySheetAsShownWithHeaders } from "./context-menu.js";
import { copyPivotCells } from "./pivot-context-menu.js";
import { setZoom, zoomIn, zoomOut } from "./zoom.js";
import { openFillByExample } from "./fill-by-example.js";
import { clearColumnGroups, collapseActiveGroup, expandActiveGroup, groupSelectedColumns, ungroupSelectedColumns } from "./columns-panel.js";
import { activeProtection, openProtectDialog, unprotectActiveWorksheet } from "./protection.js";

const recentKey = "gridline:recent-commands";

// Controls inside these stay commands while their panel or menu is closed.
const closedContainers = ["#fileMenuList", "#columnsPanel", "#filterPanel"];

// copyShown copies the selected cells as shown, once the grid has the keyboard back.
const copyShown = (headers) => setTimeout(() => {
	if (state.pivotResult) copyPivotCells(headers ? "copy-shown-headers" : "copy-shown");
	else if (state.page && state.selection) (headers ? copySheetAsShownWithHeaders : copySheetAsShown)();
	else showToast("Select the cells to copy first");
});

const runners = {
	search: () => {
		elements.search.focus();
		elements.search.select?.();
	},
	goTo: () => showGoToDialog(),
	nameManager: () => showNameManager(),
	// Run once the palette has closed and given focus back, so the move
	// starts from where the person was.
	nextRegion: () => setTimeout(() => moveToRegion(false)),
	nextSheet: () => actions.openAdjacentSheet(1),
	previousSheet: () => actions.openAdjacentSheet(-1),
	previousRegion: () => setTimeout(() => moveToRegion(true)),
	copyAsShown: () => copyShown(false),
	copyAsShownWithHeaders: () => copyShown(true),
	cellNote: () => openNoteEditor(),
	// As the + Add calculated column heading does, on a table's rows.
	addCalculatedColumn: () => {
		const button = document.querySelector(".calculated-add-header button");
		if (!button || !state.page || state.pivotResult || getComputedStyle(button).display === "none") showToast("Calculated columns go on the rows of a connected table");
		else if (!elements.calculatedColumnDialog.open) openCalculatedColumnDialog();
		else elements.calculatedColumnName.focus();
	},
	noteList: () => openNoteList(),
	pasteSpecial: () => openPasteSpecial(),
	dataValidation: () => openValidationDialog(),
	circleInvalid: () => toggleInvalidCircles(true),
	fillExamples: () => openFillByExample(),
	protectSheet: () => (activeProtection() ? unprotectActiveWorksheet() : openProtectDialog()),
	zoomIn: () => { if (!zoomIn()) showToast("The grid is at its largest zoom"); },
	zoomOut: () => { if (!zoomOut()) showToast("The grid is at its smallest zoom"); },
	zoomReset: () => { if (!setZoom(100)) showToast("The grid is already at 100%"); },
	groupColumns: () => groupSelectedColumns(),
	ungroupColumns: () => ungroupSelectedColumns(),
	clearOutline: () => { if (!clearColumnGroups()) showToast("No columns are grouped"); },
	collapseGroup: () => collapseActiveGroup(),
	expandGroup: () => expandActiveGroup(),
	updatePivot: () => { if (!updatePivotNow()) showToast("This sheet has no pivot to update. Refresh data reads a table again"); },
	// A new worksheet still choosing its table becomes the blank sheet itself.
	blankSheet: () => {
		if (elements.sourceSetup?.hidden === false) document.querySelector("#blankSheetButton")?.click();
		else actions.addBlankSheet();
	},
	collapsePivotGroup: () => pivotGroupCommand(true),
	expandPivotGroup: () => pivotGroupCommand(false),
	filterColumn: () => {
		const column = state.page && !state.pivotResult ? state.page.columns[state.selection?.focusColumn] : null;
		if (column) openColumnFilter(column);
		else showToast("Select a cell in the column to filter.");
	},
	clearCircles: () => toggleInvalidCircles(false),
	tracePrecedents: () => showTrace("precedents"),
	traceDependents: () => showTrace("dependents"),
	traceRemove: () => { if (!removeTrace()) showToast("No trace is shown"); },
	goToSpecial: () => showGoToSpecial(),
	find: () => {
		if (!showFindBar()) showToast("Find works over loaded rows. Open a worksheet first.");
	},
	shortcuts: () => showShortcutSheet(),
	startHere: () => showHelp("start"),
	glossary: () => showHelp("words"),
	sortAscending: () => sortActiveColumn("asc"),
	sortDescending: () => sortActiveColumn("desc"),
};

function pivotGroupCommand(shut) {
	if (!pivotShown()) showToast("Open a pivot with more than one row field to collapse its groups");
	else togglePivotGroup(shut);
}

// The column of the active cell, as the sort commands mean it.
function sortActiveColumn(direction) {
	const column = state.page && !state.pivotResult ? state.page.columns[state.selection?.focusColumn] : null;
	if (!column) {
		showToast("Select a cell in the column to sort by.");
		return;
	}
	sortColumn(column, direction);
}

let storage = null;
let shown = [];
let active = 0;
let returnFocus = null;

function readRecent() {
	try {
		const list = JSON.parse(storage?.getItem(recentKey) || "[]");
		return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
	} catch {
		return [];
	}
}

function rememberRecent(id) {
	try { storage?.setItem(recentKey, JSON.stringify(withRecent(readRecent(), id))); } catch { /* not remembered */ }
}

function targetOf(command) {
	return command.target ? document.querySelector(command.target) : null;
}

// offered: a target command is listed only while its control is part of the
// page (not hidden), except inside menus and panels that are merely closed.
function offered(command) {
	if (command.runner) return true;
	const target = targetOf(command);
	if (!target) return false;
	for (let node = target; node && node !== document.body; node = node.parentElement) {
		if (!node.hidden) continue;
		if (node !== target && closedContainers.some((selector) => node.matches?.(selector))) continue;
		return false;
	}
	return true;
}

function reasonFor(command) {
	const target = targetOf(command);
	if (!target || !isUnavailable(target)) return "";
	return unavailableReason(target) || "Not available right now";
}

const apple = () => /mac|iphone|ipad/i.test(String(navigator.userAgentData?.platform || navigator.platform || ""));

function render() {
	const list = elements.commandList;
	list.replaceChildren();
	shown = rankCommands(elements.commandSearch.value, commands.filter(offered), readRecent());
	// Typing a column's name offers going to it, after the commands it matches.
	shown = [...shown, ...columnCommands(elements.commandSearch.value)];
	// Words that name no command (last month) may be answered in Help.
	shown = [...shown, ...helpTopics(elements.commandSearch.value, { questions: startHere, terms: glossary, deep: !shown.length })];
	active = Math.min(active, Math.max(0, shown.length - 1));
	shown.forEach((command, index) => {
		const item = document.createElement("li");
		item.className = "command-item";
		item.id = `command-${command.id}`;
		item.setAttribute("role", "option");
		item.setAttribute("aria-selected", String(index === active));
		item.dataset.commandId = command.id;
		const name = document.createElement("span");
		name.className = "command-name";
		name.textContent = command.name;
		const group = document.createElement("span");
		group.className = "command-group";
		group.textContent = command.group;
		// A command that ticks a box (Unique rows, say) says whether it is on,
		// as a menu's checked item does.
		const toggle = targetOf(command);
		if (toggle?.matches?.("input[type=checkbox]")) {
			item.setAttribute("aria-checked", String(toggle.checked));
			if (toggle.checked) group.textContent = `${command.group} · On`;
		}
		item.append(name);
		if (command.shortcut) {
			const keys = document.createElement("kbd");
			keys.textContent = shortcutText(command.shortcut, apple());
			item.append(keys);
		}
		const reason = reasonFor(command);
		if (reason) {
			item.setAttribute("aria-disabled", "true");
			const why = document.createElement("span");
			why.className = "command-reason";
			why.textContent = reason;
			item.append(why);
		} else item.append(group);
		// Read as one name with pauses ("Filter rows, Data, Ctrl+Shift+L"),
		// not its parts run together.
		item.setAttribute("aria-label", [command.name, reason || group.textContent, command.shortcut ? shortcutText(command.shortcut, apple()) : ""].filter(Boolean).join(", "));
		item.addEventListener("mousemove", () => {
			if (active !== index) select(index);
		});
		item.addEventListener("click", () => run(index));
		list.append(item);
	});
	// Said once as the list empties, as a list's own count would be.
	if (!shown.length && elements.commandEmpty.hidden) announce("No commands match");
	elements.commandEmpty.hidden = shown.length > 0;
	const current = list.children[active];
	if (current) elements.commandSearch.setAttribute("aria-activedescendant", current.id);
	else elements.commandSearch.removeAttribute("aria-activedescendant");
}

// columnCommands go to the visible columns whose names match the search, at
// most five, in the current row.
export function columnCommands(query, columns = state.page?.columns || [], pivotShown = Boolean(state.pivotResult)) {
	if (pivotShown || String(query || "").trim().length < 2) return [];
	return columnMatches(query, columns.map((column) => column.label || column.key)).slice(0, 5).map((index) => ({
		id: `column-${index}`,
		name: `Go to column ${columns[index].label || columns[index].key}`,
		group: `Column ${columnIndexToLetters(index)}`,
		letter: columnIndexToLetters(index),
	}));
}

function select(index) {
	const items = elements.commandList.children;
	if (!items.length) return;
	active = (index + items.length) % items.length;
	for (const [at, item] of [...items].entries()) item.setAttribute("aria-selected", String(at === active));
	items[active].scrollIntoView?.({ block: "nearest" });
	elements.commandSearch.setAttribute("aria-activedescendant", items[active].id);
}

export function openCommandPalette() {
	const dialog = elements.commandPalette;
	if (!dialog || dialog.open) return;
	returnFocus = document.activeElement;
	elements.commandSearch.value = "";
	active = 0;
	render();
	dialog.showModal();
	elements.commandSearch.focus();
}

function close() {
	if (elements.commandPalette.open) elements.commandPalette.close();
}

// run closes the palette, puts focus back, and then runs the command, so a
// dialog it opens takes focus from there.
function run(index = active) {
	const command = shown[index];
	if (!command) return;
	const reason = reasonFor(command);
	close();
	if (reason) {
		showToast(reason);
		return;
	}
	// The column's letter in the current row, so a heading that reads like a
	// cell (Q1) still goes to its column.
	if (command.letter) {
		goToReference(`${command.letter}${state.pageRowNumbers?.[state.selection?.focusRow] || 1}`).catch((error) => showToast(error.message));
		return;
	}
	if (command.help) {
		showHelp(command.help.tab, command.help.title);
		return;
	}
	rememberRecent(command.id);
	if (command.runner) runners[command.runner]();
	else {
		// "Insert chart" while another chart is being edited still starts a new one.
		const control = targetOf(command);
		if ((control === elements.chartButton && state.editingChartId) || !focusPanelOf(control)) control?.click();
	}
}

function onSearchKeydown(event) {
	if (event.key === "ArrowDown" || event.key === "ArrowUp") {
		event.preventDefault();
		select(active + (event.key === "ArrowDown" ? 1 : -1));
	} else if (event.key === "Home" && event.ctrlKey) {
		event.preventDefault();
		select(0);
	} else if (event.key === "End" && event.ctrlKey) {
		event.preventDefault();
		select(shown.length - 1);
	} else if (event.key === "Enter") {
		event.preventDefault();
		run();
	}
}

// addShortcutsToTooltips puts each command's shortcut into its control's
// tooltip, so the toolbar and menus teach the keys.
export function addShortcutsToTooltips(list = commands, platformIsApple = apple()) {
	for (const command of list) {
		const target = command.shortcut && command.target ? document.querySelector(command.target) : null;
		if (!target) continue;
		const keys = shortcutText(command.shortcut, platformIsApple);
		const title = target.getAttribute("title") || command.name.replace(/…$/, "");
		if (!title.includes(keys)) target.setAttribute("title", `${title} (${keys})`);
	}
}

export function registerCommandPalette(store = globalThis.localStorage) {
	storage = store;
	if (!elements.commandPalette) return;
	elements.commandPaletteButton?.addEventListener("click", openCommandPalette);
	elements.commandSearch.addEventListener("input", () => {
		active = 0;
		render();
	});
	elements.commandSearch.addEventListener("keydown", onSearchKeydown);
	// Focus goes back to where the person was, unless a command moved it on.
	onClosed(elements.commandPalette, () => {
		const target = returnFocus;
		returnFocus = null;
		if (target?.isConnected && document.activeElement === document.body) target.focus?.({ preventScroll: true });
	});
	elements.commandPalette.addEventListener("click", (event) => {
		if (event.target === elements.commandPalette) close();
	});
	document.addEventListener("keydown", (event) => {
		if (event.defaultPrevented || !isPaletteKey(event)) return;
		event.preventDefault();
		if (elements.commandPalette.open) close();
		else openCommandPalette();
	});
	addShortcutsToTooltips();
}
