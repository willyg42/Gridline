// Pointer, keyboard and clipboard input on the data grid: scrolling through
// rolling pages, moving and extending the selection, copy/cut/paste, and
// dragging the fill handle.
import { groupSelectedColumns, ungroupSelectedColumns } from "./columns-panel.js";
import { edgeNavigation, calculateFillTarget, columnIndexToLetters } from "./globals.js";
import { elements } from "./elements.js";
import { rightEndSnap, snappedScrollLeft } from "./column-layout.js";
import { state, virtualHeaderHeight, virtualRowHeight } from "./state.js";
import { cellsText, number } from "./format.js";
import { dismissToast, showToast } from "./toast.js";
import { clearSelectionOverlays, commitFormulaToSelection, focusFormulaBar, redoEdit, startTypingInCell, undoEdit } from "./cell-edits.js";
import {
	activeCell, clampColumn, clampRow, extendCellSelection, refuseSeparateCells, revealFirstColumns, revealFocusColumn, selectedCellCount, renderSelection, selectAllCells, selectCell, selectColumn, selectRow, selectionBounds,
} from "./grid-selection.js";
import { spanSelection } from "./selection.js";
import { applyPreparedPaste, gridRangeClipboardType, rememberCopy, requestPaste, selectionClipboardPayload, selectionTSV, selectionTSVWithHeaders, writeShownTexts } from "./clipboard-actions.js";
import { blockHtml } from "./clipboard-html.js";
import { countTableRows, fillViewport, findDataEdge, globalRowNumber, loadRollingPage, setLoading, updateVisiblePageFromViewport } from "./page-loading.js";
import { currentResultSize, loadMatchingCount, matchingFiltered, whenAgreedToCount } from "./row-count.js";
import { cellShownText, renderVirtualRows } from "./grid-render.js";
import { applyFillPlan, fillSelection, renderFillPreview } from "./fill.js";
import { openFillByExample } from "./fill-by-example.js";
import { openNoteEditor } from "./cell-notes.js";
import { openPasteSpecial } from "./paste-special.js";
import { openListPicker } from "./validation.js";
import { openColumnFilter } from "./filters-panel.js";
import { removeTrace, selectTrace } from "./trace.js";
import { applySelectionFormat } from "./format-toolbar.js";
import { dataEdge, navigationTarget, screenRowCount } from "./grid-navigation.js";
import { getCellValue } from "./cell-values.js";
import { goToReference } from "./navigation.js";
import { autosumSelection } from "./autosum.js";
import { insertToday, toggleShowFormulas } from "./cell-shortcuts.js";
import { editRefusal } from "./protection.js";
import { landsOutside, leaveOutside, noteOutsidePress, outsideCells, refuseOutside, sayNoCells } from "./outside-cells.js";

const arrowMoves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

function summaryViewActive() {
	// While a pivot is being worked out again, the last one is still on screen.
	return Boolean(state.pivotResult) || Boolean(elements.connectedTableFrame?.classList?.contains?.("summary-view"));
}

function clipboardEventUsable(event) {
	return !summaryViewActive() && Boolean(state.page?.rows.length) && Boolean(event.clipboardData);
}

// snapTimer waits for a sideways scroll to settle before it is moved to a
// column's start (see snappedScrollLeft).
let snapTimer = 0;
let lastScrollLeft = 0;

