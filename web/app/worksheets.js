// The worksheet tabs: showing, adding, switching, renaming, and deleting
// worksheets. Switching saves the live state into the worksheet being left and
// loads the one being entered (see worksheet-state.js for exactly what), then
// shows its data, or the source picker if it has none yet.
import { sharedRestrictions, withSharedRestrictions } from "./restricted-columns.js";
import { buildOverFilters, hideRestrictedPivot } from "./pivot-panel.js";
import { takeHeldSteps } from "./restriction-steps.js";
import { hideLoadFailure } from "./load-error.js";
import { normalizeValidations } from "./validation-model.js";
import { forgetValidationView } from "./validation.js";
import { setUnavailable } from "./availability.js";
import { connectedTableForWorksheet, createWorksheet, emptyColumnLayout } from "./globals.js";
import { elements } from "./elements.js";
import { applyZoom, validZoom } from "./zoom.js";
import { closeOtherPanels } from "./panels.js";
import { updateSearchScope } from "./search-scope-view.js";
import { addedCalculatedColumns, followedScope, otherFilters, scopeDiffers } from "./pivot-follow.js";
import { warehouseCalculatedColumnMetadata } from "./calculated-columns.js";
import { updateFollowBar } from "./follow-bar.js";
import { state } from "./state.js";
import { recallSourceInfo } from "./freshness.js";
import { actions } from "./actions.js";
import { activeConnectedTable, activeWorksheet } from "./workbook-access.js";
import { renderFilterControls } from "./filters-panel.js";
import { loadAsyncExactCount } from "./row-count.js";
import { newCursorHistory } from "./paging.js";
import { freshRuntime, isPivotActive, savedCollapsed, snapshotRuntime } from "./worksheet-state.js";
import { cancelledWorksheetTarget, duplicatedWorksheet, movedWorksheets, nextWorksheetNumber, renamedWorksheetName, worksheetAfterDelete } from "./worksheet-names.js";
import { openSheetTabMenu } from "./sheet-tab-menu.js";
import { adjacentSheet, tabMove } from "./sheet-tab-keys.js";
import { findWorksheet } from "./sheet-references.js";
import { renameSheetInFormulas } from "./sheet-rename.js";
import { titleWorksheet } from "./page-title.js";
import { normalizeNames } from "./defined-names.js";
import { renderNameOptions } from "./name-manager.js";
import { openProtectDialog, renderProtection, unprotectActiveWorksheet } from "./protection.js";
import { normalizeProtection, worksheetLockLabel } from "./protection-model.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { calculatedColumnSpecs, sheetRangesSignature } from "./calculated-specs.js";
import { announceFirst } from "./announce.js";
import { setLiveText } from "./live-text.js";
import { renderFormulaError } from "./grid-selection.js";

export function renderWorksheetName() {
	elements.activeViewName.textContent = state.worksheetName;
	titleWorksheet(state.worksheetName);
	elements.deleteSheet.title = `Delete ${state.worksheetName}`;
	setUnavailable(elements.deleteSheet, state.worksheets.length === 1 ? "A workbook must contain at least one worksheet" : "");
	elements.sheetTabs.replaceChildren();
	state.worksheets.forEach((sheet) => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "sheet-tab";
		// A tab list: one Tab stop, the open sheet; arrows move along the rest.
		const active = sheet.id === state.activeWorksheetId;
		button.setAttribute("role", "tab");
		button.setAttribute("aria-selected", String(active));
		button.tabIndex = active ? 0 : -1;
		button.dataset.worksheetId = sheet.id;
		if (active) button.classList.add("active");
		button.textContent = sheet.id === state.activeWorksheetId ? state.worksheetName : sheet.name;
		button.title = "Double-click to rename · right-click for more";
		const lock = worksheetLockLabel(normalizeProtection(sheet.protection));
		if (lock) {
			button.classList.add("protected");
			button.setAttribute("aria-description", lock);
			button.title = `${lock} · ${button.title}`;
		}
		button.addEventListener("click", (event) => {
			switchWorksheet(sheet.id);
			// Opened with Enter or Space (no pointer), focus stays on the tabs, now redrawn.
			if (event.detail === 0) elements.sheetTabs.querySelector('[aria-selected="true"]')?.focus();
		});
		button.addEventListener("dblclick", beginWorksheetRename);
		button.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			openSheetMenu(sheet.id, event.clientX, event.clientY);
		});
		elements.sheetTabs.append(button);
	});
	renderProtection();
	revealActiveTab();
}

