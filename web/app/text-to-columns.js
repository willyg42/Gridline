// The Text to columns dialog: split a text column at a separator into new
// calculated columns, so the warehouse splits every row and the source stays
// as it is. The rules are in text-to-columns-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { addCalculatedColumns } from "./calculated-columns.js";
import { maximumSplitColumns, separators, splitColumnNames, splitFormulas, splitValue, suggestedCount } from "./text-to-columns-model.js";
import { refuseEdit } from "./protection.js";

const previewRows = 5;

// The column being split while the dialog is open.
let splitting = null;

function chosenSeparator() {
	const choice = separators.find((separator) => separator.id === elements.splitSeparator.value);
	return choice?.id === "other" ? elements.splitOther.value : choice?.text || "";
}

function loadedValues() {
	return (state.page?.rows || []).map((row) => row[splitting.key]).filter((value) => value !== null && value !== undefined && value !== "");
}

function chosenCount() {
	const count = Math.trunc(Number(elements.splitCount.value));
	return Number.isFinite(count) ? Math.min(maximumSplitColumns, Math.max(2, count)) : 2;
}

function renderPreview() {
	const separator = chosenSeparator();
	elements.splitOtherLabel.hidden = elements.splitSeparator.value !== "other";
	const count = chosenCount();
	const names = splitColumnNames(splitting.label, count, state.availableColumns.map((column) => column.label || column.key));
	const head = document.createElement("thead");
	const headRow = document.createElement("tr");
	for (const label of [splitting.label, ...names]) {
		const cell = document.createElement("th");
		cell.scope = "col";
		cell.textContent = label;
		headRow.append(cell);
	}
	head.append(headRow);
	const body = document.createElement("tbody");
	for (const value of loadedValues().slice(0, previewRows)) {
		const row = document.createElement("tr");
		for (const text of [value, ...(separator ? splitValue(value, separator, count) : Array(count).fill(""))]) {
			const cell = document.createElement("td");
			cell.textContent = String(text);
			row.append(cell);
		}
		body.append(row);
	}
	elements.splitPreview.replaceChildren(head, body);
	elements.splitHint.classList.toggle("error", !separator);
	elements.splitHint.textContent = separator
		? `Adds ${count} calculated columns at the right end. The last one keeps the rest of the text, and a row with fewer pieces leaves the later columns blank.`
		: "Type the separator to split at.";
}

export function openTextToColumns(column) {
	if (!column || !state.page?.rows.length) {
		showToast("Open a worksheet and pick a text column to split");
		return;
	}
	if (refuseEdit("calculated")) return;
	splitting = column;
	elements.splitIntro.textContent = `Split ${column.label} at each separator into new calculated columns. Every row of the table is split in the warehouse; ${column.label} itself stays as it is.`;
	if (!elements.splitSeparator.options.length) {
		elements.splitSeparator.replaceChildren(...separators.map((separator) => new Option(separator.text ? `${separator.label} ( ${separator.text} )` : separator.label, separator.id)));
	}
	// Start from the separator the loaded values use most.
	const values = loadedValues();
	const common = separators.filter((separator) => separator.text).map((separator) => ({ separator, uses: values.filter((value) => String(value).includes(separator.text)).length })).sort((left, right) => right.uses - left.uses)[0];
	elements.splitSeparator.value = common?.uses ? common.separator.id : "comma";
	elements.splitOther.value = "";
	elements.splitCount.value = String(suggestedCount(values, chosenSeparator()));
	renderPreview();
	if (!elements.splitDialog.open) elements.splitDialog.showModal();
	elements.splitSeparator.focus();
}

function onSplitSubmit(event) {
	event.preventDefault();
	const separator = chosenSeparator();
	if (!separator) {
		renderPreview();
		return;
	}
	const count = chosenCount();
	const names = splitColumnNames(splitting.label, count, state.availableColumns.map((column) => column.label || column.key));
	const formulas = splitFormulas(splitting.label, separator, count);
	try {
		addCalculatedColumns(names.map((name, index) => ({ name, expression: formulas[index], type: "text" })));
	} catch (error) {
		elements.splitHint.classList.add("error");
		elements.splitHint.textContent = error.message;
		return;
	}
	elements.splitDialog.close();
}

export function registerTextToColumns() {
	elements.splitForm.addEventListener("submit", onSplitSubmit);
	elements.splitCancel.addEventListener("click", () => elements.splitDialog.close());
	elements.splitSeparator.addEventListener("change", () => {
		if (elements.splitSeparator.value !== "other") elements.splitCount.value = String(suggestedCount(loadedValues(), chosenSeparator()));
		renderPreview();
		if (elements.splitSeparator.value === "other") elements.splitOther.focus();
	});
	elements.splitOther.addEventListener("input", () => {
		elements.splitCount.value = String(suggestedCount(loadedValues(), chosenSeparator()));
		renderPreview();
	});
	elements.splitCount.addEventListener("input", renderPreview);
}