function snapToColumn() {
	snapTimer = 0;
	const grid = elements.grid;
	if (!state.page?.columns?.length || summaryViewActive()) return;
	const maxScroll = grid.scrollWidth - grid.clientWidth;
	// At the right end the last column is in full view: rounding back to a
	// column's start would hide it again (End, or → onto the last column),
	// unless the space past it leaves room, as it often does; then the column
	// cut at the frozen edge comes back whole too.
	let target = grid.scrollLeft >= maxScroll - 1 ? grid.scrollLeft : snappedScrollLeft(state.page.columns, grid.scrollLeft, maxScroll);
	if (target >= maxScroll - 1) {
		// The space past the last column once the grid is at target, from the
		// widths (the last column may not be drawn yet): the row numbers' width,
		// read off a frozen cell, which stays put, then every column's.
		const pinnedIndex = state.page.columns.findIndex((column) => column.pinned);
		const frozenCell = elements.body?.querySelector?.(`td[data-column="${pinnedIndex}"]`);
		if (frozenCell?.getBoundingClientRect && grid.getBoundingClientRect) {
			const lead = frozenCell.getBoundingClientRect().left - grid.getBoundingClientRect().left - state.page.columns.slice(0, pinnedIndex).filter((column) => column.pinned).reduce((total, column) => total + (Number(column.width) || 0), 0);
			const widths = state.page.columns.reduce((total, column) => total + (Number(column.width) || 0), 0);
			target = rightEndSnap(state.page.columns, target, grid.clientWidth - (lead + widths - target));
		}
	}
	if (Math.abs(target - grid.scrollLeft) >= 1) grid.scrollLeft = target;
}

export function onGridScroll() {
	if (summaryViewActive()) return;
	if (elements.grid.scrollLeft !== lastScrollLeft) {
		lastScrollLeft = elements.grid.scrollLeft;
		clearTimeout(snapTimer);
		snapTimer = setTimeout(snapToColumn, 150);
	}
	const currentTop = elements.grid.scrollTop;
	const direction = currentTop > state.lastGridScrollTop ? "down" : currentTop < state.lastGridScrollTop ? "up" : "";
	state.lastGridScrollTop = currentTop;
	if (state.virtualRenderFrame) return;
	state.virtualRenderFrame = requestAnimationFrame(() => {
		state.virtualRenderFrame = 0;
		renderVirtualRows();
		updateVisiblePageFromViewport();
		if (!direction || state.edgeNavigationPending || !state.page) return;
		const firstSegment = state.pageSegments[0];
		const lastSegment = state.pageSegments.at(-1);
		const edge = edgeNavigation({
			scrollTop: elements.grid.scrollTop,
			scrollHeight: elements.grid.scrollHeight,
			viewportHeight: elements.grid.clientHeight,
			direction,
			hasPrevious: Boolean(firstSegment && firstSegment.pageIndex > 1),
			hasNext: Boolean(lastSegment?.page.nextCursor),
		});
		if (edge === "next") loadRollingPage("next");
		if (edge === "previous") loadRollingPage("previous");
	});
}

// wheelPastEdge loads the next (or previous) page when the wheel turns at the
// bottom (or top) of the rows loaded: there the grid cannot scroll, so no
// scroll event comes to ask for it, as after jumping near the end of a table.
export function wheelPastEdge(event) {
	if (event.ctrlKey || !event.deltaY || summaryViewActive() || state.edgeNavigationPending || !state.page) return;
	const grid = elements.grid;
	const down = event.deltaY > 0;
	const atBottom = grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 1;
	const atTop = grid.scrollTop <= 0;
	if (down && atBottom && state.pageSegments.at(-1)?.page.nextCursor) loadRollingPage("next");
	else if (!down && atTop && (state.pageSegments[0]?.pageIndex || 1) > 1) loadRollingPage("previous");
}

// startsTyping reports whether a key press types a character, which replaces
// the active cell as in other spreadsheets. AltGr arrives as Ctrl+Alt on Windows.
function startsTyping(event) {
	if (event.key.length !== 1 || event.metaKey || event.isComposing) return false;
	return event.ctrlKey === event.altKey;
}

// startsComposing reports the first key press of an input method (for
// Japanese, Chinese or Korean text, or an on-screen keyboard), which browsers
// announce as "Process". The cell's contents are replaced as for a typed
// character, but the key press is let through so the browser can put the
// composed text into the formula bar, which now has focus.
function startsComposing(event) {
	return (event.key === "Process" || event.keyCode === 229) && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey;
}

