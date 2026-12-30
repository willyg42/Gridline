// The ruled area beside a table's last column and below its last row holds no
// cells, though it looks as if it does. A press there leaves the selection
// where it was; what is typed, pasted or deleted next is refused, with what to
// do instead (a calculated column with the formula typed, or a blank sheet), rather than changing the cell picked before. Moving with the
// keyboard, or a press on a cell, goes on from that cell as usual.
import { actions } from "./actions.js";
import { blankSheetFormula } from "./blank-sheet-formula.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { isColumnTotal, readsByLetter, wholeColumnsAsNames } from "./column-total.js";
import { elements } from "./elements.js";
import { setLiveText } from "./live-text.js";
import { state } from "./state.js";
import { showToast } from "./toast.js";

// pressedWith is the selection as it was when the press landed outside; any
// other selection since then means the person has moved on.
let pressedWith = null;
// refused says something typed there was refused: the Enter or Tab that ends it
// must not move on to a cell for the next words to land in.
let refused = false;
// What was typed there so far, offered as a calculated column's formula.
let typed = "";
const selectionNow = () => JSON.stringify([state.activeWorksheetId, state.selection]);

export const outsideCells = () => pressedWith !== null && pressedWith === selectionNow();

// landsOutside says whether a press in the grid is on its empty ruled area:
// not on a cell, a heading or a control, and not on a scroll bar.
export function landsOutside(event, grid = elements.grid) {
	const box = grid.getBoundingClientRect?.();
	if (box && (event.clientX - box.left > grid.clientWidth || event.clientY - box.top > grid.clientHeight)) return false;
	const cell = event.target?.closest?.("td, th");
	if (!cell) return !event.target?.closest?.("button, input, select, a");
	return Boolean(cell.classList?.contains?.("calculated-add-cell"));
}

export function noteOutsidePress() {
	pressedWith = selectionNow();
	refused = false;
	typed = "";
	elements.grid.classList.add("outside-cells");
	setLiveText(elements.selectionSummary, "No cells here · select a cell to work with it");
}

export function leaveOutside() {
	if (pressedWith === null) return;
	pressedWith = null;
	typed = "";
	elements.grid.classList.remove("outside-cells");
}

// changesCells says whether a key press would change the selected cells:
// typing, F2, Delete, and the shortcuts that fill, format or enter something.
export function changesCells(event) {
	const modifier = event.ctrlKey || event.metaKey;
	const key = event.key.toLowerCase();
	if (event.key === "Delete" || event.key === "Backspace") return true;
	if (event.key === "F2") return !event.shiftKey;
	if (event.key === "Process" || event.keyCode === 229) return true;
	// Shift+Space picks the row.
	if (event.key === " " && event.shiftKey && !modifier) return false;
	if (event.key.length === 1 && !event.metaKey && event.ctrlKey === event.altKey) return true;
	if (event.altKey && !modifier) return event.key === "=" || event.code === "Equal";
	if (!modifier || event.altKey) return false;
	if (event.shiftKey) return /^Digit[1345]$/.test(event.code || "");
	return ["d", "r", "e", ";", "enter"].includes(key) || event.code === "Semicolon";
}

const passive = ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"];

// refuseOutside answers a key press after a press outside the cells: true
// when it was refused. One that moves the selection ends the matter.
export function refuseOutside(event) {
	if (!outsideCells()) {
		leaveOutside();
		return false;
	}
	if (changesCells(event)) {
		event.preventDefault();
		refused = true;
		if (event.key === "Backspace") typed = typed.slice(0, -1);
		else if (event.key === "Delete") typed = "";
		else if (event.key.length === 1 && event.ctrlKey === event.altKey) typed += event.key;
		sayNoCells();
		return true;
	}
	if (refused && ["Enter", "Tab"].includes(event.key)) {
		event.preventDefault();
		// A whole formula ended with Enter opens as a calculated column, which
		// Save adds or Esc drops.
		if (event.key === "Enter" && isFormula(typed) && !isBlankSheetSource(state.source)) {
			const formula = typed;
			leaveOutside();
			setLiveText(elements.selectionSummary, "");
			actions.addCalculatedColumn(formula);
		}
		return true;
	}
	const copies = (event.ctrlKey || event.metaKey) && ["c", "x", "v"].includes(event.key.toLowerCase());
	if (!passive.includes(event.key) && !copies) leaveOutside();
	return false;
}

const isFormula = (text) => /^=\s*\S/.test(text);

// offeredFormula is the button for a calculated column with what was typed.
const offeredFormula = (text) => `Add column with ${text.length > 32 ? `${text.slice(0, 31)}…` : text}`;

export function sayNoCells() {
	if (isBlankSheetSource(state.source)) {
		showToast("The sheet's cells end here. Select a cell to type in it.");
		return;
	}
	const formula = isFormula(typed) ? typed : "";
	// What was typed goes along to the blank sheet, pointing at this worksheet.
	const moved = formula ? blankSheetFormula(formula) : "";
	// MAX(E:E) and the like have no form as a calculated column.
	const everyRow = moved && !readsByLetter(wholeColumnsAsNames(formula, state.page?.columns || []).expression);
	const advice = moved && isColumnTotal(formula) ? `A total of a whole column belongs on a blank sheet: choose Blank sheet to put it there.${everyRow ? " Enter adds it as a calculated column, the same figure on every row." : ""}`
		: `${formula ? "Press Enter to add it as a calculated column, worked out for every row, or use" : "Add a calculated column to work something out for every row, or"} a blank sheet to type freely.`;
	showToast(`No cells here: this is a table from Snowflake. ${advice}`, [
		{ label: formula ? offeredFormula(formula) : "Add calculated column", run: () => (formula ? actions.addCalculatedColumn(formula) : actions.addCalculatedColumn()) },
		{ label: "Blank sheet", run: () => (moved ? actions.addBlankSheet(moved) : actions.addBlankSheet()) },
	]);
}
