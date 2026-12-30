// The find bar (Ctrl+F): jump between the cells that contain some text. Matches
// in the rows loaded on screen are found here; once those run out, Enter asks
// Snowflake for the next matching row of the whole result and goes there. The
// search box above the grid is the way to narrow the table to matching rows.
// On a pivot it goes through the pivot's own cells, all of which are here.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { getCellValue } from "./cell-values.js";
import { selectCell } from "./grid-selection.js";
import { findMatches, findStatus, matchAfter, stepMatch, wholeTableStatus } from "./find-model.js";
import { findNextRow, globalRowNumber } from "./page-loading.js";
import { goToReference } from "./navigation.js";
import { columnIndexToLetters } from "./globals.js";
import { showToast } from "./toast.js";
import { pivotFinder } from "./pivot-selection.js";

const findScanLimit = 100000;
let findController = null;
// Where an unfinished search of the whole table goes on from, for the same text.
let resume = null;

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

// rowsBeyond says whether the result goes on past the loaded rows that way.
function rowsBeyond(direction) {
	return direction >= 0 ? Boolean(state.pageSegments?.at(-1)?.page?.nextCursor) : (state.pageRowNumbers?.[0] || 1) > 1;
}

// loadedRange is the rows that were searched, "rows 1–250", on a table that
// goes on past them.
function loadedRange() {
	const rows = state.pageRowNumbers || [];
	const written = (row) => Number(row).toLocaleString("en-US");
	return rows.length ? `rows ${written(rows[0])}–${written(rows.at(-1))}` : "the loaded rows";
}

// offerWholeTable shows the button that searches past the loaded rows.
function offerWholeTable(offered) {
	if (elements.findWhole) elements.findWhole.hidden = !offered;
}

function showStatus(count, index, capped) {
	const more = rowsBeyond(1) || rowsBeyond(-1);
	const typed = Boolean(elements.findInput.value.trim());
	offerWholeTable(more && typed);
	elements.findStatus.textContent = !count && more && typed
		? `None in ${loadedRange()}. Enter searches the whole table`
		: `${findStatus({ query: elements.findInput.value, count, index, capped })}${more && typed && count ? ` in ${loadedRange()}` : ""}`;
	elements.findBar.classList.toggle("no-match", Boolean(elements.findInput.value.trim()) && !count && !more);
	for (const button of [elements.findPrevious, elements.findNext]) setUnavailable(button, count || more ? "" : "Nothing on this page matches");
}

// The columns on screen that Snowflake can search: a calculated column only
// where the source works out formulas.
function searchableColumns() {
	return state.page.columns.filter((column) => !column.calculated || state.page.supportsWarehouseFormulas).map((column) => column.key);
}

// selectMatchInRow picks the first (down) or last (up) match in a loaded row,
// or the row's first cell in the current column when the browser's own match
// differs from Snowflake's (a value shown in another form).
function selectMatchInRow(globalRow, direction) {
	const local = state.pageRowNumbers?.indexOf(globalRow) ?? -1;
	if (local < 0) return;
	const inRow = currentMatches().matches.filter((match) => match.row === local);
	const match = direction >= 0 ? inRow[0] : inRow.at(-1);
	selectCell(local, match ? match.column : state.selection.focusColumn, { focus: false });
}

