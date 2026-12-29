// Moving around the result: the Go to dialog and cell references, back and
// forward through earlier locations, and jumping a page up or down.
import { currentResultSize, noteLoadedEnd } from "./row-count.js";
import { columnIndexToLetters, columnNamed, parseGoToReference } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { state, virtualRowHeight, virtualHeaderHeight, rollingPageLimit } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { isSortedJump, jumpMessage } from "./jump-message.js";
import { showToast } from "./toast.js";
import { announce } from "./announce.js";
import { recordJump } from "./run-history.js";
import { activeConnectedTable } from "./workbook-access.js";
import { applyColumnLayoutToPage, normalizeColumnLayout } from "./columns-panel.js";
import { warehouseCalculatedColumnMetadata } from "./calculated-columns.js";
import { pivotReference } from "./pivot-selection.js";
import { clampColumn, currentSelectionReference, nameBoxReference, renderSelection } from "./grid-selection.js";
import { rowsFitWindow } from "./paging.js";
import { activeRowNumber, placeSelection } from "./selection.js";
import { renderVirtualRows } from "./grid-render.js";
import {
	countTableRows, createRequestContext, getPageAtRow, invalidateAsyncRequests, loadRollingPage, rememberCursor, scrollToLoadedPage, setLoading, updateVisiblePageFromViewport,
} from "./page-loading.js";

export function updateLocationHistoryControls() {
	setUnavailable(elements.locationBack, state.locationBack.length === 0 ? "No earlier location to go back to" : "");
	setUnavailable(elements.locationForward, state.locationForward.length === 0 ? "No later location to go forward to" : "");
}

export function showGoToDialog() {
	const onPivot = pivotReference();
	if (onPivot === null && !state.page?.rows.length) {
		showToast("Open a worksheet before using Go To");
		return;
	}
	if (elements.goToDialog.open) {
		elements.goToInput.focus();
		elements.goToInput.select();
		return;
	}
	elements.goToHint.textContent = onPivot === null ? "Deep rows may take longer on large keyless sources." : "Rows are counted from the pivot's headings, as its row numbers are.";
	elements.goToHint.classList.remove("error");
	elements.goToInput.ariaInvalid = "false";
	elements.goToInput.value = onPivot ?? nameBoxReference();
	// The column names to pick from as you type, as a name box offers them.
	const list = elements.goToColumns;
	if (list?.ownerDocument) {
		list.replaceChildren(...(state.pivotResult ? [] : state.page.columns).map((column) => {
			const option = list.ownerDocument.createElement("option");
			option.value = column.label || column.key;
			return option;
		}));
	}
	elements.goToDialog.showModal();
	elements.goToInput.focus();
	elements.goToInput.select();
}

// The jump that is loading right now, so Cancel in the Go to dialog can stop it.
let jumpController = null;

// cancelJump stops a jump that is still loading; it does nothing otherwise.
export function cancelJump() {
	if (!jumpController) return;
	jumpController.cancelledByUser = true;
	jumpController.abort();
}

// parseOrNamedColumn reads a Go to destination: a row, cell or range, or
// else a column's heading, which goes to that column in the current row.
function parseOrNamedColumn(rawReference) {
	try {
		return parseGoToReference(rawReference);
	} catch (error) {
		const column = columnNamed(rawReference, (state.page?.columns || []).map((each) => each.label || each.key));
		if (column < 0) throw new Error(`${error.message}, or a column's name (or its start) such as ${state.page?.columns?.[0]?.label || "Region"}`);
		const row = activeRowNumber(state.selection, state.pageRowNumbers) || 1;
		return parseGoToReference(`${columnIndexToLetters(column)}${row}`);
	}
}

// loadRowsAround reads the page after (or before) the destination when it
// lands within a screen of the loaded rows' edge, so the destination can sit
// where Go to puts it and the first wheel turn scrolls at once, rather than
// stopping at the edge while the next page is read. It says whether it read one.
async function loadRowsAround(startIndex, endIndex) {
	const margin = Math.ceil((elements.grid.clientHeight || 0) / virtualRowHeight);
	let loaded = false;
	const room = () => state.pageSegments.length < rollingPageLimit;
	if (room() && state.pageRowNumbers.length - 1 - endIndex < margin && state.pageSegments.at(-1)?.page.nextCursor) {
		loaded = (await loadRollingPage("next")) || loaded;
	}
	if (room() && startIndex < margin && state.pageSegments[0]?.pageIndex > 1) {
		loaded = (await loadRollingPage("previous")) || loaded;
	}
	return loaded;
}

