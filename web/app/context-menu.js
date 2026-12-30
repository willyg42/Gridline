// The right-click menu on cells, row numbers and column headers. It only gathers
// what was clicked and calls the same actions the toolbar and panels use.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { maximumPinnedColumns, state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { askToRestrictForEveryone, tableRules } from "./table-rules.js";
import { contextMenuItems } from "./context-menu-model.js";
import { addTypeAhead } from "./menu-type-ahead.js";
import { customWords, sortPhrase, sortWith, sortWithout } from "./sort-model.js";
import { hasCustomOrder, orderableColumn, recogniseCalendar } from "./sort-order.js";
import { openSortOrder } from "./sort-order-dialog.js";
import { nextFilterGroup, groupLogic, normalizedFilter } from "./filter-model.js";
import { loadSelectionFirst } from "./selection-rows.js";
import { activeCell, revealFocusColumn, selectCell, selectColumn, selectRow, selectedAreas, severalAreas } from "./grid-selection.js";
import { areasHold, isWholeColumns } from "./selection-areas.js";
import { clearSelectionOverlays, restoreSelectionValues } from "./cell-edits.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { formulaForCell, noteForCell, overlayForCell } from "./cell-values.js";
import { removeTrace, showTrace, tracing } from "./trace.js";
import { onGridCopy, onGridCopyAsShown, onGridCopyWithHeaders, onGridCut } from "./grid-events.js";
import { lastCopiedPayload, requestPaste } from "./clipboard-actions.js";
import { columnNeighbour } from "./column-layout.js";
import { autoFitColumn, freezeThroughColumn, groupSelectedColumns, hideColumns, moveColumnBeside, selectedTogether, selectionIsGrouped, ungroupSelectedColumns, unfreezeColumns } from "./columns-panel.js";
import { openFilterPanel } from "./filters-panel.js";
import { openColumnStats } from "./column-stats.js";
import { calculatedColumnDefinition, openCalculatedColumnDialog } from "./calculated-columns.js";
import { openTextToColumns } from "./text-to-columns.js";
import { openFillByExample } from "./fill-by-example.js";
import { deleteActiveNote, openNoteEditor, openNoteList } from "./cell-notes.js";
import { openPasteSpecial } from "./paste-special.js";
import { openValidationDialog, validationFor } from "./validation.js";

const maximumFilters = 24;
let menu = null;
// Where the grid was scrolled when the menu opened: a heading brought into
// view as the menu opens scrolls the grid, and that scroll keeps the menu.
let openedAt = null;

export function closeContextMenu(refocus = false) {
	if (!menu) return;
	menu.remove();
	menu = null;
	if (refocus) elements.grid.focus({ preventScroll: true });
}

// targetOf works out what was right-clicked and selects it, as a spreadsheet
// does, unless it is already inside the selection.
function targetOf(event) {
	const header = event.target.closest("th");
	const cell = event.target.closest("td");
	const areas = selectedAreas();
	if (header) {
		if (header.dataset.column === undefined) return null;
		const column = Number(header.dataset.column);
		if (state.selection.mode === "all" || !areasHold(areas.filter(isWholeColumns), { from: 1, to: Infinity, startColumn: column, endColumn: column })) {
			selectColumn(column);
			revealFocusColumn();
		}
		return { kind: "header", column, element: header };
	}
	if (cell?.dataset.rowHeader !== undefined) {
		const row = Number(cell.dataset.rowHeader);
		const at = actions.globalRowNumber(row);
		if (!areasHold(areas.filter((area) => area.wholeRows), { from: at, to: at, startColumn: 0, endColumn: 0 })) selectRow(row);
		return { kind: "row", row, element: cell };
	}
	// The keyboard's menu key targets the grid itself: use the active cell.
	const fromKeyboard = event.target === elements.grid;
	if (fromKeyboard && loadSelectionFirst("The menu", () => {}, { active: true })) return null;
	const row = fromKeyboard ? activeCell().row : Number(cell?.dataset.row);
	const column = fromKeyboard ? activeCell().column : Number(cell?.dataset.column);
	if (!Number.isInteger(row) || !Number.isInteger(column)) return null;
	const at = actions.globalRowNumber(row);
	if (!areasHold(areas, { from: at, to: at, startColumn: column, endColumn: column })) selectCell(row, column);
	const element = elements.body.querySelector(`td[data-row="${row}"][data-column="${column}"]`);
	return { kind: "cell", row, column, element: element || elements.grid };
}

