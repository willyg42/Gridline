// The Views menu: named views of the table on this worksheet, each a saved
// sort, filters and search, to switch between on one worksheet. Choosing one
// reads its rows as any sort or filter change does, so Ctrl+Z goes back. The
// views are kept with the table in the workbook (saved-views-model.js has the
// rules); which one was chosen last is not.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable } from "./workbook-access.js";
import { showQueryDefinition } from "./query-history.js";
import { showToast } from "./toast.js";
import { addTypeAhead } from "./menu-type-ahead.js";
import { withVisibility } from "./column-layout.js";
import { restrictedKeys } from "./restricted-columns.js";
import { layoutSnapshot, recordLayoutChange } from "./layout-history.js";
import { renderColumnPanel } from "./columns-panel.js";
import { columnsToChange, currentView, withNewColumns, maximumSavedViews, normalizeSavedViews, renamedView, sameDefinition, updatedView, viewDefinition, viewNameProblem, viewSummary, withColumnsAdded, withSavedView, withoutView } from "./saved-views-model.js";

// The view last chosen, by table: runtime only.
const chosen = new Map();
let dialogMode = "save";

// (A column made since a view was saved, and deleted again, is not left out of it.)
const tableViews = (table = activeConnectedTable()) => {
	const made = new Set(((table && table === activeConnectedTable() ? state.calculatedColumns : table?.calculatedColumns) || []).map((column) => column.key));
	return normalizeSavedViews(table?.savedViews).map((view) => (view.definition.newer ? { ...view, definition: viewDefinition({ ...view.definition, newer: view.definition.newer.filter((key) => made.has(key)) }) } : view));
};
const onScreen = () => viewDefinition({ ...state, hidden: state.columnLayout?.hidden || [] });
const columnLabel = (key) => {
	const column = [...(state.availableColumns || []), ...(state.page?.columns || [])].find((candidate) => candidate.key === key);
	return column?.label || column?.name || key;
};

// chosenView is the view the menu's Update, Rename and Delete act on: the one
// on screen, or the one last chosen while it still exists.
function chosenView(views, table) {
	const shown = currentView(views, onScreen(), chosen.get(table?.id), state.columnLayout?.restricted);
	return shown || views.find((view) => view.id === chosen.get(table?.id)) || null;
}

// shownViewName is the name of the saved view on screen, or "".
export const shownViewName = (table = activeConnectedTable()) => currentView(tableViews(table), onScreen(), chosen.get(table?.id), state.columnLayout?.restricted)?.name || "";

// shownView is that view itself, or null, and viewsOf a table's views.
export const shownView = (table = activeConnectedTable()) => currentView(tableViews(table), onScreen(), chosen.get(table?.id), state.columnLayout?.restricted);
export const viewsOf = (table) => tableViews(table);

// leaveOutOfViews keeps calculated columns just made (`keys`) out of the views
// saved before them, and gives the message that says so, "" without views. The
// view they were made on goes on being the one the menu updates.
export function leaveOutOfViews(keys, names) {
	const table = activeConnectedTable();
	const views = tableViews(table);
	if (!views.some((view) => view.definition.hidden)) return "";
	const shown = chosenView(views, table);
	if (shown) chosen.set(table.id, shown.id);
	table.savedViews = withNewColumns(views, keys);
	renderViewsMenu();
	const are = names.length === 1 ? "is" : "are";
	return `${names.join(", ")} ${are} on this sheet, not in its saved views.${shown?.definition.hidden ? ` Views › Update “${shown.name}” adds ${names.length === 1 ? "it" : "them"} to that one.` : ""}`;
}

// madeFor are the columns made since `view` was saved that the sheet shows
// while that view is the one being worked on.
export function madeFor(view, table = activeConnectedTable()) {
	const hidden = new Set([...(state.columnLayout?.hidden || []), ...(state.columnLayout?.restricted || [])]);
	const keys = (view?.definition.newer || []).filter((key) => !hidden.has(key));
	if (!keys.length) return [];
	const same = currentView([{ ...view, definition: withColumnsAdded(view.definition, keys) }], onScreen(), "", state.columnLayout?.restricted);
	return same || chosen.get(table?.id) === view.id ? keys : [];
}