// revealActiveTab scrolls the strip, when it holds more tabs than it shows, so
// the open sheet's tab is in view.
function revealActiveTab() {
	const strip = elements.sheetTabs;
	const tab = strip.querySelector?.('[aria-selected="true"]');
	const [box, at] = [strip.getBoundingClientRect?.(), tab?.getBoundingClientRect?.()];
	if (!box?.width || !at?.width) return;
	const actions = [elements.renameSheet, elements.deleteSheet];
	const room = actions.reduce((total, button) => total + (button.offsetWidth || 0), 0);
	if (tab.style) tab.style.marginRight = `${room}px`;
	if (at.left < box.left || at.width + room > box.width) strip.scrollLeft += at.left - box.left;
	else if (at.right + room > box.right) strip.scrollLeft += at.right + room - box.right;
	placeTabActions();
}

// placeTabActions puts rename and delete, which act on the open sheet, beside
// its tab, in the room left after it. They stay outside the list of tabs.
function placeTabActions() {
	const strip = elements.sheetTabs;
	const tab = strip.querySelector?.('[aria-selected="true"]');
	const parent = strip.parentElement?.getBoundingClientRect?.();
	const [box, at] = [strip.getBoundingClientRect?.(), tab?.getBoundingClientRect?.()];
	if (!parent || !box?.width || !at?.width) return;
	let left = at.right - parent.left;
	for (const button of [elements.renameSheet, elements.deleteSheet]) {
		button.style.left = `${left}px`;
		button.style.visibility = at.right < box.left || at.right > box.right ? "hidden" : "";
		left += button.offsetWidth;
	}
}

function beginWorksheetRename() {
	elements.sheetNameInput.value = state.worksheetName;
	elements.sheetTabs.querySelector(".active")?.setAttribute("hidden", "");
	elements.renameSheet.hidden = true;
	elements.deleteSheet.hidden = true;
	elements.sheetNameInput.hidden = false;
	elements.sheetNameInput.focus();
	elements.sheetNameInput.select();
}

// headingFollowsTab says whether a sheet's heading is renamed with its tab: a
// blank sheet's always (it has no table of its own), and a pivot sheet's
// while it still has the name it was made with ("SALES pivot") or the tab's.
export function headingFollowsTab(table, previousTabName = "") {
	if (!table) return false;
	if (isBlankSheetSource(table.source)) return true;
	return table.pivotSheet === true && (/\spivot$/i.test(String(table.name || "")) || table.name === previousTabName);
}

// renameActiveWorksheet gives the active worksheet a new name, ignoring a blank
// one. A blank sheet has no table of its own, so its heading is the sheet's
// name and changes with it; so does a pivot sheet's made-up heading.
export function renameActiveWorksheet(input) {
	const nextName = renamedWorksheetName(input);
	if (!nextName) return false;
	const previous = activeWorksheet().name;
	const named = findWorksheet(state.worksheets, previous) === activeWorksheet();
	state.worksheetName = nextName;
	activeWorksheet().name = nextName;
	// Formulas that read this worksheet by name go on reading it.
	if (named && nextName !== previous) renameSheetInFormulas(previous, nextName);
	const table = activeConnectedTable();
	if (headingFollowsTab(table, previous)) {
		table.name = nextName;
		if (document.activeElement !== elements.connectedTableName) elements.connectedTableName.value = nextName;
		elements.connectedTableName.closest?.("h1")?.setAttribute("aria-label", nextName);
	}
	actions.persistWorkbook();
	renderWorksheetName();
	return true;
}

function finishWorksheetRename(save = true) {
	if (elements.sheetNameInput.hidden) return;
	if (save) {
		renameActiveWorksheet(elements.sheetNameInput.value);
	}
	elements.sheetNameInput.hidden = true;
	elements.renameSheet.hidden = false;
	elements.deleteSheet.hidden = false;
	renderWorksheetName();
}

