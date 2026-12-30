// The Columns panel (order, visibility, pinning) and how a column layout is
// applied to the grid. The rules are in column-layout.js; this file reads and
// writes the live state and the DOM.
import { withheldKeys } from "./table-rules.js";
import { announce } from "./announce.js";
import { isPivotActive } from "./worksheet-state.js";
import { columnIndexToLetters } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { maximumPinnedColumns, state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { isCalculatedColumnKey } from "./paging.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { clampIndex } from "./selection.js";
import { columnRuns } from "./selection-areas.js";
import { columnsSelected, selectedAreas, severalAreas, wholeColumnsSelected } from "./grid-selection.js";
import { closeOtherPanels, keyboardOnGrid, registerPanel } from "./panels.js";
import { currentFittedWidths, widthToFit } from "./column-fit.js";
import { gridScale } from "./zoom.js";
import {
	clampColumnWidth, columnMatchesQuery, columnPinnedOffsets, rowNumberWidth, defaultLayout, layoutedColumns, columnNeighbour, moveColumn as moveColumnInOrder,
	normalizeLayout, visibleColumnCount, withFrozen, withPinToggled, withVisibility,
} from "./column-layout.js";

import { layoutSnapshot, recordLayoutChange } from "./layout-history.js";
import { groupColumns, hiddenAfter, inLayoutOrder, levelsOf, outlineMarks, ungroupColumns, withCollapsed, withLevel, withMovedColumn, withShown } from "./column-groups.js";
import { relabelWorksheetFormulas } from "./cell-values.js";
import { derivedFromRestricted, restrictedKeys } from "./restricted-columns.js";

const availableKeys = () => state.availableColumns.map((column) => column.key);

// assignLayout puts a whole layout in place, groups included: a layout without
// groups leaves none behind.
function assignLayout(layout) {
	Object.assign(state.columnLayout, layout);
	if (!layout.groups) delete state.columnLayout.groups;
	if (!layout.restricted) delete state.columnLayout.restricted;
	if (!layout.withheld) delete state.columnLayout.withheld;
}

// normalizeColumnLayout reconciles the saved layout with the columns the source
// reports now. It updates the layout in place, so other references stay valid.
export function normalizeColumnLayout() {
	assignLayout(normalizeLayout(state.columnLayout, availableKeys(), maximumPinnedColumns, [...withheldKeys(state.source, state.calculatedColumns, state.page)]));
	state.layoutReady = true;
	actions.persistWorkbook();
}

// applyColumnLayoutToPage rebuilds the grid's column list from the layout.
export function applyColumnLayoutToPage() {
	if (!state.page) return;
	// A unique-rows page ends with the count of rows each combination stands for,
	// which no layout lists.
	const count = state.page.columns.find((column) => column.key === uniqueRowsColumn);
	state.page.columns = [...layoutedColumns({
		layout: state.columnLayout,
		returnedKeys: new Set(state.page.columns.filter((column) => !column.calculated).map((column) => column.key)),
		metadata: new Map(state.availableColumns.map((column) => [column.key, column])),
		fitted: currentFittedWidths(),
	}).filter((column) => column.key !== uniqueRowsColumn), ...(count ? [{ ...count, width: state.columnLayout.widths[count.key] || count.width, pinned: false }] : [])];
	relabelWorksheetFormulas();
}

// applyLocalColumnLayout is for changes that need no new data from the server
// (reordering, pinning): save, rebuild the columns, and redraw.
function applyLocalColumnLayout() {
	if (state.columnLayout.groups) state.columnLayout.groups = inLayoutOrder(state.columnLayout.groups, state.columnLayout.order);
	actions.persistWorkbook();
	applyColumnLayoutToPage();
	actions.render();
	renderColumnPanel();
}

export function applyPinnedCellStyle(cell, column, offsets) {
	if (!column.pinned) return;
	cell.classList.add("pinned-column");
	cell.style.left = `${offsets.get(column.key)}px`;
}

// selectedTogether is the keys of the columns selected whole along with this
// one, itself among them: hiding or resizing one of them does the same to all,
// as in a spreadsheet. Only itself when it is not selected with others.
export function selectedTogether(key) {
	if (state.selection?.mode === "all" || !state.page?.rows?.length || !state.selection) return [key];
	const keys = wholeColumnsSelected().map((index) => state.page.columns[index].key);
	return keys.includes(key) ? keys : [key];
}

// startColumnResize follows a drag on a column's edge, resizing live and saving on release.
// The second press of a double-click fits the column: the browser's dblclick
// does not reach the edge when the header has been drawn again between the clicks.
export function startColumnResize(event, column) {
	if (event.detail >= 2) {
		autoFitColumn(event, column);
		return;
	}
	event.preventDefault();
	event.stopPropagation();
	const startX = event.clientX;
	const startWidth = column.width;
	let moved = false;
	const before = layoutSnapshot(state.columnLayout);
	document.body.classList.add("resizing-column");
	const onMove = (moveEvent) => {
		// The pointer moves in screen pixels; the grid's widths are in its own.
		const width = clampColumnWidth(startWidth + (moveEvent.clientX - startX) / gridScale());
		if (width === column.width && !moved) return;
		moved = true;
		state.columnLayout.widths[column.key] = width;
		column.width = width;
		document.querySelectorAll("#dataGrid [data-column-key]").forEach((cell) => {
			if (cell.dataset.columnKey !== column.key) return;
			cell.style.width = `${width}px`;
			cell.style.minWidth = `${width}px`;
			cell.style.maxWidth = `${width}px`;
		});
		const offsets = columnPinnedOffsets(state.page.columns, rowNumberWidth(state.pageRowNumbers?.at(-1)));
		state.page.columns.forEach((item) => {
			if (!item.pinned) return;
			document.querySelectorAll("#dataGrid [data-column-key]").forEach((cell) => {
				if (cell.dataset.columnKey === item.key) cell.style.left = `${offsets.get(item.key)}px`;
			});
		});
	};
	const together = selectedTogether(column.key);
	const onUp = () => {
		document.body.classList.remove("resizing-column");
		document.removeEventListener("mousemove", onMove);
		document.removeEventListener("mouseup", onUp);
		// A press that did not drag changes nothing (and keeps the edge for a second click).
		if (!moved) return;
		// Every column selected with it takes its width.
		for (const key of together) state.columnLayout.widths[key] = column.width;
		recordLayoutChange(before);
		actions.persistWorkbook();
		applyColumnLayoutToPage();
		actions.render();
	};
	document.addEventListener("mousemove", onMove);
	document.addEventListener("mouseup", onUp);
}

// autoFitColumn is a double-click on a column's border: the column takes the
// width its header and its drawn values need, as if dragged there, so it is
// saved and undone like a resize.
export function autoFitColumn(event, column) {
	event.preventDefault();
	event.stopPropagation();
	// Only drawn columns can be measured; the others selected are told of.
	const chosen = new Set(selectedTogether(column.key));
	const columns = chosen.size > 1 ? state.page.columns.filter((item) => chosen.has(item.key)) : [column];
	const needs = columns.map((item) => ({ item, need: widthToFit(elements.grid, item.key) }));
	const unseen = needs.filter(({ need }) => !need).length;
	if (unseen && columns.length > 1) actions.showToast(`${unseen} of the ${columns.length} selected columns ${unseen === 1 ? "is" : "are"} out of view and kept ${unseen === 1 ? "its" : "their"} width. Scroll there and fit again.`);
	const changed = needs.filter(({ item, need }) => need && clampColumnWidth(need) !== item.width);
	if (!changed.length) return;
	const before = layoutSnapshot(state.columnLayout);
	for (const { item, need } of changed) {
		item.width = clampColumnWidth(need);
		state.columnLayout.widths[item.key] = item.width;
	}
	recordLayoutChange(before);
	actions.persistWorkbook();
	applyColumnLayoutToPage();
	actions.render();
}

// Where Escape puts the keyboard: the cell the panel's command was run from,
// else the toolbar's button.
let openedFromGrid = false;
export const columnsPanelOpener = () => (openedFromGrid ? elements.grid : elements.columnsButton);

export function openColumnsPanel() {
	if (!state.page) return;
	openedFromGrid = keyboardOnGrid();
	closeOtherPanels("columns");
	elements.columnsPanel.hidden = false;
	elements.columnsButton.classList.add("active");
	elements.columnsButton.setAttribute("aria-expanded", "true");
	renderColumnPanel();
	elements.columnSearch.focus();
}

export function closeColumnsPanel() {
	openedFromGrid = false;
	elements.columnsPanel.hidden = true;
	elements.columnsButton.classList.remove("active");
	elements.columnsButton.setAttribute("aria-expanded", "false");
}

// renderFreezeLabel names the column "Freeze through selection" will pin to,
// so it follows the selection while the panel is open.
export function renderFreezeLabel() {
	elements.freezeToSelection.textContent = `Freeze through ${columnIndexToLetters(clampIndex(state.selection.focusColumn, state.page.columns.length))}`;
}

export function renderColumnPanel() {
	if (!state.availableColumns.length) return;
	const query = elements.columnSearch.value.trim().toLowerCase();
	const metadata = new Map(state.availableColumns.map((column) => [column.key, column]));
	const hidden = new Set(state.columnLayout.hidden);
	const pinned = new Set(state.columnLayout.pinned);
	const restricted = restrictedKeys(state.columnLayout);
	const derived = new Set(derivedFromRestricted(state.calculatedColumns, state.columnLayout).map((column) => column.key));
	elements.columnList.replaceChildren();
	state.columnLayout.order.forEach((key) => {
		const column = metadata.get(key);
		if (!column || !columnMatchesQuery(column, query)) return;
		const item = document.createElement("div");
		item.className = "column-list-item";
		item.draggable = true;
		item.dataset.columnKey = key;
		// A click on its name or drag handle focuses the row, so Alt+Up and
		// Alt+Down move it from there.
		item.tabIndex = -1;
		item.setAttribute("aria-label", column.label);
		item.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
		if (state.draggedColumn === key) item.classList.add("dragging");
		item.addEventListener("dragstart", (event) => {
			state.draggedColumn = key;
			event.dataTransfer?.setData("text/plain", key);
			if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
			item.classList.add("dragging");
		});
		item.addEventListener("dragend", () => {
			state.draggedColumn = "";
			item.classList.remove("dragging");
		});
		item.addEventListener("dragover", (event) => event.preventDefault());
		item.addEventListener("drop", (event) => {
			event.preventDefault();
			moveColumn(state.draggedColumn, key);
		});
		// Alt+Up and Alt+Down move it one place, for the keyboard, as dragging does.
		item.addEventListener("keydown", (event) => {
			if (!event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
			event.preventDefault();
			moveColumnByKeyboard(key, event.key === "ArrowUp" ? -1 : 1, event.target);
		});

		const handle = document.createElement("span");
		handle.className = "column-drag-handle";
		handle.textContent = "⠿";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.checked = !hidden.has(key);
		checkbox.setAttribute("aria-label", `Show ${column.label}`);
		checkbox.addEventListener("click", (event) => event.stopPropagation());
		checkbox.addEventListener("change", () => toggleColumnVisibility(key, checkbox.checked));
		if (restricted.has(key)) {
			checkbox.disabled = true;
			checkbox.title = `${column.label} is restricted. Lift the restriction to show it.`;
		}
		const details = document.createElement("div");
		details.className = "column-list-details";
		const label = document.createElement("strong");
		label.textContent = column.label;
		const type = document.createElement("span");
		type.className = "column-list-type";
		type.textContent = [column.calculated ? "calculated" : "", restricted.has(key) ? "restricted" : "", column.type, derived.has(key) ? "built from a restricted column" : ""].filter(Boolean).join(" · ");
		details.append(label, type);
		// The table column it is read from, as the warehouse declares it, for
		// tracing a field to its source.
		if (!column.calculated && column.sourceType) {
			const source = document.createElement("span");
			source.className = "column-list-source";
			source.textContent = `${key} · ${column.sourceType}`;
			source.title = `Read from the table's column ${key}, declared ${column.sourceType}`;
			details.append(source);
		}
		if (restricted.has(key)) {
			const lift = document.createElement("button");
			lift.type = "button";
			lift.className = "column-pin-button";
			lift.textContent = "Lift";
			lift.title = `Lift the restriction on ${column.label}`;
			lift.setAttribute("aria-label", lift.title);
			lift.addEventListener("click", (event) => {
				event.stopPropagation();
				actions.askToRestrict(key);
			});
			item.append(handle, checkbox, details, lift);
			elements.columnList.append(item);
			return;
		}
		const pin = document.createElement("button");
		pin.type = "button";
		pin.className = "column-pin-button";
		if (pinned.has(key)) pin.classList.add("active");
		pin.textContent = pinned.has(key) ? "Pinned" : "Pin";
		pin.title = pinned.has(key) ? `Unpin ${column.label}` : `Pin ${column.label}`;
		// A toggle: one name, and whether it is on.
		pin.setAttribute("aria-label", `Pin ${column.label}`);
		pin.setAttribute("aria-pressed", String(pinned.has(key)));
		setUnavailable(pin, hidden.has(key) ? `Show ${column.label} to pin it` : "");
		pin.addEventListener("click", (event) => {
			event.stopPropagation();
			toggleColumnPin(key);
		});
		item.append(handle, checkbox, details, pin);
		elements.columnList.append(item);
	});
	elements.columnsPanelSummary.textContent = `${number.format(visibleColumnCount(state.columnLayout))} of ${number.format(state.availableColumns.length)} visible`;
	renderFreezeLabel();
	setUnavailable(elements.unfreezeColumns, state.columnLayout.pinned.length === 0 ? "No columns are frozen" : "");
	if (!elements.columnList.children.length) {
		const empty = document.createElement("div");
		empty.className = "column-list-empty";
		empty.textContent = "No matching columns";
		elements.columnList.append(empty);
	}
}

// moveColumnByKeyboard moves a column one place up or down the list, keeps
// the focus on the same control of its item, and says where it went.
function moveColumnByKeyboard(key, step, from) {
	const order = state.columnLayout.order;
	const index = order.indexOf(key);
	const target = order[index + step];
	const name = [...(state.page?.columns || []), ...(state.availableColumns || [])].find((column) => column.key === key)?.label || key;
	if (index < 0 || !target) {
		announce(`${name} is already ${step < 0 ? "first" : "last"}`);
		return;
	}
	const control = from?.getAttribute?.("aria-label") || "";
	const fromRow = Boolean(from?.classList?.contains?.("column-list-item"));
	moveColumn(key, target);
	announce(`${name} moved to position ${state.columnLayout.order.indexOf(key) + 1} of ${state.columnLayout.order.length}`);
	// The list is drawn again: focus the same control once it is.
	const refocus = () => {
		const item = [...(elements.columnList.children || [])].find((child) => child.dataset?.columnKey === key);
		if (fromRow) {
			item?.focus?.();
			return;
		}
		const again = [...(item?.querySelectorAll?.("input, button") || [])].find((element) => element.getAttribute("aria-label") === control) || item?.querySelector?.("input");
		again?.focus?.();
	};
	refocus();
	setTimeout(refocus, 0);
}

// moveColumnBeside moves a column one place left or right among the columns
// shown, as the column menu's Move column left or right, and says where it
// went. False when it is already at that edge.
export function moveColumnBeside(key, step) {
	const columns = state.page?.columns || [];
	const neighbour = columnNeighbour(columns, state.columnLayout.pinned, key, step);
	const name = columns.find((column) => column.key === key)?.label || key;
	if (!neighbour) {
		announce(`${name} is already ${step < 0 ? "first" : "last"}`);
		return false;
	}
	moveColumn(key, neighbour.key);
	announce(`${name} moved ${step < 0 ? "left" : "right"}, past ${neighbour.label || neighbour.key}`);
	return true;
}

function moveColumn(sourceKey, targetKey) {
	const order = moveColumnInOrder(state.columnLayout.order, sourceKey, targetKey);
	if (!order) return;
	const before = layoutSnapshot(state.columnLayout);
	state.columnLayout.order = order;
	if (state.columnLayout.groups) setGroups(withMovedColumn(state.columnLayout.groups, order, sourceKey));
	recordLayoutChange(before);
	applyLocalColumnLayout();
}

function toggleColumnVisibility(key, visible) {
	const change = withVisibility(state.columnLayout, key, visible);
	if (change && visible && state.columnLayout.groups) change.groups = withShown(state.columnLayout.groups, [key]);
	if (!change) {
		actions.showToast("At least one column must remain visible");
		renderColumnPanel();
		return;
	}
	const before = layoutSnapshot(state.columnLayout);
	Object.assign(state.columnLayout, change);
	recordLayoutChange(before);
	actions.persistWorkbook();
	renderColumnPanel();
	if (isCalculatedColumnKey(key)) {
		if (state.page?.supportsWarehouseFormulas) {
			actions.resetPaging(visible ? "Calculating column in Snowflake…" : "Updating Snowflake projection…");
			return;
		}
		applyColumnLayoutToPage();
		actions.render();
		return;
	}
	actions.resetPaging(visible ? "Adding column from Snowflake…" : "Updating Snowflake projection…");
}

function toggleColumnPin(key) {
	const change = withPinToggled(state.columnLayout, key, maximumPinnedColumns);
	if (!change) {
		actions.showToast(`Freeze supports up to ${maximumPinnedColumns} columns`);
		return;
	}
	const before = layoutSnapshot(state.columnLayout);
	Object.assign(state.columnLayout, change);
	// Freezing moves the column to the front, as a drag would.
	if (state.columnLayout.groups) setGroups(withMovedColumn(state.columnLayout.groups, state.columnLayout.order, key));
	recordLayoutChange(before);
	applyLocalColumnLayout();
}

function freezeColumns(keys) {
	const change = withFrozen(state.columnLayout, keys, state.page.columns.map((column) => column.key), maximumPinnedColumns);
	if (!change) {
		actions.showToast(`Freeze through selection supports up to ${maximumPinnedColumns} columns`);
		return;
	}
	const before = layoutSnapshot(state.columnLayout);
	Object.assign(state.columnLayout, change);
	recordLayoutChange(before);
	applyLocalColumnLayout();
}

export function freezeThroughColumn(index) {
	if (!state.page?.columns.length) return;
	freezeColumns(state.page.columns.slice(0, index + 1).map((column) => column.key));
}

// showColumns shows hidden columns again, as the header's hidden marker does,
// with one read from Snowflake for all of them.
export function showColumns(keys) {
	const before = layoutSnapshot(state.columnLayout);
	let layout = { ...state.columnLayout };
	for (const key of keys) layout = { ...layout, ...withVisibility(layout, key, true) };
	Object.assign(state.columnLayout, { hidden: layout.hidden, pinned: layout.pinned });
	if (state.columnLayout.groups) setGroups(withShown(state.columnLayout.groups, keys));
	recordLayoutChange(before);
	actions.persistWorkbook();
	renderColumnPanel();
	actions.resetPaging(keys.length === 1 ? "Adding column from Snowflake…" : `Adding ${keys.length} columns from Snowflake…`);
}

export function hideColumn(key) {
	toggleColumnVisibility(key, false);
}

// hideColumns hides several columns as one step, with one read for them all.
export function hideColumns(keys) {
	if (keys.length === 1) return hideColumn(keys[0]);
	const before = layoutSnapshot(state.columnLayout);
	let layout = { ...state.columnLayout };
	for (const key of keys) {
		const change = withVisibility(layout, key, false);
		if (!change) return actions.showToast("At least one column must remain visible");
		layout = { ...layout, ...change };
	}
	Object.assign(state.columnLayout, { hidden: layout.hidden, pinned: layout.pinned });
	recordLayoutChange(before);
	actions.persistWorkbook();
	renderColumnPanel();
	if (keys.every(isCalculatedColumnKey) && !state.page?.supportsWarehouseFormulas) {
		applyColumnLayoutToPage();
		actions.render();
	} else actions.resetPaging("Updating Snowflake projection…");
}

// The selected columns as layout keys, with any hidden columns between them in
// the layout's order, as grouping a range of columns takes them too. Row and
// whole-sheet selections have no columns of their own to group (null).
function selectedColumnKeys() {
	const columns = state.page?.columns || [];
	if (!columns.length) return [];
	const { anchorColumn, focusColumn, mode } = state.selection;
	const order = state.columnLayout.order;
	if (severalAreas()) {
		const areas = selectedAreas();
		if (areas.some((area) => area.wholeRows)) return null;
		const chosen = new Set(columnRuns(columnsSelected()).flatMap(({ from, to }) => {
			const [first, last] = [from, to].map((index) => order.indexOf(columns[index].key));
			return first < 0 || last < 0 ? [] : order.slice(Math.min(first, last), Math.max(first, last) + 1);
		}));
		return order.filter((key) => chosen.has(key));
	}
	if (mode === "rows" || mode === "all") return null;
	const from = order.indexOf(columns[clampIndex(Math.min(anchorColumn, focusColumn), columns.length)].key);
	const to = order.indexOf(columns[clampIndex(Math.max(anchorColumn, focusColumn), columns.length)].key);
	return from < 0 || to < 0 ? [] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

const onlyColumns = "Only columns can be grouped; select cells or headings in the columns";

// setGroups puts the outline in place: a layout with no groups keeps none.
function setGroups(groups) {
	if (groups.length) state.columnLayout.groups = groups;
	else delete state.columnLayout.groups;
}

// applyGroups puts new column groups in place. With `states`, collapsing and
// expanding hide or show the columns of the groups that changed, reading from
// Snowflake again only when that changes what the query reads (columns
// worked out in the browser need no read). Grouping, ungrouping and clearing
// leave every column as it was. Frozen columns stay frozen while hidden, so
// they are frozen again when their group opens.
function applyGroups(groups, message, { states = false } = {}) {
	const layout = state.columnLayout;
	const hiddenBefore = [...layout.hidden];
	const hidden = states ? hiddenAfter(layout.groups || [], groups, layout.hidden, layout.order) : hiddenBefore;
	if (!hidden) {
		actions.showToast("At least one column must remain visible");
		return false;
	}
	const before = layoutSnapshot(layout);
	layout.hidden = hidden;
	setGroups(groups);
	recordLayoutChange(before);
	actions.persistWorkbook();
	renderColumnPanel();
	const changed = [...hidden.filter((key) => !hiddenBefore.includes(key)), ...hiddenBefore.filter((key) => !hidden.includes(key))];
	const local = changed.every((key) => isCalculatedColumnKey(key)) && !state.page?.supportsWarehouseFormulas;
	if (changed.length && !local) actions.resetPaging(message);
	else {
		applyColumnLayoutToPage();
		actions.render();
	}
	return true;
}

export function groupSelectedColumns() {
	if (!state.page?.columns.length || state.pivotResult) return false;
	const keys = selectedColumnKeys();
	const order = state.columnLayout.order;
	if (keys?.length && order.indexOf(keys.at(-1)) - order.indexOf(keys[0]) !== keys.length - 1) {
		actions.showToast("A group is of columns side by side. Select neighbouring columns, or group each set on its own.");
		return false;
	}
	const result = keys ? groupColumns(state.columnLayout.groups || [], keys, state.columnLayout.order) : { error: onlyColumns };
	if (result.error) {
		actions.showToast(result.error);
		return false;
	}
	return applyGroups(result.groups);
}

export function ungroupSelectedColumns() {
	if (!state.page?.columns.length || state.pivotResult) return false;
	const keys = selectedColumnKeys();
	const result = keys ? ungroupColumns(state.columnLayout.groups || [], keys, state.columnLayout.order) : { error: onlyColumns };
	if (result.error) {
		actions.showToast(result.error);
		return false;
	}
	return applyGroups(result.groups);
}

export function toggleColumnGroup(id) {
	const groups = state.columnLayout.groups || [];
	const group = groups.find((candidate) => candidate.id === id);
	if (!group) return false;
	return applyGroups(withCollapsed(groups, id, !group.collapsed), group.collapsed ? "Expanding the group…" : "Collapsing the group…", { states: true });
}

// showOutlineLevel is the outline's level buttons: 1 collapses every group,
// one more than the deepest level expands them all.
export function showOutlineLevel(level) {
	const groups = state.columnLayout.groups || [];
	if (!groups.length) return false;
	return applyGroups(withLevel(groups, level), "Showing the outline level…", { states: true });
}

export function clearColumnGroups() {
	if (!state.columnLayout.groups?.length) return false;
	return applyGroups([]);
}

// The groups whose − or + the active column's heading carries, for the
// keyboard: collapse the innermost open group holding the column, or expand a
// collapsed group whose + is on its heading.
function activeColumnKey() {
	const columns = state.page?.columns || [];
	return columns[clampIndex(state.selection.focusColumn, columns.length)]?.key;
}

export function collapseActiveGroup() {
	const key = activeColumnKey();
	const groups = state.columnLayout.groups || [];
	const levels = levelsOf(groups);
	const open = groups.filter((group) => !group.collapsed && group.keys.includes(key)).sort((left, right) => levels.get(right.id) - levels.get(left.id));
	if (!open.length) {
		actions.showToast("The active column is not in an open group");
		return false;
	}
	return toggleColumnGroup(open[0].id);
}

export function expandActiveGroup() {
	const key = activeColumnKey();
	const marks = outlineMarks(state.columnLayout.groups || [], (state.page?.columns || []).map((column) => column.key), state.columnLayout.order);
	const closed = (marks.get(key)?.buttons || []).filter((button) => button.collapsed);
	if (!closed.length) {
		actions.showToast("No collapsed group is next to the active column");
		return false;
	}
	return toggleColumnGroup(closed[0].id);
}

export const selectionIsGrouped = () => {
	const keys = new Set(selectedColumnKeys() || []);
	return (state.columnLayout.groups || []).some((group) => group.keys.some((key) => keys.has(key)));
};

function freezeFirstColumn() {
	// A pivot's row labels already stay in view; freezing is for a sheet's columns.
	if (isPivotActive(state.pivot) && state.pivotResult) {
		actions.showToast("A pivot's row labels already stay in view as you scroll. Freezing applies to the columns of a data sheet.");
		return;
	}
	if (!state.page?.columns.length) return;
	freezeColumns([state.page.columns[0].key]);
}

function freezeThroughSelection() {
	if (!state.page?.columns.length) return;
	const end = clampIndex(state.selection.focusColumn, state.page.columns.length);
	freezeColumns(state.page.columns.slice(0, end + 1).map((column) => column.key));
}

export function unfreezeColumns() {
	const before = layoutSnapshot(state.columnLayout);
	state.columnLayout.pinned = [];
	recordLayoutChange(before);
	applyLocalColumnLayout();
}

// restoreColumnLayout puts a remembered layout back (undo and redo). A change in
// which columns are shown needs the rows read again; anything else is local.
export function restoreColumnLayout(snapshot) {
	const hiddenBefore = JSON.stringify([...state.columnLayout.hidden].sort());
	// A restriction is not undone with the layout: restricted columns stay hidden.
	const restored = normalizeLayout({ ...layoutSnapshot(snapshot), restricted: state.columnLayout.restricted, withheld: state.columnLayout.withheld, sortOrders: state.columnLayout.sortOrders }, availableKeys(), maximumPinnedColumns);
	const reload = JSON.stringify([...restored.hidden].sort()) !== hiddenBefore;
	assignLayout(restored);
	if (reload) {
		actions.persistWorkbook();
		renderColumnPanel();
		actions.resetPaging("Restoring the column layout…", { recordHistory: false });
		return;
	}
	applyLocalColumnLayout();
}

function restoreDefaultColumns() {
	const before = layoutSnapshot(state.columnLayout);
	const restricted = state.columnLayout.restricted;
	state.columnLayout = normalizeLayout({ ...defaultLayout(availableKeys()), restricted, sortOrders: state.columnLayout.sortOrders }, availableKeys(), maximumPinnedColumns);
	recordLayoutChange(before);
	actions.persistWorkbook();
	renderColumnPanel();
	actions.resetPaging("Restoring the default column layout…");
}

// jumpToSearchedColumn, on Enter in the Columns search, goes to the first
// shown column that matches, on the row the selection is on, as Go To does;
// the panel stays open, so the search can be refined. Shift+Enter takes the
// next match after the one the selection is in.
function jumpToSearchedColumn(event) {
	if (event.key !== "Enter" || event.isComposing || !state.page) return;
	const query = elements.columnSearch.value.trim().toLowerCase();
	if (!query) return;
	event.preventDefault();
	const metadata = new Map(state.availableColumns.map((column) => [column.key, column]));
	const shown = state.page.columns.map((column, index) => ({ column: metadata.get(column.key) || column, index })).filter(({ column }) => columnMatchesQuery(column, query));
	if (!shown.length) {
		elements.columnSearch.setCustomValidity?.("No column on the sheet matches");
		elements.columnSearch.reportValidity?.();
		elements.columnSearch.setCustomValidity?.("");
		return;
	}
	const at = state.selection.focusColumn;
	const next = event.shiftKey ? shown.find(({ index }) => index > at) || shown[0] : shown[0];
	const row = state.pageRowNumbers?.[state.selection.focusRow] ?? state.pageRowNumbers?.[0] ?? 1;
	Promise.resolve(actions.goToReference(`${columnIndexToLetters(next.index)}${row}`)).then(() => elements.columnSearch.focus()).catch(() => {});
}

export function registerColumnsPanelEvents() {
	registerPanel("columns", closeColumnsPanel);
	elements.columnsButton.addEventListener("click", () => {
		if (elements.columnsPanel.hidden) openColumnsPanel();
		else closeColumnsPanel();
	});
	elements.closeColumns.addEventListener("click", closeColumnsPanel);
	elements.columnSearch.addEventListener("input", renderColumnPanel);
	elements.columnSearch.addEventListener("keydown", jumpToSearchedColumn);
	elements.resetColumns.addEventListener("click", restoreDefaultColumns);
	elements.freezeFirstColumn.addEventListener("click", freezeFirstColumn);
	elements.freezeToSelection.addEventListener("click", freezeThroughSelection);
	elements.unfreezeColumns.addEventListener("click", unfreezeColumns);
}