// keepView puts `definition` in the place of a view's own.
export function keepView(id, definition) {
	const table = activeConnectedTable();
	storeViews(table, updatedView(tableViews(table), id, definition));
}

function storeViews(table, views, message) {
	table.savedViews = views;
	actions.persistWorkbook();
	renderViewsMenu();
	if (message) showToast(message);
}

// renderViewsMenu shows the view on screen on the button, and lists the views.
export function renderViewsMenu() {
	if (!elements.viewsMenu) return;
	const table = activeConnectedTable();
	const views = tableViews(table);
	const shown = currentView(views, onScreen(), chosen.get(table?.id), state.columnLayout?.restricted);
	elements.viewsMenuLabel.textContent = shown ? shown.name : "Views";
	// The button keeps its width; the whole name is on hover.
	elements.viewsMenuLabel.title = shown ? shown.name : "";
	elements.viewsMenuButton.classList.toggle("active", Boolean(shown));
	if (!elements.viewsMenu.open) return;
	elements.savedViewsList.replaceChildren(...views.map((view) => {
		const item = document.createElement("button");
		item.type = "button";
		item.className = "menu-item saved-view-item";
		item.setAttribute("role", "menuitemradio");
		item.setAttribute("aria-checked", String(view === shown));
		item.dataset.viewId = view.id;
		const name = document.createElement("span");
		name.className = "saved-view-name";
		name.textContent = view.name;
		const summary = document.createElement("small");
		summary.textContent = viewSummary(view.definition, columnLabel, restrictedKeys(state.columnLayout));
		item.append(name, summary);
		return item;
	}));
	elements.savedViewsEmpty.hidden = views.length > 0;
	const full = views.length >= maximumSavedViews;
	elements.saveViewButton.disabled = full;
	elements.saveViewButton.title = full ? `A table keeps up to ${maximumSavedViews} views. Delete one to save another.` : "";
	const target = chosenView(views, table);
	for (const button of [elements.updateViewButton, elements.renameViewButton, elements.deleteViewButton]) button.hidden = !target;
	if (target) {
		elements.updateViewButton.textContent = `Update “${target.name}” to what is on screen`;
		elements.updateViewButton.hidden = sameDefinition(target.definition, onScreen());
		elements.renameViewButton.textContent = `Rename “${target.name}”…`;
		elements.deleteViewButton.textContent = `Delete “${target.name}”`;
	}
	elements.showAllRowsButton.disabled = sameDefinition(onScreen(), {});
}

function closeMenu() {
	if (elements.viewsMenu) elements.viewsMenu.open = false;
}

// chooseView shows a saved view's rows.
export function chooseView(id) {
	const table = activeConnectedTable();
	const view = tableViews(table).find((candidate) => candidate.id === id);
	if (!table || !view) return;
	chosen.set(table.id, view.id);
	closeMenu();
	if (sameDefinition(view.definition, onScreen())) {
		renderViewsMenu();
		return;
	}
	// Its hidden columns first, so the one read from Snowflake reads only what it shows.
	const { show, hide } = columnsToChange(view.definition, state.columnLayout?.hidden, (state.columnLayout?.order || []));
	if (show.length || hide.length) {
		const before = layoutSnapshot(state.columnLayout);
		let layout = { ...state.columnLayout };
		for (const key of show) layout = { ...layout, ...withVisibility(layout, key, true) };
		for (const key of hide) layout = { ...layout, ...(withVisibility(layout, key, false) || {}) };
		Object.assign(state.columnLayout, { hidden: layout.hidden, pinned: layout.pinned });
		recordLayoutChange(before);
		actions.persistWorkbook();
		renderColumnPanel();
	}
	showQueryDefinition(view.definition, `Showing view ${view.name}…`);
	renderViewsMenu();
}

function openDialog(mode) {
	const table = activeConnectedTable();
	const views = tableViews(table);
	const target = chosenView(views, table);
	dialogMode = mode;
	closeMenu();
	elements.savedViewDialogTitle.textContent = mode === "rename" ? "Rename view" : "Save view";
	elements.submitSavedViewButton.textContent = mode === "rename" ? "Rename" : "Save";
	elements.savedViewName.value = mode === "rename" ? target?.name || "" : `View ${views.length + 1}`;
	elements.savedViewHint.textContent = "";
	elements.savedViewDialog.showModal();
	elements.savedViewName.select();
}