// saveWorksheetTable copies what is saved with a workbook (the name, source,
// column layout, view, and the cell overlays) from the live state onto the
// active worksheet and its table. It is used both when leaving a worksheet and
// whenever the workbook is saved to browser storage.
export function saveWorksheetTable() {
	const sheet = activeWorksheet();
	const table = activeConnectedTable();
	if (sheet) sheet.name = state.worksheetName;
	if (table) {
		table.source = state.source;
		table.columnLayout = state.columnLayout;
		table.view = { sort: state.sort, direction: state.direction, thenBy: state.thenBy, search: state.search, searchColumns: state.searchColumns, filters: state.filters, unique: state.unique === true, pageSize: state.pageSize, zoom: state.zoom, ...(state.print ? { print: state.print } : {}), pivot: state.pivot };
		table.formulas = state.formulas;
		table.values = state.values;
		table.formats = state.formats;
		table.notes = state.notes;
		table.conditionalFormats = state.conditionalFormats;
		table.validations = state.validations;
		table.calculatedColumns = state.calculatedColumns;
		table.names = state.names;
		table.pivotCollapsed = savedCollapsed(state);
	}
	return { sheet, table };
}

// captureActiveRuntime also keeps the transient state (loaded pages, selection,
// undo history, scroll position), so the worksheet comes back exactly as it was
// when it is shown again in this session.
function captureActiveRuntime() {
	const { sheet, table } = saveWorksheetTable();
	if (!sheet || !table) return;
	table.runtime = snapshotRuntime(state, elements.grid.scrollTop, elements.grid.scrollLeft);
}

// followDataWorksheet brings the filters of a pivot worksheet with no pivot
// yet up to date with the worksheet it follows. When they differ, the pages it
// had loaded were read with the old ones, so it starts from its saved view
// rather than its remembered runtime. A pivot keeps the filters it has.
function followDataWorksheet(table) {
	if (isPivotActive(table.view?.pivot)) return;
	const scope = followedScope(table, state.worksheets, connectedTableForWorksheet);
	if (!scope) return;
	if (scope.unlink) {
		table.followsWorksheetId = "";
		table.followPaused = false;
		return;
	}
	const current = table.runtime || table.view;
	if (!scopeDiffers(current, scope)) return;
	table.view = { ...table.view, filters: structuredClone(scope.filters) };
	table.runtime = null;
}

// followDataColumns adds to a pivot worksheet the calculated columns its data
// worksheet has gained since, so its field list offers them.
function followDataColumns(table) {
	const added = addedCalculatedColumns(table, state.worksheets, connectedTableForWorksheet);
	if (!added.length) return;
	table.calculatedColumns = [...(table.calculatedColumns || []), ...added.map((column) => ({ ...column }))];
	const columns = table.runtime?.availableColumns;
	if (columns?.length) table.runtime = { ...table.runtime, availableColumns: [...columns, ...added.map(warehouseCalculatedColumnMetadata)] };
	// What the sheet remembers of its columns is taken back when it is shown:
	// left without the new ones, its pivot would not know them.
	if (table.runtime?.calculatedColumns) table.runtime = { ...table.runtime, calculatedColumns: table.calculatedColumns };
}

// followActiveDataColumns does the same for the sheet open when the page
// loads.
export function followActiveDataColumns() {
	const table = activeConnectedTable();
	if (!table) return;
	table.calculatedColumns = state.calculatedColumns;
	followDataColumns(table);
	state.calculatedColumns = table.calculatedColumns;
}

