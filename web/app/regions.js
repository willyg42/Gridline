// F6 and Shift+F6 move focus between the page's regions, so a keyboard user
// can leave the grid, which keeps Tab and the arrows for moving between
// cells (WCAG 2.1.2, 2.4.1). See regions-model.js for the order.
import { nextRegion } from "./regions-model.js";

const usable = (element) => Boolean(element?.isConnected && element.getClientRects().length && !element.closest("[hidden], [inert]") && !element.disabled && element.tabIndex >= 0);
const firstUsable = (root) => (root ? [...root.querySelectorAll("button, select, input, textarea, [tabindex='0']")].find(usable) || null : null);

// Each region: the element that holds it, and where focus lands in it.
function regions() {
	const panel = [...document.querySelectorAll("#columnsPanel, #filterPanel, #pivotPanel")].find((element) => !element.hidden && element.getClientRects().length);
	return {
		header: { root: document.querySelector(".topbar-actions"), target: () => firstUsable(document.querySelector(".topbar-actions")) },
		toolbar: { root: document.querySelector(".toolbar"), target: () => firstUsable(document.querySelector(".toolbar")) },
		formula: { root: document.querySelector(".formula-bar"), target: () => document.getElementById("formulaValue") },
		grid: { root: document.getElementById("gridWrap"), target: () => document.getElementById("gridWrap") },
		// The charts under a pivot: the first chart's controls, else the strip's toggle.
		charts: { root: document.getElementById("chartDock"), target: () => firstUsable(document.getElementById("chartCards")) || firstUsable(document.getElementById("chartDock")) },
		// A side panel: its search box (the pivot's fields), where opening it
		// puts the keyboard, else its first control.
		panel: { root: panel, target: () => [...(panel?.querySelectorAll("input[type='search']") || [])].find(usable) || firstUsable(panel) },
		tabs: { root: document.querySelector(".sheet-tabs"), target: () => document.querySelector('#sheetTabs [aria-selected="true"]') || firstUsable(document.querySelector(".sheet-tabs")) },
		// The status bar is the footer past the sheet tabs: zoom and paging.
		status: { root: document.querySelector(".zoom-control")?.parentElement, contains: (element) => Boolean(element.closest(".zoom-control, .pagination, #columnStatsButton")), target: () => firstUsable(document.querySelector(".zoom-control")) || firstUsable(document.querySelector(".pagination")) },
	};
}

// moveToRegion handles F6 and Shift+F6; it returns true when it moved focus.
export function moveToRegion(backwards) {
	const all = regions();
	const shown = Object.keys(all).filter((name) => usable(all[name].target?.()));
	const active = document.activeElement;
	const within = (name) => Boolean(active && (all[name].contains ? all[name].contains(active) : all[name].root?.contains(active)));
	const current = Object.keys(all).find(within) || "";
	const next = nextRegion(current, shown, backwards);
	const target = next ? all[next].target() : null;
	if (!target) return false;
	target.focus();
	return true;
}
