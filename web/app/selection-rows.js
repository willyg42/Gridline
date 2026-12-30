// A selection keeps its own rows however far the grid scrolls, and the
// browser holds only the rows near the view, so some or all of the selected
// rows may not be loaded. What acts on the selection comes here first: it goes
// back to those rows, or says that there are too many of them, rather than
// act on the loaded part alone.
import { actions } from "./actions.js";
import { number } from "./format.js";
import { columnIndexToLetters } from "./globals.js";
import { activeCellAway, currentSelectionReference, missingRows, renderSelection, severalAreas } from "./grid-selection.js";
import { rowsFitWindow } from "./paging.js";
import { activeRowNumber, placeSelection, rowSpan, selectionEnds } from "./selection.js";
import { rollingPageLimit, state } from "./state.js";
import { showToast } from "./toast.js";

// goThere reads the rows of a reference and puts the selection back as it was,
// on the rows now loaded. It says whether it got there.
async function goThere(reference) {
	const before = state.selection;
	const ends = selectionEnds(before, state.pageRowNumbers);
	if (await actions.goToReference(reference, { recordHistory: false }) === false) return false;
	state.selection = placeSelection(before, ends, state.pageRowNumbers);
	renderSelection(false);
	return true;
}

// bringBack goes to the active cell, or to the selection's far end, with the
// selection kept.
export function bringBack(end = "active") {
	const { selection, pageRowNumbers } = state;
	const far = end === "focus" || selection.mode !== "cells";
	const row = far ? selectionEnds(selection, pageRowNumbers).focus : activeRowNumber(selection, pageRowNumbers);
	return goThere(`${columnIndexToLetters(far ? selection.focusColumn : selection.anchorColumn)}${row}`);
}

// farEndAway says the end that Shift and an arrow move is not loaded.
export function farEndAway() {
	return Boolean(state.selection.span) && !state.pageRowNumbers.includes(selectionEnds(state.selection).focus);
}

// selectedRowsMissing says some of the selected rows are not loaded.
const selectedRowsMissing = () => Boolean(state.page?.rows.length && (severalAreas() ? missingRows() : rowSpan(state.selection)));

// loadSelectionFirst returns true when `command` cannot run yet because the
// cells it acts on are not loaded: it reads them and runs it then, or says
// why it cannot. `active` is for a command on the active cell alone.
export function loadSelectionFirst(command, run, { active = false } = {}) {
	if (active ? !activeCellAway() : !selectedRowsMissing()) return false;
	const several = !active && severalAreas();
	// Several areas are read from the first of their rows to the last.
	const span = several ? missingRows() : rowSpan(state.selection);
	if (!active && !rowsFitWindow(span.from, span.to, state.pageSize, rollingPageLimit)) {
		if (several) showToast(`${command} changed nothing: the selected areas run from row ${number.format(span.from)} to row ${number.format(span.to)}, more than the ${number.format((rollingPageLimit - 1) * state.pageSize)} rows it can work on at once. Select areas nearer together.`);
		else showToast(`${command} changed nothing: ${number.format(span.to - span.from + 1)} rows are selected, more than the ${number.format((rollingPageLimit - 1) * state.pageSize)} it can work on at once. Select fewer rows.`);
		return true;
	}
	(active ? bringBack() : goThere(several ? `A${span.from}:A${span.to}` : currentSelectionReference()))
		.then((arrived) => {
			if (!arrived) return;
			if (active ? activeCellAway() : selectedRowsMissing()) showToast(`${command} changed nothing: the selected rows could not all be read`);
			else run();
		})
		.catch((error) => showToast(error.message));
	return true;
}
