// Point mode, as in a spreadsheet: while a formula is typed, at a place
// where a reference can go (after =, an operator, an opening bracket or a
// comma), the arrow keys pick a cell and write its reference into the
// formula; Shift with an arrow stretches it to a range. Typing anything
// else ends it, and the arrows move the caret again. Pure, for testing:
// toolbar-events.js reads the keys and the grid.

import { indexToLetters as columnIndexToLetters } from "./formula-columns.js";

const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

// pointsHere says whether a reference can be written at `caret`: in a
// formula, with nothing selected, after one of = ( , + - * / ^ & < > : and
// before the end of the text, a closing bracket or a comma.
export function pointsHere(text, caret, selectionEnd = caret) {
	if (!String(text).startsWith("=") || caret !== selectionEnd) return false;
	const before = text.slice(0, caret).trimEnd();
	const after = text.slice(caret).trimStart();
	return /[=(,+\-*/^&<>:]$/.test(before) && (after === "" || /^[),]/.test(after));
}

// referenceText is a cell's or a block's reference: B4, or B2:C5 from its
// top-left to its bottom-right, with the rows' numbers as the sheet shows them.
export function referenceText(anchor, focus, rowNumber) {
	const top = Math.min(anchor.row, focus.row);
	const bottom = Math.max(anchor.row, focus.row);
	const left = Math.min(anchor.column, focus.column);
	const right = Math.max(anchor.column, focus.column);
	const first = `${columnIndexToLetters(left)}${rowNumber(top)}`;
	return top === bottom && left === right ? first : `${first}:${columnIndexToLetters(right)}${rowNumber(bottom)}`;
}

// pointStep is what an arrow key does to the formula: the text with the
// pointed reference written in, the caret after it, and the pointing to
// carry on from; or null when the key is not pointing (not an arrow, a
// modifier other than Shift, or no place for a reference).
// `pointing` is the last step's, or null; `origin` the cell being edited;
// `bounds` the sheet's { rows, columns }.
export function pointStep({ text, caret, selectionEnd = caret, key, shiftKey = false, pointing = null, origin, bounds, rowNumber }) {
	const move = moves[key];
	if (!move || !bounds?.rows || !bounds?.columns) return null;
	// Still on the reference written last: move it on, else start a new one.
	const going = pointing && caret === selectionEnd && caret === pointing.end && text.slice(pointing.start, pointing.end) === pointing.reference ? pointing : null;
	if (!going && !pointsHere(text, caret, selectionEnd)) return null;
	const from = going ? going.focus : origin;
	const focus = {
		row: Math.min(bounds.rows - 1, Math.max(0, from.row + move[0])),
		column: Math.min(bounds.columns - 1, Math.max(0, from.column + move[1])),
	};
	// Shift stretches from where the pointing began; a new one starts at the editing cell.
	const anchor = shiftKey ? (going ? going.anchor : origin) : focus;
	const reference = referenceText(anchor, focus, rowNumber);
	const start = going ? going.start : caret;
	const end = going ? going.end : caret;
	return {
		text: `${text.slice(0, start)}${reference}${text.slice(end)}`,
		caret: start + reference.length,
		pointing: { start, end: start + reference.length, reference, anchor, focus },
	};
}
