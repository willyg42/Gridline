// The Custom order dialog: a text column's values, dragged (or moved with the
// arrow buttons, or Alt+arrows) into the order they are to sort in. The values
// are read from the whole table, at most a hundred of them.
import { actions } from "./actions.js";
import { announce } from "./announce.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { elements } from "./elements.js";
import { api, calendarOrder } from "./globals.js";
import { askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { valuesRead } from "./scan-rules.js";
import { maximumOrderValues, orderableColumn, orderOf, setSortOrder } from "./sort-order.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { isPivotActive } from "./worksheet-state.js";

let column = null; // the column the dialog is open for
let applied; // what else to do once an order is chosen
let source = "";
let values = [];
let calendar = false; // its values are all weekdays or months
let dragged = -1;
let reading = 0;

const compared = (value) => String(value).trim().toLowerCase();

// orderedValues is the list the dialog starts with: the order the column has,
// then what else it holds; with no order yet, weekdays and months as the
// calendar runs and anything else A to Z.
export function orderedValues(given, held) {
	const order = calendarOrder(held);
	const rank = order ? new Map(order.map((name, index) => [compared(name), index])) : null;
	const natural = [...held].sort((left, right) => (rank ? rank.get(compared(left)) - rank.get(compared(right)) : left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" })));
	const seen = new Set();
	return [...(given || []), ...natural].filter((value) => compared(value) && !seen.has(compared(value)) && seen.add(compared(value))).slice(0, maximumOrderValues);
}

// moveValue puts the value at `from` at `to`, or leaves the list be.
export function moveValue(list, from, to) {
	if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
	const next = [...list];
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

function move(from, to, focus) {
	const next = moveValue(values, from, to);
	if (next === values) return;
	values = next;
	draw();
	elements.sortOrderList.children[to]?.querySelector(focus)?.focus();
	announce(`${values[to]} is now ${to + 1} of ${values.length}`);
}

function draw() {
	elements.sortOrderList.replaceChildren(...values.map((value, index) => {
		const item = document.createElement("li");
		item.draggable = true;
		const name = document.createElement("span");
		name.textContent = value;
		name.title = value;
		const button = (className, text, step) => {
			const element = document.createElement("button");
			element.type = "button";
			element.className = `button ghost ${className}`;
			element.textContent = text;
			element.setAttribute("aria-label", `Move ${value} ${step < 0 ? "up" : "down"}`);
			element.disabled = index + step < 0 || index + step >= values.length;
			element.addEventListener("click", () => move(index, index + step, `.${className}:not(:disabled), button:not(:disabled)`));
			return element;
		};
		item.append(name, button("move-up", "↑", -1), button("move-down", "↓", 1));
		item.addEventListener("keydown", (event) => {
			if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
			event.preventDefault();
			move(index, index + (event.key === "ArrowUp" ? -1 : 1), "button:not(:disabled)");
		});
		item.addEventListener("dragstart", (event) => {
			dragged = index;
			item.classList.add("dragging");
			event.dataTransfer?.setData("text/plain", value);
		});
		item.addEventListener("dragend", () => item.classList.remove("dragging"));
		item.addEventListener("dragover", (event) => event.preventDefault());
		item.addEventListener("drop", (event) => {
			event.preventDefault();
			move(dragged, index, "button:not(:disabled)");
			dragged = -1;
		});
		return item;
	}));
}

function ready(yes) {
	elements.sortOrderDone.disabled = !yes;
}

export async function openSortOrder(chosen, then) {
	if (!orderableColumn(chosen) || isBlankSheetSource(state.source) || state.columnLayout.restricted?.includes(chosen.key)) return;
	const question = largeScanQuestion(valuesRead);
	if (question && !(await askLargeScan(question))) return;
	column = chosen;
	applied = then;
	source = state.source;
	values = [];
	calendar = false;
	const request = ++reading;
	const dialog = elements.sortOrderDialog;
	elements.sortOrderTitle.textContent = `Custom order for ${chosen.label}`;
	elements.sortOrderNote.textContent = "Reading the column's values…";
	draw();
	ready(false);
	dialog.showModal();
	try {
		const result = await api("/api/v1/distinct-values", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ source, column: chosen.key, filters: [], limit: maximumOrderValues, calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) }),
			fallbackMessage: "Could not read the values",
		});
		if (request !== reading || !dialog.open || state.source !== source) return;
		const held = (result.values || []).map((item) => item.value).filter((value) => value !== null && value !== undefined).map(String);
		calendar = Boolean(calendarOrder(held));
		values = orderedValues(orderOf(state.columnLayout, chosen.key), held);
		elements.sortOrderNote.textContent = [
			"Drag the values into the order they sort in, first at the top.",
			result.truncated ? `Only the ${maximumOrderValues} most common values are listed.` : "",
			"Values not listed sort after these.",
		].filter(Boolean).join(" ");
		draw();
		ready(values.length > 0);
		elements.sortOrderList.querySelector("button:not(:disabled)")?.focus();
	} catch (error) {
		if (request === reading) elements.sortOrderNote.textContent = error.message;
	}
}

// apply keeps the column's order and sorts by it. A pivot is redrawn in it.
function apply(order, message) {
	if (!column || state.source !== source) return;
	setSortOrder(column.key, order);
	elements.sortOrderDialog.close();
	if (isPivotActive(state.pivot)) {
		actions.persistWorkbook();
		actions.render();
		showToast(`${column.label} is in ${order?.length ? "your order" : "A to Z order"}`);
		if (order?.length) applied?.();
		return;
	}
	Object.assign(state, { sort: column.key, direction: "asc", thenBy: [] });
	actions.resetPaging(message);
}

elements.sortOrderForm?.addEventListener("submit", (event) => {
	event.preventDefault();
	if (values.length) apply([...values], `Sorting by ${column.label} (custom order)…`);
});
elements.sortOrderRemove?.addEventListener("click", () => apply(calendar ? [] : undefined, `Sorting by ${column?.label} (A to Z)…`));
elements.sortOrderCancel?.addEventListener("click", () => elements.sortOrderDialog.close());