function contextFor(target) {
	const column = state.page.columns[target.column];
	const context = { kind: target.kind, column };
	if (!column) return context;
	const value = target.kind === "cell" ? state.page.rows[target.row]?.[column.key] : undefined;
	return {
		...context,
		index: target.column,
		value,
		blank: value === null || value === undefined || value === "",
		edited: target.kind === "cell" && Boolean(overlayForCell(target.row, target.column)),
		// Typed over a table's value, which Restore brings back; a blank sheet's cells are its own.
		typedOver: target.kind === "cell" && !isBlankSheetSource(state.source) && Boolean(overlayForCell(target.row, target.column)),
		note: target.kind === "cell" ? noteForCell(target.row, target.column) : "",
		hasNotes: Object.keys(state.notes || {}).length > 0,
		validated: Boolean(validationFor(column.key)),
		formula: target.kind === "cell" && Boolean(formulaForCell(target.row, target.column)),
		tracing: tracing(),
		sort: state.sort,
		direction: state.direction,
		thenBy: state.thenBy || [],
		orderable: orderableColumn(column) && !isBlankSheetSource(state.source),
		custom: hasCustomOrder(state.columnLayout, column.key),
		filtered: state.filters.some((filter) => filter.column === column.key),
		warehouseFormulas: Boolean(state.page.supportsWarehouseFormulas),
		filtersFull: state.filters.length >= maximumFilters,
		alreadyFiltered: state.filters.some((filter) => filter.column === column.key && (filter.operator === "is_blank" ? value === null || value === undefined || value === "" : filter.operator === "equals" && filter.value === String(value))),
		visibleColumns: state.page.columns.length,
		mayRestrictForAll: tableRules().mayChange && tableRules().source === state.source,
		// The columns selected with this one, which hiding and fitting take too.
		together: target.kind === "header" ? selectedTogether(column.key).length : 1,
		several: severalAreas(),
		canMoveLeft: Boolean(columnNeighbour(state.page.columns, state.columnLayout.pinned, column.key, -1)),
		canMoveRight: Boolean(columnNeighbour(state.page.columns, state.columnLayout.pinned, column.key, 1)),
		maximumPinned: maximumPinnedColumns,
		anyFrozen: state.columnLayout.pinned.length > 0,
		grouped: selectionIsGrouped(),
		// A blank sheet's columns have no statistics to ask a warehouse for.
		blankSheet: isBlankSheetSource(state.source),
		partial: Boolean(state.page.nextCursor || state.page.previousCursor),
	};
}

// copySheetAsShown copies a sheet's selected cells as the text they show.
export function copySheetAsShown() {
	clipboard("copy", onGridCopyAsShown);
}

// copySheetAsShownWithHeaders is the same, led by a line of the columns' names.
export function copySheetAsShownWithHeaders() {
	clipboard("copy", (event) => onGridCopyAsShown(event, { headers: true }));
}

// clipboard runs the grid's own copy or cut handler, so a menu copy carries the
// same text and formulas as the keyboard one.
function clipboard(command, handler) {
	const once = (event) => {
		event.stopPropagation();
		handler(event);
	};
	document.addEventListener("copy", once, true);
	document.addEventListener("cut", once, true);
	try {
		if (!document.execCommand(command)) showToast(`The browser did not allow that. Press Ctrl+${command === "cut" ? "X" : "C"} to ${command}.`);
	} finally {
		document.removeEventListener("copy", once, true);
		document.removeEventListener("cut", once, true);
	}
}

async function paste() {
	try {
		const text = await navigator.clipboard.readText();
		requestPaste(text, lastCopiedPayload(text));
	} catch {
		showToast("The browser did not allow reading the clipboard. Press Ctrl+V to paste.");
	}
}