// goToReference selects a row, cell or range and brings its start into view.
// A range longer than the grid can hold is selected whole but only its first
// rows are read; the rest is its row numbers alone (see placeSelection), and
// the summary under the grid totals it in Snowflake.
export async function goToReference(rawReference, options = {}) {
	if (!state.page || !state.source) return false;
	const destination = parseOrNamedColumn(rawReference);
	const fallbackColumn = clampColumn(state.selection.focusColumn);
	const startColumn = destination.startColumn ?? fallbackColumn;
	const endColumn = destination.endColumn ?? fallbackColumn;
	if (endColumn >= state.page.columns.length) throw new Error(`This worksheet has ${number.format(state.page.columns.length)} visible columns`);
	if (state.exactCount !== null && destination.endRow > state.exactCount) throw new Error(`This table has ${number.format(state.exactCount)} rows`);
	const holds = rowsFitWindow(destination.startRow, destination.endRow, state.pageSize, rollingPageLimit);

	const origin = currentSelectionReference();
	let startIndex = state.pageRowNumbers.indexOf(destination.startRow);
	let endIndex = state.pageRowNumbers.indexOf(destination.endRow);
	if (startIndex < 0 || (holds && endIndex < 0)) {
		invalidateAsyncRequests();
		const controller = new AbortController();
		state.requestController = controller;
		jumpController = controller;
		const context = createRequestContext();
		const message = jumpMessage({ row: destination.startRow, sorted: isSortedJump(context.query), exactCount: state.exactCount });
		setLoading(true, message, cancelJump);
		// The Go to dialog is open and covers the grid, so it carries the message too.
		if (elements.goToDialog.open && !elements.goToHint.classList.contains("error")) elements.goToHint.textContent = message;
		try {
			let page;
			try {
				page = await getPageAtRow(destination.startRow, controller.signal, context);
			} catch (error) {
				if (error.name === "AbortError" || controller.signal.aborted) {
					// Stopped with Cancel, not by a newer jump or a change of view.
					if (controller.cancelledByUser) recordJump(destination.startRow, { cancelled: true });
					return false;
				}
				if (context.epoch === state.requestEpoch) recordJump(destination.startRow, { failed: error.message });
				throw error;
			}
			if (controller.signal.aborted || context.epoch !== state.requestEpoch) return false;
			recordJump(destination.startRow, { elapsedMs: page.elapsedMs, queryId: page.queryId });
			if (!page.rows.length) throw new Error(`Row ${number.format(destination.startRow)} is not available in this result`);
			state.page = page;
			const sourceColumns = (page.availableColumns?.length ? page.availableColumns : page.columns).filter((column) => !column.calculated);
			state.availableColumns = [...sourceColumns, ...state.calculatedColumns.map(warehouseCalculatedColumnMetadata)];
			normalizeColumnLayout();
			applyColumnLayoutToPage();
			const startRow = page.startRow || (Math.floor((destination.startRow - 1) / state.pageSize) * state.pageSize) + 1;
			const pageIndex = Math.floor((startRow - 1) / state.pageSize) + 1;
			const cursor = page.currentCursor || "";
			state.pageIndex = pageIndex;
			state.cursor = cursor;
			state.cursorHistory = new Map([[pageIndex, cursor]]);
			if (pageIndex > 1 && page.previousCursor !== undefined) rememberCursor(pageIndex - 1, page.previousCursor);
			state.pageSegments = [{ cursor, pageIndex, page: state.page }];
			state.pageRowNumbers = state.page.rows.map((_, index) => startRow + index);
			noteLoadedEnd();
			state.selection = { mode: "cells", anchorRow: 0, anchorColumn: startColumn, focusRow: 0, focusColumn: startColumn };
			state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
			const table = activeConnectedTable();
			if (table) {
				table.lastRefreshedAt = new Date().toISOString();
				table.lastQueryId = page.queryId || "";
				table.lastElapsedMS = page.elapsedMs;
				actions.persistWorkbook();
			}
			actions.render();
			// Starting the jump stopped a count that was still running.
			countTableRows();
		} finally {
			if (jumpController === controller) jumpController = null;
			// A newer jump may have taken over; the status is then its own.
			if (state.requestController === controller) {
				state.requestController = null;
				setLoading(false);
			}
		}
		try {
			state.rangeLoading = true;
			while (holds && destination.endRow > state.pageRowNumbers.at(-1) && state.pageSegments.length < rollingPageLimit && state.pageSegments.at(-1).page.nextCursor) {
				if (!await loadRollingPage("next")) break;
			}
		} finally {
			state.rangeLoading = false;
		}
		startIndex = state.pageRowNumbers.indexOf(destination.startRow);
		endIndex = state.pageRowNumbers.indexOf(destination.endRow);
	}
	if (startIndex >= 0 && (endIndex >= 0 || !holds) && await loadRowsAround(startIndex, endIndex >= 0 ? endIndex : startIndex)) {
		startIndex = state.pageRowNumbers.indexOf(destination.startRow);
		endIndex = state.pageRowNumbers.indexOf(destination.endRow);
	}
	// A row past the end of the result lands on the last row we can show, and says so.
	let note = "";
	const atEnd = !state.pageSegments.at(-1)?.page.nextCursor;
	if (startIndex < 0 || (endIndex < 0 && atEnd)) {
		const first = state.pageRowNumbers[0];
		const last = state.pageRowNumbers.at(-1);
		// Only the true end of the result can be clamped; a window limit or a failed load stays an error.
		const outside = atEnd && destination.startRow >= first && destination.endRow > last;
		if (!outside || !state.pageRowNumbers.length) throw new Error("The requested range is outside the available result");
		const nearest = (row) => {
			const index = state.pageRowNumbers.findIndex((candidate) => candidate >= row);
			return index < 0 ? state.pageRowNumbers.length - 1 : index;
		};
		startIndex = nearest(destination.startRow);
		endIndex = Math.max(startIndex, nearest(destination.endRow));
		note = `Row ${number.format(destination.endRow)} is past the end of this result; showing row ${number.format(state.pageRowNumbers[endIndex])}`;
	}
	let lastRow = endIndex >= 0 ? state.pageRowNumbers[endIndex] : destination.endRow;
	const size = currentResultSize();
	if (size?.exact && lastRow > size.rows) {
		lastRow = size.rows;
		note = `Row ${number.format(destination.endRow)} is past the end of this result; the range ends at row ${number.format(lastRow)}`;
	}
	state.selection = placeSelection({ mode: "cells", anchorColumn: startColumn, focusColumn: endColumn }, { anchor: state.pageRowNumbers[startIndex], focus: lastRow }, state.pageRowNumbers);
	elements.grid.scrollTop = options.align === "top"
		? Math.max(1, startIndex * virtualRowHeight)
		: Math.max(0, virtualHeaderHeight + (startIndex * virtualRowHeight) - (elements.grid.clientHeight / 3));
	state.lastGridScrollTop = elements.grid.scrollTop;
	renderVirtualRows(true);
	updateVisiblePageFromViewport();
	// A range shows its start, not its far end.
	if (lastRow === state.pageRowNumbers[startIndex]) renderSelection(true);
	else renderSelection(false, { showColumn: startColumn });
	elements.grid.focus({ preventScroll: true });
	if (options.recordHistory !== false && origin !== currentSelectionReference()) {
		state.locationBack.push(origin);
		if (state.locationBack.length > 50) state.locationBack.shift();
		state.locationForward = [];
	}
	updateLocationHistoryControls();
	if (note) showToast(note);
	announce(`${note ? `${note}. ` : ""}Now at ${currentSelectionReference()}`);
	return true;
}

export async function navigateLocationHistory(direction) {
	const source = direction === "back" ? state.locationBack : state.locationForward;
	const destination = source.pop();
	if (!destination) return;
	const opposite = direction === "back" ? state.locationForward : state.locationBack;
	opposite.push(currentSelectionReference());
	updateLocationHistoryControls();
	try {
		await goToReference(destination, { recordHistory: false });
	} catch (error) {
		opposite.pop();
		source.push(destination);
		updateLocationHistoryControls();
		showToast(error.message);
	}
}

export async function navigateToPreviousPage() {
	if (!state.page || state.pageIndex <= 1 || state.edgeNavigationPending) return;
	const targetPage = state.pageIndex - 1;
	if (scrollToLoadedPage(targetPage)) return;
	await loadRollingPage("previous");
	scrollToLoadedPage(targetPage);
}

export async function navigateToNextPage() {
	if (!state.page || state.edgeNavigationPending) return;
	const targetPage = state.pageIndex + 1;
	if (scrollToLoadedPage(targetPage)) return;
	await loadRollingPage("next");
	scrollToLoadedPage(targetPage);
}