// showWorksheet makes `sheet` the active worksheet: loads its saved state (or a
// fresh one the first time) and then shows its data, or the source picker if it
// has no source yet. Adding and switching differ only in how the sheet arrives.
function showWorksheet(sheet) {
	// A panel's settings belong to the worksheet it was opened on.
	closeOtherPanels("");
	// Going to another sheet says which, as a tab strip is read: its name
	// and place, before the rows it shows.
	const switched = Boolean(state.activeWorksheetId) && state.activeWorksheetId !== sheet.id;
	state.activeWorksheetId = sheet.id;
	if (switched) announceFirst(`${sheet.name}, sheet ${state.worksheets.indexOf(sheet) + 1} of ${state.worksheets.length}`);
	state.selectedChartId = "";
	// The last sheet's picked cells are not this one's: their sum goes until
	// this sheet draws its own selection.
	setLiveText(elements.selectionSummary, "", { quiet: true });
	// Nor is the error its active cell showed.
	renderFormulaError(null);
	elements.chartCards.replaceChildren();
	elements.chartDock.hidden = true;
	const table = connectedTableForWorksheet(sheet);
	followDataWorksheet(table);
	followDataColumns(table);
	state.worksheetName = sheet.name;
	state.activeConnectedTableId = table.id;
	state.source = table.source;
	// A column restricted on another sheet of this table is restricted here too
	// (a sheet made before the restriction), and its pages are read again without it.
	const shared = withSharedRestrictions(table.columnLayout || emptyColumnLayout(), sharedRestrictions(state.worksheets, table.source, table));
	if (shared) {
		table.columnLayout = shared;
		table.runtime = null;
	}
	state.columnLayout = table.columnLayout || emptyColumnLayout();
	state.formulas = table.formulas || {};
	state.values = table.values || {};
	state.formats = table.formats || {};
	state.notes = table.notes || {};
	state.conditionalFormats = table.conditionalFormats || [];
	state.validations = normalizeValidations(table.validations);
	forgetValidationView();
	state.calculatedColumns = table.calculatedColumns || [];
	state.names = normalizeNames(table.names);
	renderNameOptions();
	state.calculatedColumnCache.clear();
	state.connectedTableError = "";
	hideLoadFailure();
	Object.assign(state, table.runtime || freshRuntime({ view: table.view, columnLayout: state.columnLayout, pivotCollapsed: table.pivotCollapsed }));
	// A restriction made on another sheet that changed this one is its last step.
	state.editUndo.push(...takeHeldSteps(table));
	// Read before a column was restricted on another sheet: read again without it.
	hideRestrictedPivot();
	if (!state.countState) state.countState = state.exactCount !== null ? "ready" : "idle";
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualRenderFrame = 0;
	state.edgeNavigationPending = false;
	actions.updateLocationHistoryControls();
	elements.search.value = state.search;
	// What is known of this sheet's table (the demo's costs nothing), before
	// anything below asks whether a read needs agreeing to.
	recallSourceInfo();
	updateSearchScope();
	elements.pageSize.value = String(state.pageSize);
	state.zoom = validZoom(table.view?.zoom);
	state.print = table.view?.print || null;
	applyZoom();
	renderWorksheetName();
	updateFollowBar();
	actions.persistWorkbook();
	// A lookup into a blank sheet that has changed since this page was read
	// reads the page again, so the column shows the sheet as it is now.
	const sheetsChanged = Boolean(state.page && state.page.sheetRanges !== undefined && state.page.sheetRanges !== sheetRangesSignature(calculatedColumnSpecs(state.calculatedColumns, state.worksheets)));
	if (sheetsChanged) {
		elements.sourceSetup.hidden = true;
		actions.loadPage("", { pageIndex: 1, history: newCursorHistory(), message: "Reading the changed sheet values…" });
	} else if (state.page) {
		elements.sourceSetup.hidden = true;
		actions.render();
		elements.grid.scrollTop = state.gridScrollTop || 0;
		// Across too, so the active cell (J1, say) is where it was left.
		elements.grid.scrollLeft = state.gridScrollLeft || 0;
		state.lastGridScrollTop = elements.grid.scrollTop;
		actions.renderVirtualRows(true);
		if (state.page.countMode === "async" && state.exactCount === null) loadAsyncExactCount(state.countState === "idle");
		if (isPivotActive(state.pivot) && !state.pivotResult) actions.loadPivot({ automatic: true });
	} else if (state.source) {
		elements.sourceSetup.hidden = true;
		actions.loadPage("", { pageIndex: 1, history: newCursorHistory() });
	} else {
		// Nothing to draw yet: clear the previous worksheet's banners and filter chips.
		elements.pivotBanner.hidden = true;
		renderFilterControls();
		elements.cancelNewWorksheet.hidden = !cancelTarget();
		actions.showSourceSetup();
	}
}

// useDataFilters builds the open pivot over its data worksheet's filters as
// they are now, as one step.
function useDataFilters() {
	const other = otherFilters(activeConnectedTable(), state, state.worksheets, connectedTableForWorksheet);
	if (!other) return;
	// The button goes once they agree: the grid keeps the keyboard.
	elements.grid.focus({ preventScroll: true });
	buildOverFilters(other.filters, "Filter", `Building the pivot with ${other.sheet.name}'s filters…`);
}