function filterByValue({ column, value, blank }) {
	// Join a group whose conditions all have to match, or start one.
	const group = state.filters.map((filter) => normalizedFilter(filter).group).find((name) => groupLogic(state.filters, name) === "and") || nextFilterGroup(state.filters);
	state.filters = [...state.filters, { column: column.key, operator: blank ? "is_blank" : "equals", value: blank ? "" : String(value), group, groupLogic: "and" }];
	actions.resetPaging("Applying filter in Snowflake…");
}

// sortSaid is how a column's sort direction is said, calendar order and all.
function sortSaid(column, direction) {
	recogniseCalendar(column);
	return hasCustomOrder(state.columnLayout, column.key) ? customWords(direction) : sortPhrase(column.type, direction);
}

function sortBy(column, direction) {
	const words = column ? sortSaid(column, direction) : "";
	state.sort = column ? column.key : "";
	state.direction = direction;
	state.thenBy = [];
	actions.resetPaging(column ? `Sorting by ${column.label} (${words})…` : "Clearing the sort…");
}

function applySort(next, message) {
	if (!next) {
		showToast("Sort by at most four columns.");
		return;
	}
	Object.assign(state, next);
	actions.resetPaging(message);
}

const runners = {
	cut: () => clipboard("cut", onGridCut),
	copy: () => clipboard("copy", onGridCopy),
	"copy-headers": () => clipboard("copy", onGridCopyWithHeaders),
	"copy-shown": copySheetAsShown,
	"copy-shown-headers": copySheetAsShownWithHeaders,
	paste,
	clear: () => clearSelectionOverlays("Clear range"),
	"filter-value": filterByValue,
	"sort-asc": ({ column }) => sortBy(column, "asc"),
	"sort-desc": ({ column }) => sortBy(column, "desc"),
	"sort-clear": () => sortBy(null, "asc"),
	"sort-custom": ({ column }) => openSortOrder(column),
	"sort-then-asc": ({ column }) => applySort(sortWith(state, column.key, "asc"), `Adding ${column.label} to the sort (${sortSaid(column, "asc")})…`),
	"sort-then-desc": ({ column }) => applySort(sortWith(state, column.key, "desc"), `Adding ${column.label} to the sort (${sortSaid(column, "desc")})…`),
	"sort-remove": ({ column }) => applySort(sortWithout(state, column.key), `Removing ${column.label} from the sort…`),
	filter: ({ column }) => openFilterPanel(column.key),
	"filter-clear": ({ column }) => {
		state.filters = state.filters.filter((filter) => filter.column !== column.key);
		actions.resetPaging("Clearing filters…");
	},
	hide: ({ kind, column }) => hideColumns(kind === "header" ? selectedTogether(column.key) : [column.key]),
	// The moved column stays selected, as a header dragged to its new place.
	"move-left": ({ column, index }) => { if (moveColumnBeside(column.key, -1)) selectColumn(index - 1); },
	"move-right": ({ column, index }) => { if (moveColumnBeside(column.key, 1)) selectColumn(index + 1); },
	restrict: ({ column }) => actions.askToRestrict(column.key),
	"restrict-all": ({ column }) => askToRestrictForEveryone(column),
	// As a double-click on the column's border does.
	fit: ({ column }) => autoFitColumn({ preventDefault() {}, stopPropagation() {} }, state.page.columns.find((item) => item.key === column.key) || column),
	freeze: ({ index }) => freezeThroughColumn(index),
	unfreeze: () => unfreezeColumns(),
	group: () => groupSelectedColumns(),
	ungroup: () => ungroupSelectedColumns(),
	statistics: ({ index }) => {
		selectColumn(index);
		openColumnStats();
	},
	"calculated-edit": ({ column }) => {
		const definition = calculatedColumnDefinition(column.key);
		if (definition) openCalculatedColumnDialog(definition);
	},
	"calculated-add": () => openCalculatedColumnDialog(),
	split: ({ column }) => openTextToColumns(column),
	"fill-examples": ({ column }) => openFillByExample(column),
	validation: ({ index }) => openValidationDialog(index),
	"paste-special": () => openPasteSpecial(),
	"trace-precedents": () => showTrace("precedents"),
	"trace-dependents": () => showTrace("dependents"),
	"trace-remove": () => removeTrace(),
	"note-edit": () => openNoteEditor(),
	"restore-value": () => restoreSelectionValues(),
	"note-delete": () => deleteActiveNote(),
	"note-list": () => openNoteList(),
};

