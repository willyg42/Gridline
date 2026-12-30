// Point mode, as in a spreadsheet: while a formula is typed, at a place
// where a reference can go (after =, an operator, an opening bracket or a
// comma), the arrow keys or a click pick a cell and write its reference into
// the formula; Shift stretches it to a range. Typing anything else ends it,
// and the arrows move the caret again. Pure, for testing: pointing.js reads
// the keys, the mouse and the grid.
//
// A place is { row, column }: the row's number as the sheet shows it, counted
// from 1 over the whole result, and the column's index.

import { indexToLetters as columnIndexToLetters } from "./formula-columns.js";

const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

// inQuotes says whether the text ends inside quoted text, a quoted sheet name
// or a column's brackets, where an operator is only a character.
function inQuotes(before) {
	let open = "";
	for (const character of before) {
		if (open) open = character === open ? "" : open;
		else if (character === '"' || character === "'") open = character;
		else if (character === "[") open = "]";
	}
	return Boolean(open);
}

const takesReference = (before) => /[=(,+\-*/^&<>:]$/.test(before.trimEnd()) && !inQuotes(before);

// pointsHere says whether a reference can be written at `caret`: in a
// formula, with nothing selected, after one of = ( , + - * / ^ & < > : and
// before the end of the text, a closing bracket or a comma.
export function pointsHere(text, caret, selectionEnd = caret) {
	if (!String(text).startsWith("=") || caret !== selectionEnd) return false;
	const after = text.slice(caret).trimStart();
	return takesReference(text.slice(0, caret)) && (after === "" || /^[),]/.test(after));
}

