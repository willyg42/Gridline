// Data validation on a column: the Data validation dialog, the check on each
// typed entry, the marks on values that break a rule, and the picker for a
// list. Rules are kept with the connected table in the workbook; the table in
// Snowflake is never changed. The rules themselves are in validation-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { formulaCellKey, formulaForCell, getCellValue, overlayForCell } from "./cell-values.js";
import { activeFormulaTarget, commitEditAction, overlayFromInput } from "./cell-edits.js";
import { checkValue, describeValidation, invalidMessage, listItems, listValue, normalizeValidation, validationKinds } from "./validation-model.js";
import { refuseEdit } from "./protection.js";

// Whether values from the table are marked too (Circle invalid data). Not saved.
let circling = false;
let editingColumn = "";
const errorCode = /^#(DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|FORMULA!|LOOKUP!|BUSY!|STOPPED!|SPILL!|CALC!)$/;

export const validationFor = (columnKey) => (state.validations || []).find((rule) => rule.column === columnKey) || null;

function columnLabel(column) {
	return column?.label || column?.key || "This column";
}

// validateEntry checks a typed entry (not a formula) against its column's
// rule. A rejected entry throws the sentence to show; an accepted one comes
// back with the list's own spelling, and a warning when it breaks a "warn" rule.
export function validateEntry(column, overlay) {
	const rule = validationFor(column?.key);
	if (!rule || overlay?.kind !== "value") return { overlay, warning: "" };
	if (checkValue(rule, overlay.value)) {
		const spelled = typeof overlay.value === "string" ? listValue(rule, overlay.value) : overlay.value;
		return { overlay: spelled === overlay.value ? overlay : { ...overlay, value: spelled }, warning: "" };
	}
	const message = invalidMessage(rule, columnLabel(column));
	if (rule.onInvalid === "reject") throw new Error(`Not allowed: ${message}`);
	return { overlay, warning: `Kept, but ${message}` };
}

// invalidMark is the reason a drawn cell is marked as breaking its column's
// rule, or "". Typed values are always checked; table values and formula
// results only while Circle invalid data is on.
export function invalidMark(column, value, typed) {
	const rule = validationFor(column?.key);
	if (!rule || !(typed || circling)) return "";
	if (typeof value === "string" && errorCode.test(value)) return "";
	return checkValue(rule, value) ? "" : `Breaks the rule: ${invalidMessage(rule, columnLabel(column))}`;
}

export function circlingInvalid() {
	return circling;
}

// forgetValidationView stops circling and closes the list when another
// worksheet or table is shown.
export function forgetValidationView() {
	circling = false;
	closeListPicker();
}

// toggleInvalidCircles marks, or stops marking, every loaded value that breaks
// a rule, and says how many there are.
export function toggleInvalidCircles(on = !circling) {
	if (!on) {
		circling = false;
		actions.render();
		showToast("Validation circles cleared");
		return;
	}
	if (!state.validations?.length) {
		showToast("No column has a validation rule yet");
		return;
	}
	circling = true;
	actions.render();
	let count = 0;
	for (let row = 0; row < state.page.rows.length; row += 1) {
		state.page.columns.forEach((column, index) => {
			if (validationFor(column.key) && invalidMark(column, getCellValue(row, index), true)) count += 1;
		});
	}
	showToast(count ? `${count.toLocaleString("en-US")} loaded ${count === 1 ? "value breaks" : "values break"} a validation rule` : "Every loaded value meets its column's rule");
}

// The dialog.

function renderKindFields() {
	const kind = elements.validationKind.value;
	elements.validationItemsLabel.hidden = kind !== "list";
	elements.validationRangeFields.hidden = kind === "list";
	const type = kind === "date" ? "date" : "number";
	for (const field of [elements.validationMin, elements.validationMax]) {
		field.type = type;
		field.step = kind === "decimal" ? "any" : "1";
	}
	elements.validationRangeLegend.textContent = kind === "length" ? "Number of characters" : elements.validationDialog.dataset.percent === "true" && kind !== "date" ? "Allowed values, as percents (50 for 50%)" : "Allowed values";
}

