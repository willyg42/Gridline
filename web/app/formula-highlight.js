// While a formula is being typed in the formula bar, each reference is tinted
// in its own colour, and the column headings and loaded cells it points at
// carry the same colour. The tint is a layer over the text field that
// mirrors its text, because a text field cannot colour parts of its value.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { formulaReferences, referenceColourCount, referenceColourFor, referencedColumns } from "./reference-colours.js";

let references = [];
let layer = null;

// editing: the formula bar has focus and holds a formula.
const editing = () => document.activeElement === elements.formula && String(elements.formula.value || "").startsWith("=");

function ensureLayer() {
	if (layer || !elements.formula?.parentElement) return layer;
	layer = document.createElement("div");
	layer.className = "formula-highlight";
	layer.setAttribute("aria-hidden", "true");
	elements.formula.parentElement.insertBefore(layer, elements.formula);
	return layer;
}

function paintLayer() {
	const target = ensureLayer();
	if (!target) return;
	target.replaceChildren();
	target.hidden = !references.length;
	if (!references.length) return;
	const field = elements.formula;
	Object.assign(target.style, { left: `${field.offsetLeft}px`, top: `${field.offsetTop}px`, width: `${field.offsetWidth}px`, height: `${field.offsetHeight}px` });
	const text = elements.formula.value;
	let at = 0;
	for (const reference of references) {
		if (reference.start > at) target.append(text.slice(at, reference.start));
		const mark = document.createElement("span");
		mark.className = `formula-ref ref-colour-${reference.colour}`;
		mark.textContent = text.slice(reference.start, reference.end);
		target.append(mark);
		at = reference.end;
	}
	target.append(text.slice(at));
	target.scrollLeft = elements.formula.scrollLeft;
}

const colourClasses = ["ref-highlight", ...Array.from({ length: referenceColourCount }, (_, index) => `ref-colour-${index}`)];

function clearColour(element) {
	element.classList.remove(...colourClasses);
}

// applyReferenceColour marks one header or body cell; the grid calls it as it
// draws cells, so a redraw keeps the colours.
export function applyReferenceColour(cell, columnIndex, rowIndex = null) {
	if (!references.length) {
		if (cell.classList.contains?.("ref-highlight")) clearColour(cell);
		return;
	}
	clearColour(cell);
	const colour = rowIndex === null
		? referencedColumns(references).get(columnIndex)
		: referenceColourFor(references, columnIndex, state.pageRowNumbers?.[rowIndex] ?? rowIndex + 1);
	if (colour === undefined || colour === null) return;
	cell.classList.add("ref-highlight", `ref-colour-${colour}`);
}

function paintGrid() {
	for (const heading of document.querySelectorAll("#gridHead th[data-column]")) applyReferenceColour(heading, Number(heading.dataset.column));
	for (const cell of document.querySelectorAll("#gridBody td[data-column][data-row]")) applyReferenceColour(cell, Number(cell.dataset.column), Number(cell.dataset.row));
}

// refreshFormulaHighlight works the references out again from the formula bar.
export function refreshFormulaHighlight() {
	const next = editing() && !state.pivotResult ? formulaReferences(elements.formula.value) : [];
	const changed = JSON.stringify(next) !== JSON.stringify(references);
	references = next;
	paintLayer();
	if (changed) paintGrid();
}

export function currentReferences() {
	return references;
}

export function registerFormulaHighlight() {
	if (!elements.formula) return;
	for (const type of ["input", "focus", "blur", "keyup", "click", "select"]) elements.formula.addEventListener(type, () => queueMicrotask(refreshFormulaHighlight));
	elements.formula.addEventListener("scroll", () => {
		if (layer) layer.scrollLeft = elements.formula.scrollLeft;
	});
}