// The grid's own keys for menu items, as aria-keyshortcuts names them.
const menuShortcuts = { cut: "Control+X", copy: "Control+C", paste: "Control+V", "paste-special": "Control+Alt+V", clear: "Delete" };

function buildMenu(items, context) {
	const list = document.createElement("div");
	list.className = "file-menu-list context-menu";
	list.setAttribute("role", "menu");
	list.setAttribute("aria-label", context.column ? `${context.column.label} actions` : "Row actions");
	for (const entry of items) {
		if (!entry) {
			const separator = document.createElement("div");
			separator.className = "menu-separator";
			separator.setAttribute("role", "separator");
			list.append(separator);
			continue;
		}
		const button = document.createElement("button");
		button.type = "button";
		button.className = "menu-item";
		button.setAttribute("role", "menuitem");
		button.dataset.action = entry.id;
		button.textContent = entry.label;
		// The keys that do the same from the grid, said with the item.
		const keys = menuShortcuts[entry.id];
		if (keys) button.setAttribute("aria-keyshortcuts", keys);
		setUnavailable(button, entry.disabled ? entry.reason || "Not available for this cell" : "");
		const page = state.page;
		button.addEventListener("click", () => {
			closeContextMenu(true);
			// Rows may have been replaced while the menu was open.
			if (state.page === page) runners[entry.id](context);
		});
		list.append(button);
	}
	return list;
}

const menuItems = () => [...(menu?.querySelectorAll(".menu-item:not(:disabled)") || [])];

function onMenuKeydown(event) {
	const items = menuItems();
	const current = items.indexOf(document.activeElement);
	const moves = { ArrowDown: current + 1, ArrowUp: current < 0 ? items.length - 1 : current - 1, Home: 0, End: items.length - 1 };
	if (event.key === "Escape" || event.key === "Tab") closeContextMenu(true);
	else if (event.key in moves) items[(moves[event.key] + items.length) % items.length]?.focus();
	else return;
	event.preventDefault();
	event.stopPropagation();
}

export function onGridContextMenu(event) {
	closeContextMenu();
	// A pivot result has its own controls, and an empty grid has nothing to act on.
	if (state.pivotResult || !state.page?.rows.length) return;
	const target = targetOf(event);
	if (!target) return;
	event.preventDefault();
	const context = contextFor(target);
	menu = buildMenu(contextMenuItems(context), context);
	menu.addEventListener("keydown", onMenuKeydown);
	addTypeAhead(menu, menuItems);
	menu.addEventListener("contextmenu", (inner) => inner.preventDefault());
	document.body.append(menu);
	// Open at the pointer, or beside the target for the keyboard, kept on screen.
	const rect = target.element.getBoundingClientRect();
	const x = event.clientX || rect.left + 12;
	const y = event.clientY || rect.bottom;
	menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
	menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
	menu.querySelector(".menu-item:not(:disabled)")?.focus({ preventScroll: true });
	openedAt = { left: elements.grid.scrollLeft, top: elements.grid.scrollTop };
}

export function registerContextMenuEvents() {
	elements.grid.addEventListener("contextmenu", onGridContextMenu);
	// Not every browser turns these keys into a contextmenu event.
	elements.grid.addEventListener("keydown", (event) => {
		if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
		event.preventDefault();
		onGridContextMenu({ target: elements.grid, clientX: 0, clientY: 0, preventDefault() {} });
	});
	document.addEventListener("mousedown", (event) => {
		if (menu && !menu.contains(event.target)) closeContextMenu();
	}, true);
	elements.grid.addEventListener("scroll", () => {
		if (openedAt && Math.abs(elements.grid.scrollLeft - openedAt.left) < 1 && Math.abs(elements.grid.scrollTop - openedAt.top) < 1) return;
		closeContextMenu();
	}, { passive: true });
	window.addEventListener("resize", () => closeContextMenu());
	window.addEventListener("blur", () => closeContextMenu());
}