function submitDialog(event) {
	event.preventDefault();
	const table = activeConnectedTable();
	if (!table) return;
	const views = tableViews(table);
	const target = dialogMode === "rename" ? chosenView(views, table) : null;
	const name = elements.savedViewName.value.trim();
	const problem = viewNameProblem(views, name, target?.id || "");
	if (problem) {
		elements.savedViewHint.textContent = problem;
		elements.savedViewName.focus();
		return;
	}
	elements.savedViewDialog.close();
	if (target) {
		storeViews(table, renamedView(views, target.id, name), `Renamed view to ${name}`);
		return;
	}
	const id = crypto.randomUUID();
	chosen.set(table.id, id);
	storeViews(table, withSavedView(views, { id, name, definition: onScreen() }), `Saved view ${name}`);
}

function updateChosen() {
	const table = activeConnectedTable();
	const views = tableViews(table);
	const target = chosenView(views, table);
	if (!target) return;
	storeViews(table, updatedView(views, target.id, onScreen()), `Updated view ${target.name}`);
}

function deleteChosen() {
	const table = activeConnectedTable();
	const views = tableViews(table);
	const target = chosenView(views, table);
	if (!target) return;
	const index = views.indexOf(target);
	storeViews(table, withoutView(views, target.id));
	chosen.delete(table.id);
	// Put back where it was, if asked.
	showToast(`Deleted view ${target.name}`, { label: "Undo", run: () => {
		const now = tableViews(table);
		if (now.some((view) => view.name.toLowerCase() === target.name.toLowerCase())) return;
		storeViews(table, [...now.slice(0, index), target, ...now.slice(index)]);
	} });
}

function showAllRows() {
	closeMenu();
	if (sameDefinition(onScreen(), {})) return;
	showQueryDefinition({}, "Showing all rows…");
	renderViewsMenu();
}

export function registerSavedViews() {
	const menu = elements.viewsMenu;
	if (!menu) return;
	menu.addEventListener("toggle", () => {
		renderViewsMenu();
		if (menu.open) elements.viewsMenuList.querySelector(".saved-view-item[aria-checked='true'], .menu-item:not([disabled]):not([hidden])")?.focus();
	});
	elements.savedViewsList.addEventListener("click", (event) => {
		const item = event.target.closest(".saved-view-item");
		if (item) chooseView(item.dataset.viewId);
	});
	elements.saveViewButton.addEventListener("click", () => openDialog("save"));
	elements.renameViewButton.addEventListener("click", () => openDialog("rename"));
	elements.updateViewButton.addEventListener("click", () => {
		closeMenu();
		updateChosen();
	});
	elements.deleteViewButton.addEventListener("click", () => {
		closeMenu();
		deleteChosen();
	});
	elements.showAllRowsButton.addEventListener("click", showAllRows);
	elements.savedViewForm.addEventListener("submit", submitDialog);
	elements.cancelSavedViewButton.addEventListener("click", () => elements.savedViewDialog.close());
	elements.savedViewName.addEventListener("input", () => {
		elements.savedViewHint.textContent = "";
	});
	const menuItems = () => [...elements.viewsMenuList.querySelectorAll(".menu-item")].filter((item) => !item.disabled && !item.hidden);
	addTypeAhead(elements.viewsMenuList, menuItems);
	// Arrow keys move through the menu; Escape closes it.
	elements.viewsMenuList.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			closeMenu();
			elements.viewsMenuButton.focus();
			return;
		}
		if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
		const items = menuItems();
		if (!items.length) return;
		event.preventDefault();
		const index = items.indexOf(document.activeElement);
		const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
		items[next].focus();
	});
	elements.viewsMenuButton.addEventListener("keydown", (event) => {
		if (event.key !== "ArrowDown") return;
		event.preventDefault();
		menu.open = true;
	});
	document.addEventListener("click", (event) => {
		if (menu.open && !menu.contains(event.target)) closeMenu();
	});
}
