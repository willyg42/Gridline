// The Go To Special dialog: select the blank cells, typed values, formulas or
// errors among the loaded rows, or within the selection when it is more than
// one cell. The cells found become a selection of separate cells, which
// Delete, formatting and Ctrl+Enter act on. The rules are in
// go-to-special-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";
import { number } from "./format.js";
import { getCellValue, noteForCell, overlayForCell } from "./cell-values.js";
import { loadSelectionFirst } from "./selection-rows.js";
import { loadedPart, selectedAreas, selectedCellCount, selectionBounds, selectSeparateCells, severalAreas } from "./grid-selection.js";
import { separated } from "./selection-areas.js";
import { findSpecialCells, joinFound, specialKinds, specialSummary } from "./go-to-special-model.js";

let chosenKind = "blanks";

// The cells to search: the selection when it is more than one cell, else
// every loaded cell.
function searchArea() {
	const within = selectedCellCount() > 1;
	const bounds = within ? selectionBounds() : { startRow: 0, endRow: state.page.rows.length - 1, startColumn: 0, endColumn: state.page.columns.length - 1 };
	// With several areas selected, each of them.
	return { within, blocks: severalAreas() ? separated(selectedAreas()).map(loadedPart) : [bounds] };
}

export function showGoToSpecial() {
	if (!state.page?.rows.length || state.pivotResult) {
		showToast("Open a worksheet's rows before using Go To Special");
		return;
	}
	if (elements.goToDialog.open) elements.goToDialog.close();
	if (loadSelectionFirst("Go To Special", showGoToSpecial)) return;
	const { within } = searchArea();
	elements.goToSpecialIntro.textContent = within
		? "Selects the matching cells within the selection."
		: `Selects the matching cells in the ${number.format(state.page.rows.length)} loaded rows. Select a range first to look only there.`;
	elements.goToSpecialKinds.querySelectorAll("label").forEach((label) => label.remove());
	for (const kind of specialKinds) {
		const label = document.createElement("label");
		const input = document.createElement("input");
		input.type = "radio";
		input.name = "goToSpecialKind";
		input.value = kind.id;
		input.checked = kind.id === chosenKind;
		const text = document.createElement("span");
		text.textContent = kind.label;
		const description = document.createElement("small");
		description.textContent = kind.description;
		label.append(input, text, description);
		elements.goToSpecialKinds.append(label);
	}
	elements.goToSpecialHint.textContent = "";
	elements.goToSpecialHint.classList.remove("error");
	elements.goToSpecialDialog.showModal();
	elements.goToSpecialKinds.querySelector("input:checked")?.focus();
}

function selectSpecial(event) {
	event.preventDefault();
	const kind = elements.goToSpecialKinds.querySelector("input:checked")?.value || "blanks";
	chosenKind = kind;
	const { within, blocks } = searchArea();
	const read = (row, column) => ({ value: getCellValue(row, column), overlay: overlayForCell(row, column), note: noteForCell(row, column) });
	const found = blocks.map((bounds) => findSpecialCells(kind, bounds, read)).reduce(joinFound);
	const summary = specialSummary(kind, found, within);
	if (!found.cells.length) {
		// Nothing matches: say so and leave the dialog open for another choice.
		elements.goToSpecialHint.textContent = summary;
		elements.goToSpecialHint.classList.add("error");
		return;
	}
	elements.goToSpecialDialog.close();
	selectSeparateCells(found.cells);
	showToast(summary);
}

export function registerGoToSpecial() {
	elements.goToSpecialForm.addEventListener("submit", selectSpecial);
	elements.goToSpecialCancel.addEventListener("click", () => elements.goToSpecialDialog.close());
	elements.goToSpecialButton.addEventListener("click", showGoToSpecial);
}