export function onGridKeydown(event) {
	if (summaryViewActive()) return;
	if (refuseOutside(event)) return;
	// A focused button in the grid (an outline −, + or level, a hidden-columns
	// marker, a heading's filter) takes Enter and Space itself.
	if (event.target?.closest?.("button") && ["Enter", " ", "Spacebar"].includes(event.key)) return;
	const shortcutKey = event.key.toLowerCase();
	const modifier = event.ctrlKey || event.metaKey;
	// Alt+Down opens the cell's list of allowed values, or in a column with
	// none the column's filter, as a spreadsheet's filter button does.
	if (event.altKey && !modifier && !event.shiftKey && event.key === "ArrowDown") {
		event.preventDefault();
		if (!openListPicker()) openColumnFilter(state.page?.columns[activeCell().column]);
		return;
	}
	// Ctrl+[ selects the cells the formula reads, Ctrl+] the formulas that read the cell.
	// The character is read, not the key's place: on some layouts that key types + or ü.
	if (modifier && !event.altKey && !event.shiftKey && (event.key === "[" || event.key === "]")) {
		event.preventDefault();
		selectTrace(event.key === "[" ? "precedents" : "dependents");
		return;
	}
	// Escape takes a trace away; whatever else Escape does still happens.
	if (event.key === "Escape") removeTrace();
	// Ctrl+Alt+V opens Paste Special. AltGr, which is Ctrl+Alt on Windows, types
	// another character on that key where a layout uses it, so the key must read V.
	if (modifier && event.altKey && !event.shiftKey && shortcutKey === "v") {
		event.preventDefault();
		openPasteSpecial();
		return;
	}
	// Shift+F2 writes a note on the cell; F2 edits its contents.
	if (event.key === "F2" && event.shiftKey && !modifier && !event.altKey) {
		event.preventDefault();
		openNoteEditor();
		return;
	}
	if (event.key === "F2") {
		event.preventDefault();
		focusFormulaBar();
		return;
	}
	// Alt+Shift+Right groups the selected columns and Alt+Shift+Left ungroups them.
	if (event.altKey && event.shiftKey && !modifier && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
		event.preventDefault();
		if (event.key === "ArrowRight") groupSelectedColumns();
		else ungroupSelectedColumns();
		return;
	}
	// Alt+= adds up the numbers next to the cell, Ctrl+; enters today's date, and Ctrl+` shows
	// formulas instead of values. The key is read by position where a layout changes the character.
	if (event.altKey && !modifier && !event.shiftKey && (event.key === "=" || event.code === "Equal")) {
		event.preventDefault();
		autosumSelection();
		return;
	}
	if (modifier && !event.altKey && !event.shiftKey && (event.key === ";" || event.code === "Semicolon")) {
		event.preventDefault();
		insertToday();
		return;
	}
	if (modifier && !event.altKey && !event.shiftKey && (event.key === "`" || event.code === "Backquote")) {
		event.preventDefault();
		toggleShowFormulas();
		return;
	}
	// Ctrl+Space selects the column and Shift+Space the row, as in other spreadsheets.
	if (event.key === " " && !event.altKey && (modifier !== event.shiftKey)) {
		event.preventDefault();
		const { row, column } = activeCell();
		if (modifier) selectColumn(column, false, row);
		else selectRow(row, false, column);
		return;
	}
	if (startsTyping(event)) {
		event.preventDefault();
		startTypingInCell(event.key);
		return;
	}
	if (startsComposing(event)) {
		startTypingInCell("");
		return;
	}
	if (event.key === "Delete" || event.key === "Backspace") {
		event.preventDefault();
		clearSelectionOverlays();
		return;
	}
	if (modifier && shortcutKey === "z") {
		event.preventDefault();
		if (event.shiftKey) redoEdit();
		else undoEdit();
		return;
	}
	// Only Undo takes Shift (Ctrl+Shift+Z redoes); the rest act on the plain chord.
	const plainChord = modifier && !event.shiftKey && !event.altKey;
	if (plainChord && shortcutKey === "y") {
		event.preventDefault();
		redoEdit();
		return;
	}
	// Ctrl+Shift with 1, 3, 4 or 5 formats the selection, as in other spreadsheets. The digit comes
	// from the key's position, because Shift changes the character it types.
	const digit = event.code?.startsWith("Digit") ? event.code.slice(5) : /^\d$/.test(event.key) ? event.key : "";
	const quickFormat = { 1: { numberFormat: "number", decimals: 2 }, 3: { numberFormat: "date" }, 4: { numberFormat: "currency", decimals: 2 }, 5: { numberFormat: "percent", decimals: 0 } }[digit];
	if (modifier && event.shiftKey && !event.altKey && quickFormat) {
		event.preventDefault();
		applySelectionFormat(quickFormat, "Number format");
		return;
	}
	if (plainChord && shortcutKey === "d") {
		event.preventDefault();
		fillSelection("down");
		return;
	}
	if (plainChord && shortcutKey === "r") {
		event.preventDefault();
		fillSelection("right");
		return;
	}
	if (plainChord && shortcutKey === "e") {
		event.preventDefault();
		openFillByExample();
		return;
	}
	// Ctrl+Enter on the grid puts the active cell's contents into every
	// selected cell, as it does when finishing an edit.
	if (plainChord && event.key === "Enter") {
		event.preventDefault();
		if (selectedCellCount() > 1 && commitFormulaToSelection()) renderSelection(false);
		return;
	}
	if (jumpSelection(event, modifier)) return;
	const movement = { ...arrowMoves, Tab: [0, event.shiftKey ? -1 : 1], Enter: [event.shiftKey ? -1 : 1, 0] }[event.key];
	if (movement) {
		event.preventDefault();
		moveSelection(movement, event.shiftKey && event.key.startsWith("Arrow"), event.key);
	}
	if (plainChord && (shortcutKey === "a" || event.code === "KeyA")) {
		event.preventDefault();
		selectAllCells();
	}
}

