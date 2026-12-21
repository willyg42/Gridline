// The find bar (Ctrl+F): jump between the cells that contain some text, in the
// rows loaded on screen. The search box above the grid is the way to search the
// whole table, so this says plainly which rows it covers.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { getCellValue } from "./cell-values.js";
import { selectCell } from "./grid-selection.js";
import { findMatches, findStatus, stepMatch } from "./find-model.js";

function cellText(row, column) {
	try {
		const value = getCellValue(row, column);
		return value === null || value === undefined ? null : String(value);
	} catch {
		return null;
	}
}

function currentMatches() {
	const page = state.page;
	if (!page?.rows?.length) return { matches: [], capped: false };
	return findMatches({ rowCount: page.rows.length, columnCount: page.columns.length, textAt: cellText, query: elements.findInput.value });
}

function showStatus(count, index, capped) {
	elements.findStatus.textContent = findStatus({ query: elements.findInput.value, count, index, capped });
	elements.findBar.classList.toggle("no-match", Boolean(elements.findInput.value.trim()) && !count);
	for (const button of [elements.findPrevious, elements.findNext]) setUnavailable(button, count ? "" : "Nothing on this page matches");
}

// step moves the selection to the next or previous match. With `includeCurrent`
// a match under the selection counts, so typing does not jump past it.
export function stepFind(direction, includeCurrent = false) {
	const { matches, capped } = currentMatches();
	const focus = { row: state.selection.focusRow, column: state.selection.focusColumn - (includeCurrent ? 1 : 0) };
	const index = stepMatch(matches, focus, direction);
	showStatus(matches.length, index, capped);
	if (index >= 0) selectCell(matches[index].row, matches[index].column, { focus: false });
}

export function showFindBar() {
	if (!state.page?.rows?.length) return false;
	elements.findBar.hidden = false;
	elements.findInput.focus();
	elements.findInput.select();
	if (elements.findInput.value) stepFind(1, true);
	else showStatus(0, -1, false);
	return true;
}

export function closeFindBar() {
	if (elements.findBar.hidden) return;
	elements.findBar.hidden = true;
	elements.grid.focus({ preventScroll: true });
}

export function registerFindBarEvents() {
	if (!elements.findBar) return;
	elements.findInput.addEventListener("input", () => stepFind(1, true));
	elements.findInput.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			stepFind(event.shiftKey ? -1 : 1);
		} else if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			closeFindBar();
		}
	});
	elements.findNext.addEventListener("click", () => stepFind(1));
	elements.findPrevious.addEventListener("click", () => stepFind(-1));
	elements.findClose.addEventListener("click", closeFindBar);
}
