// The Count of Rows a pivot starts with, and whose it is. A pivot that updates
// by itself builds it before a value is chosen; nobody asked for that one, so
// the first value takes its place. One the person chose, or pressed Update to
// see, is one of the pivot's values and stays. Kept by worksheet, for as long
// as the page is open. Pure.
import { isStartingCount } from "./pivot-draft.js";

const placed = new Set();
const chosen = new Set();

const alone = (measures) => measures?.length === 1 && isStartingCount(measures[0]);

// noteCountChosen says that the person chose the count on a sheet themselves.
export function noteCountChosen(sheet) {
	chosen.add(sheet);
	placed.delete(sheet);
}

// noteBuilt says that a sheet's pivot is built with `measures` in place of
// `before` (the values on screen, none for a new pivot): by itself, or because
// Update was pressed.
export function noteBuilt(sheet, measures, before, byItself) {
	if (!alone(measures)) {
		placed.delete(sheet);
		if (!measures?.some(isStartingCount)) chosen.delete(sheet);
		return;
	}
	if (!byItself) noteCountChosen(sheet);
	// Already on screen, it is whoever's it was.
	else if (!chosen.has(sheet) && !(before || []).some(isStartingCount)) placed.add(sheet);
}

// keptValues are the values on screen that adding one leaves: all of them, or
// none when they are a count that nobody asked for.
export const keptValues = (sheet, measures) => (placed.has(sheet) && alone(measures) ? [] : measures || []);

// gaveWay says whether adding a value took away a count that was on screen.
export const gaveWay = (before, after, shown) => alone(before) && alone(shown) && !after.some(isStartingCount);