// Handles Home, End, Page Up, Page Down and Ctrl with an arrow, Home or End,
// moving or (with Shift) extending the selection. Returns whether the key was one.
function jumpSelection(event, modifier) {
	if (!state.page?.rows.length || event.altKey) return false;
	// Shift moves a range's far end; without it the keys start at the active cell.
	const at = event.shiftKey ? { row: state.selection.focusRow, column: state.selection.focusColumn } : activeCell();
	const size = { rows: state.page.rows.length, columns: state.page.columns.length };
	const screen = screenRowCount(elements.grid.clientHeight, virtualHeaderHeight, virtualRowHeight);
	const target = navigationTarget(event.key, modifier, at, size, screen);
	if (!target) return false;
	event.preventDefault();
	if (modifier && event.key.startsWith("Arrow")) return jumpToDataEdge(event, at, size);
	// Ctrl+Home means the start of the result, which may not be loaded any more.
	if (modifier && event.key === "Home" && state.pageRowNumbers?.[0] > 1) {
		if (event.shiftKey) extendBeyondLoadedRows(1, 0);
		else goToReference("A1").then((arrived) => { if (arrived) revealFirstColumns(); }).catch((error) => showToast(error.message));
		return true;
	}
	// Ctrl+End means the end of the result, which is read if its size is known.
	if (modifier && event.key === "End" && state.pageSegments.at(-1)?.page.nextCursor) {
		const size = currentResultSize();
		if (size?.exact && event.shiftKey) {
			extendBeyondLoadedRows(size.rows, target.column);
			return true;
		}
		if (size?.exact) {
			goToReference(`${columnIndexToLetters(target.column)}${size.rows}`)
				.then((arrived) => { if (arrived) fillViewport(); })
				.catch((error) => showToast(error.message));
			return true;
		}
		// Under a search or filters the matching rows are counted (a quick
		// count, with Stop on the tile), then Ctrl+End goes on to the last of
		// them, unless the cell was moved meanwhile.
		const filtered = matchingFiltered();
		if (filtered && !event.shiftKey) {
			const from = elements.cellReference?.value;
			const counting = "Counting the matching rows to reach the last one…";
			whenAgreedToCount(() => {
				showToast(counting);
				loadMatchingCount()
					.then(() => {
						dismissToast(counting);
						const counted = currentResultSize();
						if (!counted?.exact || elements.cellReference?.value !== from) return;
						return goToReference(`${columnIndexToLetters(target.column)}${counted.rows}`).then((arrived) => { if (arrived) fillViewport(); });
					})
					.catch((error) => showToast(error.message));
			});
			return true;
		}
		// The table's count is offered, as the tile offers it.
		showToast("This is the last loaded row. Ctrl+End reaches the last row of all once the rows are counted.", {
			label: filtered ? "Count matching rows" : "Count rows",
			run: () => (filtered ? whenAgreedToCount(() => loadMatchingCount()) : countTableRows()),
		});
	}
	// Page Down on the last loaded row asks for the next page, as the arrow does.
	if (event.key === "PageDown" && target.row === at.row) {
		moveSelection([1, 0], event.shiftKey);
		return true;
	}
	if (event.key === "PageUp" && target.row === at.row) {
		moveSelection([-1, 0], event.shiftKey);
		return true;
	}
	if (event.shiftKey) extendCellSelection(target.row, target.column);
	else selectCell(target.row, target.column);
	if (event.key === "Home") revealFirstColumns();
	return true;
}

