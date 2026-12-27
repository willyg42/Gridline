// F6 and Shift+F6 move focus between the page's regions, so a keyboard user
// can leave the grid, which keeps Tab and the arrows for moving between
// cells (WCAG 2.1.2, 2.4.1). See regions-model.js for the order.
import { nextRegion } from "./regions-model.js";

const usable = (element) => Boolean(element?.isConnected && element.getClientRects().length && !element.closest("[hidden], [inert]") && !element.disabled && element.tabIndex >= 0);
const firstUsable = (root) => (root ? [...root.querySelectorAll("button, select, input, textarea, [tabindex='0']")].find(usable) || null : null);

// openPanel is the side panel shown: a settings dialog docked beside the grid
// (Insert chart, a value's settings) lies over the Pivot panel, so it is first.
const shownPanel = (selector) => [...document.querySelectorAll(selector)].find((element) => !element.hidden && element.getClientRects().length);
const openPanel = () => shownPanel("dialog.docked-panel[open]") || shownPanel("#columnsPanel, #filterPanel, #pivotPanel, #conditionalFormatPanel, #columnStatsPanel");

// panelHome is where the keyboard lands in a panel: its search box, or the
// field it opens on, else its first control.
function panelHome(panel) {
	const search = [...(panel?.querySelectorAll("input[type='search']") || [])].find(usable);
	if (search) return search;
	return [...(panel?.querySelectorAll("#conditionalColumn, #chartTitle, #calculatedColumnName, #pivotValueName") || [])].find(usable) || firstUsable(panel);
}

// The panel each command's control opens, for a command run again.
const panelOf = { columnsButton: "#columnsPanel", filterButton: "#filterPanel", pivotButton: "#pivotPanel", conditionalFormatButton: "#conditionalFormatPanel", columnStatsButton: "#columnStatsPanel", runHistoryButton: "#runHistoryDialog", chartButton: "#chartDialog" };

// focusPanelOf puts the keyboard in the panel `control` opens, if it is open
// already, and says whether it was: a command run again goes to its panel
// rather than closing it, as pressing the button does.
export function focusPanelOf(control) {
	const panel = panelOf[control?.id] ? shownPanel(panelOf[control.id]) : null;
	const home = panelHome(panel);
	if (!home) return false;
	home.focus();
	return true;
}

// Each region: the element that holds it, and where focus lands in it.
function regions() {
	const panel = openPanel();
	return {
		header: { root: document.querySelector(".topbar-actions"), target: () => firstUsable(document.querySelector(".topbar-actions")) },
		toolbar: { root: document.querySelector(".toolbar"), target: () => firstUsable(document.querySelector(".toolbar")) },
		formula: { root: document.querySelector(".formula-bar"), target: () => document.getElementById("formulaValue") },
		// The bar over an out-of-date pivot, while it offers Update.
		update: { root: document.getElementById("pivotBanner"), target: () => document.getElementById("pivotStaleButton") },
		// A new worksheet's choice of table: its search box.
		picker: { root: document.getElementById("sourceSetup"), target: () => [document.getElementById("sourceSearchInput")].find(usable) || firstUsable(document.getElementById("sourceSetup")) },
		grid: { root: document.getElementById("gridWrap"), target: () => document.getElementById("gridWrap") },
		// The charts under a pivot: the first chart's controls, else the strip's toggle.
		charts: { root: document.getElementById("chartDock"), target: () => firstUsable(document.getElementById("chartCards")) || firstUsable(document.getElementById("chartDock")) },
		// A side panel: its search box (the pivot's fields), where opening it
		// puts the keyboard, else its first control.
		panel: { root: panel, target: () => panelHome(panel) },
		tabs: { root: document.querySelector(".sheet-tabs"), target: () => document.querySelector('#sheetTabs [aria-selected="true"]') || firstUsable(document.querySelector(".sheet-tabs")) },
		// The status bar is the footer past the sheet tabs: zoom and paging.
		status: { root: document.querySelector(".zoom-control")?.parentElement, contains: (element) => Boolean(element.closest(".zoom-control, .pagination, .selection-area")), target: () => firstUsable(document.querySelector(".zoom-control")) || firstUsable(document.querySelector(".pagination")) },
	};
}

// regionAbove is the last region shown that comes before a control outside
// them all in the page, or "" for one in a dialog or with none before it.
function regionAbove(active, all, shown) {
	if (!active || active === document.body || active.closest("dialog")) return "";
	const before = (one, other) => Boolean(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
	let above = "";
	for (const name of shown) {
		const { root } = all[name];
		if (root && before(root, active) && (!above || before(all[above].root, root))) above = name;
	}
	return above;
}

// moveToRegion handles F6 and Shift+F6; it returns true when it moved focus.
export function moveToRegion(backwards) {
	const all = regions();
	const shown = Object.keys(all).filter((name) => usable(all[name].target?.()));
	const active = document.activeElement;
	const within = (name) => Boolean(active && (all[name].contains ? all[name].contains(active) : all[name].root?.contains(active)));
	const current = Object.keys(all).find(within) || "";
	const above = current ? "" : regionAbove(active, all, shown);
	const next = nextRegion(current || above, shown, backwards, Boolean(above));
	const target = next ? all[next].target() : null;
	if (!target) return false;
	target.focus();
	return true;
}