// relinkPivot is the button of the line above the grid. A worksheet with no
// pivot yet follows its data worksheet's filters again: showing it again
// applies them the same way a switch back to it would.
export function relinkPivot() {
	if (isPivotActive(state.pivot)) {
		useDataFilters();
		return;
	}
	const { sheet, table } = saveWorksheetTable();
	if (!sheet || !table?.followPaused) return;
	actions.invalidateAsyncRequests();
	captureActiveRuntime();
	table.followPaused = false;
	showWorksheet(sheet);
	actions.showToast("This worksheet follows its data worksheet's filters again");
}

export function switchWorksheet(id) {
	if (id === state.activeWorksheetId) return;
	actions.invalidateAsyncRequests();
	captureActiveRuntime();
	showWorksheet(state.worksheets.find((sheet) => sheet.id === id));
}

// The sheet last added with +, and the sheet it was added from, so choosing
// no table (Cancel or Escape) goes back.
let addedWorksheet = null;

export function addWorksheet() {
	actions.invalidateAsyncRequests();
	captureActiveRuntime();
	const sheet = createWorksheet(nextWorksheetNumber(state.worksheets));
	addedWorksheet = { id: sheet.id, returnTo: state.activeWorksheetId };
	state.worksheets.push(sheet);
	showWorksheet(sheet);
	// Ready to search for the table, as a new file dialog is.
	elements.sourceSearchInput?.focus({ preventScroll: true });
}

function cancelTarget() {
	return cancelledWorksheetTarget(state.worksheets, addedWorksheet, state.activeWorksheetId, Boolean(state.source));
}

// cancelNewWorksheet removes a sheet just added with + that has no table yet
// and shows the sheet it was added from. It reports whether it did.
export function cancelNewWorksheet() {
	const target = cancelTarget();
	if (!target) return false;
	actions.invalidateAsyncRequests();
	state.worksheets = state.worksheets.filter((sheet) => sheet.id !== addedWorksheet.id);
	addedWorksheet = null;
	state.activeWorksheetId = "";
	switchWorksheet(target);
	return true;
}

// openSheetMenu makes the sheet active (every action below works on the active
// sheet) and shows its menu.
function openSheetMenu(id, x, y) {
	switchWorksheet(id);
	const index = state.worksheets.findIndex((sheet) => sheet.id === id);
	openSheetTabMenu(x, y, index, state.worksheets.length, Boolean(normalizeProtection(state.worksheets[index]?.protection)), (action) => {
		if (action === "rename") beginWorksheetRename();
		else if (action === "duplicate") duplicateActiveWorksheet();
		else if (action === "move-left") moveActiveWorksheet(-1);
		else if (action === "move-right") moveActiveWorksheet(1);
		else if (action === "delete") requestDeleteActiveWorksheet();
		else if (action === "protect") openProtectDialog();
		else if (action === "unprotect") unprotectActiveWorksheet();
	});
}

function duplicateActiveWorksheet() {
	actions.persistWorkbook();
	actions.invalidateAsyncRequests();
	captureActiveRuntime();
	const index = state.worksheets.findIndex((sheet) => sheet.id === state.activeWorksheetId);
	if (index < 0) return;
	const copy = duplicatedWorksheet(state.worksheets[index], state.worksheets.map((sheet) => sheet.name), () => crypto.randomUUID());
	state.worksheets.splice(index + 1, 0, copy);
	showWorksheet(copy);
	actions.persistWorkbook();
}

function moveActiveWorksheet(delta) {
	const index = state.worksheets.findIndex((sheet) => sheet.id === state.activeWorksheetId);
	state.worksheets = movedWorksheets(state.worksheets, index, delta);
	actions.persistWorkbook();
	renderWorksheetName();
}

function requestDeleteActiveWorksheet() {
	if (state.worksheets.length === 1) {
		actions.showToast("A workbook must contain at least one worksheet");
		return;
	}
	elements.deleteWorksheetDialog.dataset.sheetId = state.activeWorksheetId;
	elements.deleteWorksheetName.textContent = state.worksheetName;
	elements.deleteWorksheetDialog.showModal();
	elements.cancelDeleteWorksheet.focus();
}