const filledValue = (value) => value !== null && value !== undefined && value !== "";

// jumpToDataEdge is Ctrl (with Shift, extending) and an arrow: it stops at the
// edge of the filled run, as in other spreadsheets. A run that reaches the
// loaded rows' edge goes on to the first or last row of the whole result, when
// there are rows beyond; those rows are not read, so a blank among them is not
// a stop.
function jumpToDataEdge(event, at, size) {
	const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
	const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
	const edge = vertical
		? dataEdge((row) => filledValue(getCellValue(row, at.column)), size.rows, at.row, step)
		: dataEdge((column) => filledValue(getCellValue(at.row, column)), size.columns, at.column, step);
	const target = vertical ? { row: edge.index, column: at.column } : { row: at.row, column: edge.index };
	const beyond = vertical && edge.reachedEnd && (step > 0 ? Boolean(state.pageSegments.at(-1)?.page.nextCursor) : state.pageRowNumbers?.[0] > 1);
	if (beyond && !event.shiftKey) {
		// Go to the loaded edge now, and on when Snowflake says where the run ends.
		selectCell(target.row, target.column);
		jumpBeyondLoadedRows(at, step);
		return true;
	} else if (beyond) {
		// With Shift the selection runs on to where Snowflake says the run ends.
		jumpBeyondLoadedRows(at, step, true);
		return true;
	}
	if (event.shiftKey) extendCellSelection(target.row, target.column);
	else selectCell(target.row, target.column);
	return true;
}

let edgeController = null;

// jumpBeyondLoadedRows asks Snowflake where a run that reaches the loaded rows'
// edge ends, in the whole result, and goes there. A view that cannot say keeps
// the simpler rule: up to the first row, down to the last once it is counted.
function jumpBeyondLoadedRows(at, step, extend = false) {
	const letters = columnIndexToLetters(at.column);
	const go = extend
		? (row) => extendBeyondLoadedRows(row, at.column)
		: (row) => goToReference(`${letters}${row}`).then((arrived) => { if (arrived) fillViewport(); return arrived; });
	const fallback = () => {
		if (step < 0) return go(1);
		const total = currentResultSize();
		if (total?.exact) return go(total.rows);
		showToast("This is the last loaded row. Ctrl+Down reaches the last row of all once the rows are counted.");
		return null;
	};
	const column = state.page.columns[at.column];
	// A calculated column is worked out in the browser unless the source runs formulas.
	const warehouse = !column.calculated || Boolean(state.page.supportsWarehouseFormulas);
	if (!warehouse) {
		fallback()?.catch((error) => showToast(error.message));
		return;
	}
	edgeController?.abort();
	const controller = new AbortController();
	edgeController = controller;
	setLoading(true, step > 0 ? "Finding the end of the data in Snowflake…" : "Finding the start of the data in Snowflake…", () => controller.abort());
	findDataEdge({ column: column.key, row: globalRowNumber(at.row), direction: step > 0 ? "down" : "up" }, controller.signal)
		.then((result) => {
			if (result === undefined || controller.signal.aborted) return null;
			if (!result) return fallback();
			return go(result.row).then((arrived) => {
				if (arrived && !result.exact) showToast(`No end of the data in the next ${number.format(dataEdgeScanLimit)} rows. Press again to keep looking.`);
			});
		})
		.catch((error) => { if (error.name !== "AbortError") showToast(error.message); })
		.finally(() => {
			if (edgeController !== controller) return;
			edgeController = null;
			setLoading(false);
		});
}

