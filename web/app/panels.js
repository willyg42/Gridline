// The side panels (Columns, Filters, Group, Pivot) are exclusive: opening one
// closes whichever other is open. Each panel registers how to close itself, and
// opening a panel asks for the others to close. Without this every panel's open
// function had to know about, and call, every other panel's close function.

import { elements } from "./elements.js";

const closers = new Map();

export function registerPanel(name, close) {
	closers.set(name, close);
}

// closeOtherPanels closes every registered panel except `name`.
export function closeOtherPanels(name) {
	for (const [panel, close] of closers) {
		if (panel !== name) close();
	}
}

// escapeClosesList says whether this Escape is closing an open dropdown list,
// which it does first; on a closed one it closes the panel. A browser that
// cannot say whether the list is open is taken to have it open.
export function escapeClosesList(event) {
	// Where the page draws the list, the keyboard is on one of its options.
	const target = event?.target;
	const select = target?.tagName === "OPTION" ? target.closest("select") : target;
	if (select?.tagName !== "SELECT") return false;
	try {
		return select.matches(":open");
	} catch {
		return true;
	}
}

// pageBlocked says whether a dialog covers the page (a question, Go to): its
// keys are its own then, and the panels under it stay as they are.
export const pageBlocked = () => (globalThis.document?.querySelectorAll?.("dialog:modal")?.length || 0) > 0;

// keyboardOnGrid says whether the keyboard is on a cell as a panel opens: a
// command run from there (the palette gives the keyboard back first) is not
// the toolbar's button, so Escape goes back to the cell.
export const keyboardOnGrid = () => {
	const active = globalThis.document?.activeElement;
	return Boolean(active && elements.grid?.contains?.(active));
};

// keyboardInPanel says whether the keyboard is in a panel beside the grid
// (Query history, Filter and the like) that Escape closes before it stops the
// work going on behind it. The pivot panel is not one: the pivot it builds is
// what Escape stops there.
export const keyboardInPanel = () => {
	const active = globalThis.document?.activeElement;
	if (!active?.closest) return false;
	return Boolean(active.closest("dialog[open]")) || [elements.filterPanel, elements.columnsPanel, elements.columnStatsPanel, elements.conditionalFormatPanel].some((panel) => panel?.hidden === false && panel.contains(active));
};

// resetPanels is for tests.
export function resetPanels() {
	closers.clear();
}
