// While a formula is being typed, in the formula bar or in the
// calculated-column settings, each reference is tinted
// in its own colour, and the column headings and loaded cells it points at
// carry the same colour. The tint is a layer over the text field that
// mirrors its text, because a text field cannot colour parts of its value.
import { elements } from "./elements.js";
import { findWorksheet } from "./sheet-references.js";
import { state } from "./state.js";
import { columnReferences, formulaReferences, referenceColourCount, referenceColourFor, referencedColumns } from "./reference-colours.js";

let references = [];
const layers = new Map();

// The formula bar counts while it has focus and holds a formula; the
// calculated-column formula counts while its settings are open.
const editingCell = () => document.activeElement === elements.formula && String(elements.formula.value || "").startsWith("=");
const editingColumn = () => Boolean(elements.calculatedColumnDialog?.open) && !editingCell();

function ensureLayer(field) {
	if (layers.has(field) || !field?.parentElement) return layers.get(field);
	const layer = document.createElement("div");
	layer.className = "formula-highlight";
	layer.setAttribute("aria-hidden", "true");
	field.parentElement.insertBefore(layer, field);
	layers.set(field, layer);
	return layer;
}

function paintLayer(field, references) {
	const target = references.length ? ensureLayer(field) : layers.get(field);
	if (!target) return;
	target.replaceChildren();
	target.hidden = !references.length;
	if (!references.length) return;
	// The same type as the field, so each tint sits exactly on its text.
	const type = getComputedStyle(field);
	for (const property of ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "paddingLeft", "paddingRight", ...(field.tagName === "TEXTAREA" ? ["paddingTop", "paddingBottom"] : [])]) target.style[property] = type[property];
	Object.assign(target.style, { left: `${field.offsetLeft}px`, top: `${field.offsetTop}px`, width: `${field.tagName === "TEXTAREA" ? field.clientWidth + 2 : field.offsetWidth}px`, height: `${field.offsetHeight}px` });
	const text = field.value;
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
	target.scrollLeft = field.scrollLeft;
	target.scrollTop = field.scrollTop;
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

// onThisSheet says a reference is to the worksheet on screen: one with no
// name is to the formula's own.
const onThisSheet = ({ sheet }) => state.activeWorksheetId === (sheet === undefined ? state.heldFormula?.sheetId ?? state.activeWorksheetId : findWorksheet(state.worksheets, sheet)?.id);

// refreshFormulaHighlight works the references out again from the formula
// being edited.
export function refreshFormulaHighlight() {
	const inColumn = editingColumn();
	const next = state.pivotResult && !state.heldFormula ? [] : editingCell() ? formulaReferences(elements.formula.value) : inColumn ? columnReferences(elements.calculatedColumnFormula.value, state.page?.columns || []) : [];
	const shown = next.filter(onThisSheet);
	const changed = JSON.stringify(shown) !== JSON.stringify(references);
	references = shown;
	paintLayer(elements.formula, inColumn ? [] : next);
	paintLayer(elements.calculatedColumnFormula, inColumn ? next : []);
	if (changed) paintGrid();
}

export function currentReferences() {
	return references;
}

export function registerFormulaHighlight() {
	if (!elements.formula) return;
	for (const type of ["input", "focus", "blur", "keyup", "click", "select"]) elements.formula.addEventListener(type, () => queueMicrotask(refreshFormulaHighlight));
	for (const field of [elements.formula, elements.calculatedColumnFormula]) {
		field?.addEventListener("scroll", () => {
			if (layers.has(field)) Object.assign(layers.get(field), { scrollLeft: field.scrollLeft, scrollTop: field.scrollTop });
		});
	}
}