// extendBeyondLoadedRows runs the selection from its anchor to a row of the
// whole result that may not be loaded: the view goes there, the rows between
// stay selected, and the summary totals them in Snowflake.
function extendBeyondLoadedRows(row, column) {
	const before = state.selection;
	const anchor = before.span?.anchor ?? globalRowNumber(before.anchorRow);
	return goToReference(`${columnIndexToLetters(column)}${row}`)
		.then((arrived) => {
			if (!arrived) return arrived;
			state.selection = spanSelection(before, anchor, row, column, state.pageRowNumbers);
			renderSelection(true);
			fillViewport();
			return arrived;
		})
		.catch((error) => showToast(error.message));
}

// dataEdgeScanLimit is how far one press reads past the loaded rows, as the server sets it.
const dataEdgeScanLimit = 100000;

// Moves or extends the selection. Stepping past the loaded edge pulls in the
// neighbouring page first, then lands on the first or last row of the new data.
// tabRun remembers where a run of Tab presses started, so Enter after typing
// across a row goes to the next row at the column the run began in, as in other
// spreadsheets. It holds only while the selection is where the last Tab left it.
let tabRun = null;

// moveSelection moves or extends the selection by [rows, columns]. `key` is the
// key that asked for it, when Tab and Enter should keep a typed row together.
export function moveSelection(movement, extend, key = "") {
	// A plain move starts at the active cell; Shift moves the range's far end.
	const here = extend ? { row: state.selection.focusRow, column: state.selection.focusColumn } : activeCell();
	const inRun = Boolean(tabRun && tabRun.row === here.row && tabRun.column === here.column);
	let start = null;
	if (!extend && key === "Tab") start = inRun ? tabRun.startColumn : here.column;
	else if (!extend && key === "Enter" && movement[0] > 0 && movement[1] === 0 && inRun) movement = [1, tabRun.startColumn - here.column];
	tabRun = null;
	moveSelectionBy(movement, extend, here);
	if (start !== null) tabRun = { startColumn: start, row: state.selection.focusRow, column: state.selection.focusColumn };
}

function moveSelectionBy(movement, extend, here) {
	if (!extend && movement[0] > 0 && here.row >= state.page.rows.length - 1 && state.pageSegments.at(-1)?.page.nextCursor) {
		const priorLength = state.page.rows.length;
		loadRollingPage("next").then(() => selectCell(Math.min(priorLength, state.page.rows.length - 1), here.column));
		return;
	}
	if (!extend && movement[0] < 0 && here.row <= 0 && state.pageSegments[0]?.pageIndex > 1) {
		loadRollingPage("previous").then(() => selectCell(Math.max(0, state.pageSegments[0].page.rows.length - 1), here.column));
		return;
	}
	if (extend && state.selection.mode === "rows" && movement[1] === 0) {
		state.selection.focusRow = clampRow(state.selection.focusRow + movement[0]);
		renderSelection(true);
	} else if (extend && state.selection.mode === "columns" && movement[0] === 0) {
		state.selection.focusColumn = clampColumn(state.selection.focusColumn + movement[1]);
		renderSelection(true);
	} else if (extend && state.selection.span) {
		// A selection that runs past the loaded rows keeps its anchor; Shift and
		// an arrow move its far end, as in any other selection.
		const { span } = state.selection;
		const far = span.anchor === span.from ? span.to : span.from;
		state.selection = spanSelection(state.selection, span.anchor, Math.max(1, far + movement[0]), clampColumn(state.selection.focusColumn + movement[1]), state.pageRowNumbers);
		renderSelection(true);
	} else if (extend) {
		extendCellSelection(state.selection.focusRow + movement[0], state.selection.focusColumn + movement[1]);
	} else {
		selectCell(here.row + movement[0], here.column + movement[1]);
	}
}

