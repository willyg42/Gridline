// The Fill from examples dialog: type what a new column should show for a row
// or two, and the pattern found becomes a calculated column the warehouse
// fills for every row; the source stays as it is. The rules are in
// fill-by-example-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { setUnavailable } from "./availability.js";
import { addCalculatedColumns } from "./calculated-columns.js";
import { fill, maximumFormulaLength, maximumSourceColumns, synthesize } from "./fill-by-example-model.js";
import { refuseEdit } from "./protection.js";

const exampleRows = 8;
const textTypes = ["text", "status"];

// While the dialog is open: the source columns, the rows shown, and the
// pattern found so far.
let open = null;

// sourceColumns are the text columns of the selection (the active column's
// when one column is selected), at most a few.
function sourceColumns(clicked) {
	const columns = state.page?.columns || [];
	const selection = state.selection || {};
	let indexes = [];
	if (selection.mode === "cells" || selection.mode === "columns") {
		const low = Math.min(selection.anchorColumn, selection.focusColumn);
		const high = Math.max(selection.anchorColumn, selection.focusColumn);
		for (let index = low; index <= high; index += 1) indexes.push(index);
	}
	if (clicked) {
		const at = columns.findIndex((column) => column.key === clicked.key);
		if (!indexes.includes(at)) indexes = [at];
	}
	return indexes.map((index) => columns[index]).filter((column) => column && !column.calculated && textTypes.includes(column.type)).slice(0, maximumSourceColumns);
}

// rowsFor are loaded rows to type examples against: ones with some source
// text, and no two alike.
function rowsFor(columns) {
	const seen = new Set();
	const rows = [];
	for (const row of state.page?.rows || []) {
		const values = columns.map((column) => row[column.key]);
		if (values.every((value) => value === null || value === undefined || value === "")) continue;
		const key = JSON.stringify(values);
		if (seen.has(key)) continue;
		seen.add(key);
		rows.push(row);
		if (rows.length === exampleRows) break;
	}
	return rows;
}

function uniqueName(base) {
	const taken = new Set(state.availableColumns.map((column) => String(column.label || column.key).toLocaleLowerCase()));
	if (!taken.has(base.toLocaleLowerCase())) return base;
	for (let number = 2; ; number += 1) if (!taken.has(`${base} ${number}`.toLocaleLowerCase())) return `${base} ${number}`;
}

function inputs() {
	return [...elements.fillExamplePreview.querySelectorAll("input")];
}

// update looks for a pattern in what is typed and shows what it gives the
// other rows, greyed, in their empty boxes.
function update() {
	if (!open) return;
	const examples = inputs().map((input, index) => ({ row: open.rows[index], text: input.value })).filter((example) => example.text !== "");
	open.found = examples.length ? synthesize(open.columns, examples) : null;
	for (const [index, input] of inputs().entries()) {
		input.placeholder = open.found && !input.value ? fill(open.found, open.columns, open.rows[index]) : "";
	}
	// The hint is a status line, read out when it changes, so it is written
	// only when what it says changes, not on every key.
	let text;
	if (!examples.length) text = "Type what the new column should show for the first row. The other rows show what the pattern gives them.";
	else if (!open.found) text = "No pattern gives all of these from their rows. Check them, or type another example.";
	else if (open.found.pieces.every((piece) => piece.constant !== undefined)) text = `Formula ${open.found.formula}, the same text in every row. If the text comes from the row, type a second example.`;
	else text = `Formula ${open.found.formula}. Every row of the table is filled in the warehouse; check the greyed rows, and type over any that are wrong.`;
	const hint = elements.fillExampleHint;
	hint.classList.toggle("error", Boolean(examples.length && !open.found));
	if (hint.textContent !== text) hint.textContent = text;
	setUnavailable(elements.fillExampleSave, open.found ? "" : examples.length ? "No pattern fits the examples yet" : "Type an example first");
}

// openFillByExample opens the dialog for the selected text columns, or for
// `clicked` (a heading's column) when it is outside the selection.
export function openFillByExample(clicked = null) {
	if (!state.page?.rows.length || state.pivotResult) {
		showToast(state.pivotResult ? "Fill from examples works on a table's rows, not on a pivot" : "Open a worksheet with rows to fill from examples");
		return;
	}
	if (refuseEdit("calculated")) return;
	const columns = sourceColumns(clicked);
	if (!columns.length) {
		showToast("Fill from examples reads text columns: select one or more text columns first");
		return;
	}
	const rows = rowsFor(columns);
	if (!rows.length) {
		showToast("The loaded rows have no text in those columns");
		return;
	}
	open = { columns, rows, found: null };
	const labels = columns.map((column) => column.label);
	elements.fillExampleIntro.textContent = `From ${labels.join(", ")}: type what the new column should show for a row or two, and the pattern found fills every row of the table as a calculated column. ${labels.length > 1 ? "These columns stay" : "The column stays"} as ${labels.length > 1 ? "they are" : "it is"}.`;
	const head = document.createElement("thead");
	const headRow = document.createElement("tr");
	for (const label of [...labels, "New column"]) {
		const cell = document.createElement("th");
		cell.scope = "col";
		cell.textContent = label;
		headRow.append(cell);
	}
	head.append(headRow);
	const body = document.createElement("tbody");
	rows.forEach((row, index) => {
		const line = document.createElement("tr");
		for (const column of columns) {
			const cell = document.createElement("td");
			cell.textContent = row[column.key] === null || row[column.key] === undefined ? "" : String(row[column.key]);
			line.append(cell);
		}
		const cell = document.createElement("td");
		const input = document.createElement("input");
		input.autocomplete = "off";
		input.spellcheck = false;
		input.maxLength = 200;
		input.ariaLabel = `New column for row ${index + 1}`;
		input.addEventListener("input", update);
		cell.append(input);
		line.append(cell);
		body.append(line);
	});
	elements.fillExamplePreview.replaceChildren(head, body);
	elements.fillExampleName.value = uniqueName(`${labels[0]} filled`);
	update();
	if (!elements.fillExampleDialog.open) elements.fillExampleDialog.showModal();
	inputs()[0]?.focus();
}

function onSubmit(event) {
	event.preventDefault();
	if (!open?.found) {
		update();
		inputs().find((input) => !input.value)?.focus();
		return;
	}
	if (open.found.formula.length > maximumFormulaLength) {
		elements.fillExampleHint.classList.add("error");
		elements.fillExampleHint.textContent = `That formula is longer than the warehouse takes (${maximumFormulaLength} characters). Type a shorter example.`;
		return;
	}
	const name = elements.fillExampleName.value.trim();
	if (!name) {
		elements.fillExampleHint.classList.add("error");
		elements.fillExampleHint.textContent = "Name the new column.";
		elements.fillExampleName.focus();
		return;
	}
	try {
		addCalculatedColumns([{ name, expression: open.found.formula, type: "text" }]);
	} catch (error) {
		elements.fillExampleHint.classList.add("error");
		elements.fillExampleHint.textContent = error.message;
		return;
	}
	elements.fillExampleDialog.close();
}

export function registerFillByExample() {
	elements.fillExampleForm.addEventListener("submit", onSubmit);
	elements.fillExampleCancel.addEventListener("click", () => elements.fillExampleDialog.close());
}