// searchWholeTable asks Snowflake for the next matching row past `from` and
// goes there. With nothing to the end it starts again from the other end once.
function searchWholeTable(direction, from, wrapped = "") {
	const text = elements.findInput.value.trim();
	findController?.abort();
	const controller = new AbortController();
	findController = controller;
	elements.findStatus.textContent = "Searching the whole table in Snowflake…";
	findNextRow({ text, columns: searchableColumns(), row: from, direction: direction >= 0 ? "down" : "up" }, controller.signal)
		.then(async (result) => {
			if (result === undefined || controller.signal.aborted || findController !== controller) return;
			if (!result) {
				// This view cannot be searched beyond the loaded rows: wrap within them.
				const { matches, capped } = currentMatches();
				const index = stepMatch(matches, { row: state.selection.focusRow, column: state.selection.focusColumn }, direction);
				showStatus(matches.length, index, capped);
				if (index >= 0) selectCell(matches[index].row, matches[index].column, { focus: false });
				return;
			}
			resume = null;
			if (result.found) {
				const arrived = await goToReference(`${columnIndexToLetters(state.selection.focusColumn)}${result.row}`, { recordHistory: false });
				if (arrived === false || findController !== controller) return;
				selectMatchInRow(result.row, direction);
				elements.findStatus.textContent = wholeTableStatus({ ...result, wrapped });
				return;
			}
			if (!result.exact) {
				resume = { text, direction, row: result.row };
				elements.findStatus.textContent = wholeTableStatus({ ...result, scanned: findScanLimit });
				return;
			}
			if (!wrapped) {
				searchWholeTable(direction, direction >= 0 ? 0 : result.rows + 1, direction >= 0 ? "top" : "end");
				return;
			}
			elements.findStatus.textContent = wholeTableStatus(result);
		})
		.catch((error) => {
			if (error.name === "AbortError") return;
			elements.findStatus.textContent = "";
			showToast(error.message);
		})
		.finally(() => { if (findController === controller) findController = null; });
}

// findInPivot moves the pivot's active cell to the next or previous match.
function findInPivot(pivot, direction, includeCurrent) {
	const query = elements.findInput.value;
	const { matches, capped } = findMatches({ ...pivot, query });
	const from = { row: pivot.focus.row, column: pivot.focus.column - (includeCurrent ? 1 : 0) };
	const index = stepMatch(matches, from, direction);
	const typed = Boolean(query.trim());
	offerWholeTable(false);
	elements.findStatus.textContent = !typed ? "Finds text in this pivot" : matches.length ? findStatus({ query, count: matches.length, index, capped }) : "No matches in this pivot";
	elements.findBar.classList.toggle("no-match", typed && !matches.length);
	for (const button of [elements.findPrevious, elements.findNext]) setUnavailable(button, matches.length ? "" : "Nothing in this pivot matches");
	if (index >= 0) pivot.go(matches[index]);
}

// step moves the selection to the next or previous match. With `includeCurrent`
// a match under the selection counts, so typing does not jump past it, and
// nothing beyond the loaded rows is asked for.
export function stepFind(direction, includeCurrent = false) {
	const pivot = pivotFinder();
	if (pivot) {
		findController?.abort();
		findInPivot(pivot, direction, includeCurrent);
		return;
	}
	const { matches, capped } = currentMatches();
	const focus = { row: state.selection.focusRow, column: state.selection.focusColumn - (includeCurrent ? 1 : 0) };
	const text = elements.findInput.value.trim();
	if (includeCurrent) resume = null;
	if (!includeCurrent && text && state.page?.rows?.length && rowsBeyond(direction)) {
		if (resume && resume.text === text && resume.direction === direction) {
			searchWholeTable(direction, resume.row);
			return;
		}
		const within = matchAfter(matches, focus, direction);
		if (within < 0) {
			const edge = direction >= 0 ? globalRowNumber(state.page.rows.length - 1) : globalRowNumber(0);
			searchWholeTable(direction, edge);
			return;
		}
	}
	const index = stepMatch(matches, focus, direction);
	showStatus(matches.length, index, capped);
	if (index >= 0) selectCell(matches[index].row, matches[index].column, { focus: false });
}

// searchBeyond searches the whole table on from the last loaded row.
export function searchBeyond() {
	const text = elements.findInput.value.trim();
	if (!text || !state.page?.rows?.length) return;
	searchWholeTable(1, resume && resume.text === text && resume.direction === 1 ? resume.row : globalRowNumber(state.page.rows.length - 1));
}

export function showFindBar() {
	const pivot = pivotFinder();
	if (!pivot && !state.page?.rows?.length) return false;
	elements.findBar.hidden = false;
	elements.findInput.focus();
	elements.findInput.select();
	if (elements.findInput.value || pivot) stepFind(1, true);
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
	elements.findWhole?.addEventListener("click", searchBeyond);
	elements.findClose.addEventListener("click", closeFindBar);
}