export function confirmDeleteWorksheet() {
	const sheetId = elements.deleteWorksheetDialog.dataset.sheetId;
	const index = state.worksheets.findIndex((sheet) => sheet.id === sheetId);
	if (index < 0) {
		elements.deleteWorksheetDialog.close();
		return;
	}
	const sheet = state.worksheets[index];
	elements.deleteWorksheetDialog.close();
	actions.invalidateAsyncRequests();
	state.worksheets.splice(index, 1);
	const nextSheet = worksheetAfterDelete(state.worksheets, index);
	state.activeWorksheetId = "";
	switchWorksheet(nextSheet.id);
	actions.showToast(`Deleted ${sheet.name}. Now on ${nextSheet.name}`);
}

// onSheetTabKeydown moves along the tabs with the arrows, Home and End;
// Enter or Space opens the focused one, as a click does.
function onSheetTabKeydown(event) {
	const tabs = [...elements.sheetTabs.querySelectorAll('[role="tab"]')];
	const index = tabs.indexOf(event.target);
	const to = index < 0 || event.ctrlKey || event.metaKey || event.altKey ? null : tabMove(event.key, index, tabs.length);
	if (to === null) return;
	event.preventDefault();
	tabs.forEach((tab, at) => { tab.tabIndex = at === to ? 0 : -1; });
	tabs[to].focus();
}

// openAdjacentSheet opens the sheet `step` away (1 the next, -1 the
// previous), for Ctrl+Page Down or Up and the palette; nothing at the ends.
// Focus on the tabs moves to the newly opened tab.
export function openAdjacentSheet(step) {
	const id = adjacentSheet(state.worksheets, state.activeWorksheetId, step);
	if (!id) return;
	const fromTabs = elements.sheetTabs.contains(document.activeElement);
	switchWorksheet(id);
	if (fromTabs) elements.sheetTabs.querySelector('[aria-selected="true"]')?.focus();
}

export function registerWorksheetEvents() {
	elements.sheetTabs.addEventListener("keydown", onSheetTabKeydown);
	elements.sheetTabs.addEventListener("scroll", placeTabActions);
	// The strip gives way to what is beside it, which is drawn later.
	if (globalThis.ResizeObserver) new ResizeObserver(revealActiveTab).observe(elements.sheetTabs);
	elements.renameSheet.addEventListener("click", beginWorksheetRename);
	elements.deleteSheet.addEventListener("click", requestDeleteActiveWorksheet);
	elements.cancelDeleteWorksheet.addEventListener("click", () => elements.deleteWorksheetDialog.close());
	elements.confirmDeleteWorksheet.addEventListener("click", confirmDeleteWorksheet);
	elements.addSheet.addEventListener("click", addWorksheet);
	elements.cancelNewWorksheet.addEventListener("click", cancelNewWorksheet);
	// On the page, not the picker: right after clicking +, focus is still on it.
	document.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || event.defaultPrevented || elements.sourceSetup.hidden || document.querySelector("dialog:modal")) return;
		// A search box with text clears it first, as it does anywhere.
		if (event.target?.type === "search" && event.target.value) return;
		// Escape in another field (renaming the tab) belongs to that field.
		if (event.target?.closest?.("input, textarea, select, [contenteditable]") && !elements.sourceSetup.contains(event.target)) return;
		if (cancelNewWorksheet()) event.preventDefault();
	});
	elements.pivotRelink?.addEventListener("click", relinkPivot);
	elements.sheetNameInput.addEventListener("blur", () => finishWorksheetRename(true));
	elements.sheetNameInput.addEventListener("keydown", (event) => {
		// Finished from the keyboard, the grid takes the keyboard back, as after
		// renaming a sheet tab in a spreadsheet; a click elsewhere keeps its target.
		if (event.key === "Enter" || event.key === "Escape") {
			event.preventDefault();
			finishWorksheetRename(event.key === "Enter");
			// Escape changed nothing: back to the tab it started from.
			const tab = event.key === "Escape" ? elements.sheetTabs.querySelector('[aria-selected="true"]') : null;
			(tab || elements.grid).focus({ preventScroll: true });
		}
	});
}