// writeRange adds the copied cells beside the plain text: as a table whose
// numbers carry the formats they are shown in, for other programs, and as
// Gridline's own range, for a paste here. It returns the latter's text.
function writeRange(event, range) {
	event.clipboardData.setData("text/html", blockHtml(range.matrix));
	const payload = JSON.stringify(range);
	event.clipboardData.setData(gridRangeClipboardType, payload);
	return payload;
}

function writeSelectionToClipboard(event) {
	const { text, cells } = selectionTSV();
	event.clipboardData.setData("text/plain", text);
	const payload = writeRange(event, selectionClipboardPayload());
	rememberCopy(text, payload);
	return cells;
}

export function onGridCopy(event) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (refuseSeparateCells("Copy")) return;
	showToast(`${cellsText(writeSelectionToClipboard(event))} copied`);
}

// onGridCopyWithHeaders copies the selection led by its columns' names:
// pasted back here, the names are the first row, as values like any other,
// and the cells under them keep their formats.
export function onGridCopyWithHeaders(event) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (refuseSeparateCells("Copy")) return;
	const { text, cells } = selectionTSVWithHeaders();
	event.clipboardData.setData("text/plain", text);
	const payload = writeRange(event, selectionClipboardPayload({ withHeaders: true }));
	rememberCopy(text, payload);
	showToast(`${cellsText(cells)} copied with headers`);
}

// onGridCopyAsShown copies the selection as the text its cells show ($704.9M),
// for a message or slides, where the plain number would be a long one; with
// headers, under a line of the columns' names.
export function onGridCopyAsShown(event, { headers = false } = {}) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (refuseSeparateCells("Copy")) return;
	const { startRow, endRow, startColumn, endColumn } = selectionBounds();
	const texts = Array.from({ length: endRow - startRow + 1 }, (_, row) => Array.from({ length: endColumn - startColumn + 1 }, (_, column) => cellShownText(startRow + row, startColumn + column)));
	const cells = texts.length * texts[0].length;
	if (headers) texts.unshift(state.page.columns.slice(startColumn, endColumn + 1).map((column) => column.label || column.key));
	writeShownTexts(event.clipboardData, texts);
	showToast(`${cellsText(cells)} copied as shown${headers ? " with headers" : ""}`);
}

export function onGridCut(event) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (outsideCells()) return sayNoCells();
	if (refuseSeparateCells("Cut")) return;
	const cells = writeSelectionToClipboard(event);
	// A protected sheet still copies, but keeps its cells.
	const refusal = editRefusal("content");
	if (refusal) {
		showToast(`${cellsText(cells)} copied, not cut. ${refusal}`);
		return;
	}
	const cleared = clearSelectionOverlays("Cut range");
	showToast(cleared ? `${cellsText(cells)} cut` : `${number.format(cells)} source cells copied · source unchanged`);
}

export function onGridPaste(event) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (outsideCells()) return sayNoCells();
	requestPaste(event.clipboardData.getData("text/plain"), event.clipboardData.getData(gridRangeClipboardType));
}

// onGridMouseDown notes a press on the ruled area that holds no cells, and
// forgets the last one when a cell or heading is pressed.
export function onGridMouseDown(event) {
	if (event.button !== 0 || summaryViewActive() || !state.page?.rows.length) return;
	leaveOutside();
	if (!landsOutside(event)) return;
	noteOutsidePress();
	event.preventDefault();
	elements.grid.focus({ preventScroll: true });
}

export function onBodyMouseDown(event) {
	if (event.button !== 0) return;
	if (event.target.closest(".fill-handle")) {
		event.preventDefault();
		event.stopPropagation();
		state.draggingSelection = false;
		state.fillDrag = { sourceBounds: { ...selectionBounds() }, plan: null };
		elements.grid.classList.add("filling-range");
		return;
	}
	const cell = event.target.closest("td");
	if (!cell || !elements.body.contains(cell)) return;
	event.preventDefault();
	if (cell.dataset.rowHeader !== undefined) {
		selectRow(Number(cell.dataset.rowHeader), event.shiftKey);
		return;
	}
	if (cell.dataset.row === undefined || cell.dataset.column === undefined) return;
	selectCell(Number(cell.dataset.row), Number(cell.dataset.column), { extend: event.shiftKey, focus: true });
	state.draggingSelection = true;
}