const wholeReference = /^(?:(?:'(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?\$?[A-Za-z]{1,3}(?:\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|:\$?[A-Za-z]{1,3})$/;

// clickSpot is the stretch of the formula a click writes over: the reference
// pointed at last, the caret's place, or a reference selected in the text. The
// caret may stand before an operator too (=|+E1), where the arrows would
// rather move it. Null where no reference can go.
export function clickSpot({ text, caret, selectionEnd = caret, pointing = null }) {
	if (stillPointing({ text, caret, selectionEnd, pointing })) return { start: pointing.start, end: pointing.end, going: true };
	if (!String(text).startsWith("=") || caret < 1) return null;
	const after = text.slice(selectionEnd).trimStart();
	if (!takesReference(text.slice(0, caret)) || !(after === "" || /^[),+\-*/^&<>=]/.test(after))) return null;
	if (caret !== selectionEnd && !wholeReference.test(text.slice(caret, selectionEnd).trim())) return null;
	return { start: caret, end: selectionEnd, going: false };
}

// stillPointing says the caret is right after the reference written last,
// which the next arrow or click then moves instead of adding another.
export function stillPointing({ text, caret, selectionEnd = caret, pointing }) {
	return Boolean(pointing && caret === selectionEnd && caret === pointing.end && text.slice(pointing.start, pointing.end) === pointing.reference);
}

// referenceText is what is written for a cell or a block (B4, or B2:C5 from
// its top-left to its bottom-right), or for whole columns (E:E, E:G).
export function referenceText(anchor, focus, kind = "cell") {
	const left = columnIndexToLetters(Math.min(anchor.column, focus.column));
	const right = columnIndexToLetters(Math.max(anchor.column, focus.column));
	if (kind === "column") return `${left}:${right}`;
	const top = Math.min(anchor.row, focus.row);
	const bottom = Math.max(anchor.row, focus.row);
	return top === bottom && left === right ? `${left}${top}` : `${left}${top}:${right}${bottom}`;
}

// written puts a reference into the text from `start` to `end`, and gives the
// pointing to carry on from.
function written(text, start, end, reference, details) {
	return {
		text: `${text.slice(0, start)}${reference}${text.slice(end)}`,
		caret: start + reference.length,
		pointing: { ...details, start, end: start + reference.length, reference },
	};
}

// pointStep is what an arrow key does to the formula: the text with the
// pointed reference written in, the caret after it, and the pointing to
// carry on from; or null when the key is not pointing (not an arrow, a
// modifier other than Shift, or no place for a reference).
// `pointing` is the last step's, or null; `origin` the active cell;
// `bounds` the sheet's loaded rows { first, last } and its { columns };
// `prefix` the sheet's name to lead the reference ("Quotas!"), or "".
export function pointStep({ text, caret, selectionEnd = caret, key, shiftKey = false, pointing = null, origin, bounds, prefix = "" }) {
	const move = moves[key];
	if (!move || !bounds?.last || !bounds?.columns) return null;
	const going = stillPointing({ text, caret, selectionEnd, pointing });
	if (!going && !pointsHere(text, caret, selectionEnd)) return null;
	const on = going && pointing.prefix === prefix ? pointing : null;
	const kind = on?.kind || "cell";
	const from = on ? on.focus : origin;
	const focus = {
		row: Math.min(bounds.last, Math.max(bounds.first, from.row + move[0])),
		column: Math.min(bounds.columns - 1, Math.max(0, from.column + move[1])),
	};
	// Shift stretches from where the pointing began; a new one starts at the active cell.
	const anchor = shiftKey ? (on ? on.anchor : origin) : focus;
	const start = going ? pointing.start : caret;
	return written(text, start, going ? pointing.end : caret, prefix + referenceText(anchor, focus, kind), { kind, prefix, anchor, focus });
}

// pointAt is what a press of the mouse does to the formula, as pointStep is
// for a key. `place` is what was pressed, a cell or (`kind` "column") a
// heading. `extend` (Shift, or a drag) stretches the reference to it, and
// `add` (Ctrl) writes another one after a comma. Null where no reference can go.
export function pointAt({ text, caret, selectionEnd = caret, pointing = null, place, kind = "cell", extend = false, add = false, origin, prefix = "" }) {
	const spot = clickSpot({ text, caret, selectionEnd, pointing });
	if (!spot) return null;
	const on = spot.going && pointing.prefix === prefix && pointing.kind === kind ? pointing : null;
	const anchor = extend ? (on ? on.anchor : spot.going ? place : origin) : place;
	const reference = prefix + referenceText(anchor, place, kind);
	const details = { kind, prefix, anchor, focus: place };
	if (add && !extend && spot.going) return written(`${text.slice(0, spot.end)},${text.slice(spot.end)}`, spot.end + 1, spot.end + 1, reference, details);
	return written(text, spot.start, spot.end, reference, details);
}

// nameAt writes a column's name where a click can point, as a calculated
// column's formula refers to it: [Net sales].
export function nameAt({ text, caret, selectionEnd = caret, pointing = null, name, add = false }) {
	const spot = clickSpot({ text, caret, selectionEnd, pointing });
	if (!spot) return null;
	if (add && spot.going) return written(`${text.slice(0, spot.end)},${text.slice(spot.end)}`, spot.end + 1, spot.end + 1, name, { kind: "name" });
	return written(text, spot.start, spot.end, name, { kind: "name" });
}

// cyclePointed is F4 on the reference just pointed at: the whole of it, both
// ends of a range, goes from A1 to $A$1, A$1, $A1 and back. The caret stays
// after it, so an operator typed next goes on from there.
export function cyclePointed({ text, pointing }) {
	const { start, end, prefix = "", kind, reference: before, ...details } = pointing;
	if (kind === "name") return null;
	const ends = before.slice(prefix.length).split(":").map((part) => part.match(/^(\$?)([A-Za-z]+)(\$?)(\d*)$/));
	const [, column, , row, digits] = ends[0];
	// Whole columns have no row to fix, so they only gain and lose the $.
	const next = digits ? { "|": ["$", "$"], "$|$": ["", "$"], "|$": ["$", ""], "$|": ["", ""] }[`${column}|${row}`] : [column ? "" : "$", ""];
	const reference = prefix + ends.map((part) => `${next[0]}${part[2]}${part[4] ? next[1] : ""}${part[4]}`).join(":");
	return written(text, start, end, reference, { ...details, kind, prefix });
}