export function openValidationDialog(columnIndex = activeFormulaTarget().column) {
	if (!state.page?.columns.length || state.pivotResult) {
		showToast("Data validation works on the columns of a connected table");
		return;
	}
	if (refuseEdit("validation")) return;
	const column = state.page.columns[columnIndex];
	if (!column) return;
	if (column.calculated || String(column.key).startsWith("__calculated__")) {
		showToast("A calculated column works its values out, so nothing is typed into it to check");
		return;
	}
	editingColumn = column.key;
	const rule = validationFor(column.key);
	elements.validationTitle.textContent = `Data validation · ${columnLabel(column)}`;
	elements.validationKind.replaceChildren(...validationKinds.map((kind) => new Option(kind.label, kind.id)));
	elements.validationKind.value = rule?.kind || (["number", "currency", "percent"].includes(column.type) ? "decimal" : column.type === "date" ? "date" : "list");
	elements.validationItems.value = rule?.kind === "list" ? `${rule.items.join("\n")}\n` : "";
	const percent = column.type === "percent";
	const shown = (value) => (value === undefined ? "" : percent && typeof value === "number" ? String(Math.round(value * 100 * 1e8) / 1e8) : value);
	elements.validationMin.value = shown(rule?.min);
	elements.validationMax.value = shown(rule?.max);
	elements.validationDialog.dataset.percent = String(percent);
	elements.validationReject.checked = rule?.onInvalid !== "warn";
	elements.validationWarn.checked = rule?.onInvalid === "warn";
	elements.validationRemove.hidden = !rule;
	elements.validationHint.textContent = "Checks values typed into this column. The table in Snowflake is not changed.";
	elements.validationHint.classList.remove("error");
	renderKindFields();
	elements.validationDialog.showModal();
	elements.validationKind.focus();
}

function saveValidation(event) {
	event.preventDefault();
	let rule;
	const kind = elements.validationKind.value;
	const percent = elements.validationDialog.dataset.percent === "true" && (kind === "whole" || kind === "decimal");
	// A percent column keeps 50% as 0.5: the limits are typed as percents.
	const limit = (text) => (percent && String(text).trim() !== "" && Number.isFinite(Number(text)) ? Number(text) / 100 : text);
	try {
		rule = normalizeValidation({
			column: editingColumn,
			kind,
			items: listItems(elements.validationItems.value),
			min: limit(elements.validationMin.value),
			max: limit(elements.validationMax.value),
			percent,
			onInvalid: elements.validationWarn.checked ? "warn" : "reject",
		});
	} catch (error) {
		elements.validationHint.textContent = error.message;
		elements.validationHint.classList.add("error");
		return;
	}
	state.validations = [...(state.validations || []).filter((existing) => existing.column !== rule.column), rule];
	elements.validationDialog.close();
	actions.persistWorkbook();
	actions.render();
	showToast(`This column now allows ${describeValidation(rule)}`);
}

function removeValidation() {
	state.validations = (state.validations || []).filter((rule) => rule.column !== editingColumn);
	elements.validationDialog.close();
	actions.persistWorkbook();
	actions.render();
	showToast("Validation rule removed");
}

// The list picker: a ▾ on the active cell of a list column, and Alt+Down.

let picker = null;
let pickerAt = "";
let pickerPage = null;

export function closeListPicker() {
	picker?.remove();
	picker = null;
	pickerAt = "";
}

export const listPickerOpen = () => Boolean(picker);

// keepListPickerAt closes the list unless it belongs to this cell, so a
// redraw (a page of rows arriving) does not close it under the user.
export function keepListPickerAt(row, column) {
	if (picker && (pickerAt !== `${row}:${column}` || pickerPage !== state.page)) closeListPicker();
}

function chooseFromList(row, column, item) {
	closeListPicker();
	const key = formulaCellKey(row, column);
	const previous = overlayForCell(row, column);
	let next;
	try {
		next = validateEntry(state.page.columns[column], overlayFromInput(item, state.page.columns[column], true)).overlay;
	} catch (error) {
		showToast(error.message);
		return;
	}
	if (commitEditAction("Cell edit", [{ key, previous, next }])) {
		actions.persistWorkbook();
		actions.render();
	}
	elements.grid.focus({ preventScroll: true });
}