export function onBodyMouseOver(event) {
	if (state.fillDrag) {
		const cell = event.target.closest("td[data-row][data-column]");
		if (!cell || cell.contains(event.relatedTarget)) return;
		const target = calculateFillTarget(state.fillDrag.sourceBounds, Number(cell.dataset.row), Number(cell.dataset.column));
		state.fillDrag.plan = target ? { ...target, sourceBounds: state.fillDrag.sourceBounds } : null;
		renderFillPreview(state.fillDrag.plan);
		return;
	}
	if (!state.draggingSelection) return;
	const cell = event.target.closest("td[data-row][data-column]");
	if (!cell || cell.contains(event.relatedTarget)) return;
	extendCellSelection(Number(cell.dataset.row), Number(cell.dataset.column), false);
}

export function onBodyDoubleClick(event) {
	if (event.target.closest("td[data-row][data-column]")) focusFormulaBar();
}

export function onDocumentMouseUp() {
	state.draggingSelection = false;
	// Headings pressed or dragged across: the active column comes into view
	// once the button is let go, so nothing moves under the pointer mid-drag.
	if (state.draggingColumns) revealFocusColumn();
	state.draggingColumns = false;
	if (!state.fillDrag) return;
	const plan = state.fillDrag.plan;
	state.fillDrag = null;
	elements.grid.classList.remove("filling-range");
	if (plan) applyFillPlan(plan);
	else renderSelection(false);
}

export function cancelPastePreview() {
	state.pendingPaste = null;
	elements.pastePreviewDialog.close();
	elements.grid.focus({ preventScroll: true });
}

export function confirmPastePreview() {
	const prepared = state.pendingPaste;
	state.pendingPaste = null;
	elements.pastePreviewDialog.close();
	applyPreparedPaste(prepared);
	elements.grid.focus({ preventScroll: true });
}

export function registerGridEvents() {
	elements.grid.addEventListener("scroll", onGridScroll, { passive: true });
	elements.grid.addEventListener("wheel", wheelPastEdge, { passive: true });
	// A summary cut short by the footer's width is read whole on hover.
	elements.selectionSummary?.addEventListener?.("mouseenter", ({ target }) => { target.title = target.scrollWidth > target.clientWidth ? target.textContent : ""; });
	// The rows and columns drawn fit the grid's size: when it grows (a picker or
	// panel closes, the window is resized) the window is worked out again.
	// Only a change of at least a row or a narrow column counts (a scrollbar
	// coming and going does not), and the redraw waits for the next frame.
	if (typeof ResizeObserver === "function") {
		let drawn = { width: 0, height: 0 };
		let pending = false;
		new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect;
			if (Math.abs(height - drawn.height) < virtualRowHeight && Math.abs(width - drawn.width) < 40) return;
			drawn = { width, height };
			if (pending) return;
			pending = true;
			requestAnimationFrame(() => { pending = false; renderVirtualRows(); });
		}).observe(elements.grid);
	}
	elements.grid.addEventListener("keydown", onGridKeydown);
	elements.grid.addEventListener("copy", onGridCopy);
	elements.grid.addEventListener("cut", onGridCut);
	elements.grid.addEventListener("paste", onGridPaste);
	elements.grid.addEventListener("mousedown", onGridMouseDown);
	elements.body.addEventListener("mousedown", onBodyMouseDown);
	elements.body.addEventListener("mouseover", onBodyMouseOver);
	elements.body.addEventListener("dblclick", onBodyDoubleClick);
	document.addEventListener("mouseup", onDocumentMouseUp);
	elements.cancelPastePreview.addEventListener("click", cancelPastePreview);
	elements.confirmPastePreview.addEventListener("click", confirmPastePreview);
}