// openListPicker shows the list of the active cell's column under the cell;
// it does nothing (and says false) when the column has no list.
export function openListPicker() {
	const { row, column } = activeFormulaTarget();
	const rule = validationFor(state.page?.columns[column]?.key);
	if (rule?.kind !== "list" || formulaForCell(row, column)) return false;
	closeListPicker();
	pickerAt = `${row}:${column}`;
	pickerPage = state.page;
	const cell = elements.body.querySelector(`td[data-row="${row}"][data-column="${column}"]`);
	if (!cell) return false;
	const current = String(getCellValue(row, column) ?? "").toLowerCase();
	const list = document.createElement("ul");
	list.className = "validation-list";
	list.setAttribute("role", "listbox");
	list.setAttribute("aria-label", `Allowed values for ${columnLabel(state.page.columns[column])}`);
	list.tabIndex = -1;
	let active = Math.max(0, rule.items.findIndex((item) => item.toLowerCase() === current));
	const options = rule.items.map((item, index) => {
		const option = document.createElement("li");
		option.setAttribute("role", "option");
		option.id = `validation-option-${index}`;
		option.textContent = item;
		option.addEventListener("mousedown", (event) => {
			event.preventDefault();
			chooseFromList(row, column, item);
		});
		return option;
	});
	const mark = () => {
		options.forEach((option, index) => option.setAttribute("aria-selected", String(index === active)));
		list.setAttribute("aria-activedescendant", options[active].id);
		options[active].scrollIntoView?.({ block: "nearest" });
	};
	list.append(...options);
	const page = Math.max(1, Math.floor(240 / 24) - 1);
	let typed = "";
	let typedAt = 0;
	list.addEventListener("keydown", (event) => {
		const move = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: options.length - 1, PageDown: active + page, PageUp: active - page }[event.key];
		if (move !== undefined && !(event.altKey && event.key === "ArrowUp")) {
			event.preventDefault();
			event.stopPropagation();
			active = Math.min(options.length - 1, Math.max(0, move));
			mark();
		} else if (event.key === "Enter" || event.key === "Tab") {
			event.preventDefault();
			event.stopPropagation();
			chooseFromList(row, column, rule.items[active]);
		} else if (event.key === "Escape" || (event.altKey && event.key === "ArrowUp")) {
			event.preventDefault();
			event.stopPropagation();
			closeListPicker();
			elements.grid.focus({ preventScroll: true });
		} else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
			// Typing jumps to the first value that starts with the letters typed.
			event.preventDefault();
			event.stopPropagation();
			typed = event.timeStamp - typedAt > 800 ? event.key : typed + event.key;
			typedAt = event.timeStamp;
			const found = rule.items.findIndex((item) => item.toLowerCase().startsWith(typed.toLowerCase()));
			if (found >= 0) {
				active = found;
				mark();
			}
		}
	});
	list.addEventListener("focusout", () => setTimeout(() => { if (picker && !picker.contains(document.activeElement)) closeListPicker(); }));
	const box = cell.getBoundingClientRect();
	Object.assign(list.style, { left: `${box.left}px`, top: `${box.bottom + 2}px`, minWidth: `${Math.max(box.width, 120)}px` });
	document.body.append(list);
	picker = list;
	// Open above the cell when there is no room below, and keep it on screen.
	const size = list.getBoundingClientRect();
	const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
	const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
	if (box.bottom + 2 + size.height > viewportHeight && box.top - 2 - size.height >= 0) list.style.top = `${box.top - 2 - size.height}px`;
	else if (box.bottom + 2 + size.height > viewportHeight) list.style.top = `${Math.max(0, viewportHeight - size.height)}px`;
	if (box.left + size.width > viewportWidth) list.style.left = `${Math.max(0, viewportWidth - size.width)}px`;
	mark();
	list.focus();
	return true;
}

// renderListButton puts the ▾ on the active cell when its column has a list.
export function renderListButton(cell, row, column) {
	const rule = validationFor(state.page?.columns[column]?.key);
	if (!cell || rule?.kind !== "list" || formulaForCell(row, column)) return;
	cell.classList.add("has-list-button");
	cell.setAttribute("aria-haspopup", "listbox");
	cell.setAttribute("aria-keyshortcuts", "Alt+ArrowDown");
	const button = document.createElement("span");
	button.className = "validation-list-button";
	button.title = "Choose from the list (Alt+Down)";
	button.setAttribute("aria-hidden", "true");
	button.textContent = "▾";
	button.addEventListener("mousedown", (event) => {
		event.preventDefault();
		event.stopPropagation();
		if (picker && pickerAt === `${row}:${column}`) {
			closeListPicker();
			return;
		}
		openListPicker();
	});
	cell.append(button);
}

export function registerValidation() {
	if (!elements.validationForm) return;
	elements.validationForm.addEventListener("submit", saveValidation);
	elements.validationKind.addEventListener("change", renderKindFields);
	elements.validationCancel.addEventListener("click", () => elements.validationDialog.close());
	elements.validationRemove.addEventListener("click", removeValidation);
	elements.grid.addEventListener?.("scroll", closeListPicker, { passive: true });
	window.addEventListener?.("resize", closeListPicker);
}
