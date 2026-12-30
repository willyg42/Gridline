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
	activeCell, activeCellAway, addToSelection, areasToKeep, clampColumn, extendCellSelection, pickedCells, refuseSeparateCells, revealFirstColumns, revealFocusColumn, selectedCellCount, renderSelection, selectAllCells, selectCell, selectColumn, selectRow, selectionBounds, selectionLinedUp, severalAreas, stopAddingToSelection, summarySubject,
} from "./grid-selection.js";
import { placeSelection, rowSpan, selectionEnds, spanSelection } from "./selection.js";
import { addsToSelection, opensMenu } from "./selection-areas.js";
import { bringBack, farEndAway, loadSelectionFirst } from "./selection-rows.js";
import { copyFits, copyLimitText, readRowsToCopy, rowsToCopy, selectionToRead, withRows, writeWhenReady } from "./copy-rows.js";
import { applyPreparedPaste, copyPlaces, gridRangeClipboardType, lastCopiedPayload, rememberCopy, requestPaste, selectionClipboardPayload, selectionTSV, selectionTSVWithHeaders, shownTexts } from "./clipboard-actions.js";
import { blockHtml } from "./clipboard-html.js";
import { countTableRows, fillViewport, findDataEdge, globalRowNumber, loadRollingPage, setLoading, updateLoading, updateVisiblePageFromViewport } from "./page-loading.js";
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
import { cutListUnder, getCellValue, listExtent } from "./cell-values.js";
import { isBlankSheetSource, lastUsedCell } from "./blank-sheet-model.js";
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
		if (!direction || state.edgeNavigationPending || state.rangeLoading || !state.page) return;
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

// Keys pressed while the grid goes back to the selection, in order.
let heldKeys = null;
const modifierKeys = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);
const farEndKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);

// heldForReturn handles a key for a selection scrolled so far out of view that
// its rows are no longer loaded: the grid goes back to it first, as a
// spreadsheet does, then acts on the key and any others pressed meanwhile.
function heldForReturn(event) {
	if (modifierKeys.has(event.key)) return false;
	if (heldKeys) {
		event.preventDefault();
		heldKeys.push(keyCopy(event));
		return true;
	}
	if (!state.page?.rows.length || !state.selection?.span) return false;
	const modifier = event.ctrlKey || event.metaKey;
	const extending = event.shiftKey && !event.altKey && farEndKeys.has(event.key);
	// The start and end of the table are the same from anywhere.
	if (modifier && (event.key === "Home" || event.key === "End")) return false;
	// Keys the grid leaves to the page, and those that do not ask where the cell is.
	if (event.key === "Escape" || startsComposing(event)) return false;
	if (modifier && !event.altKey && ["a", "c", "f", "g", "h", "p", "s", "v", "x", "y", "z"].includes(event.key.toLowerCase())) return false;
	if (/^F\d+$/.test(event.key) && event.key !== "F2") return false;
	if (extending ? followingFarEnd || !farEndAway() : !activeCellAway()) return false;
	event.preventDefault();
	heldKeys = [keyCopy(event)];
	bringBack(extending ? "focus" : "active")
		.then((arrived) => replayKeys(arrived ? heldKeys : []), (error) => {
			heldKeys = null;
			showToast(error.message);
		});
	return true;
}

const keyCopy = ({ key, code, ctrlKey, metaKey, shiftKey, altKey }) => ({ key, code, ctrlKey, metaKey, shiftKey, altKey, preventDefault() {} });

function replayKeys(keys) {
	heldKeys = null;
	while (keys.length) {
		if (!startsTyping(keys[0])) {
			onGridKeydown(keys.shift());
			continue;
		}
		let text = "";
		while (keys.length && startsTyping(keys[0])) text += keys.shift().key;
		startTypingInCell(text);
		// The bar has the keyboard now; Enter or Tab finishes the edit there.
		if (["Enter", "Tab"].includes(keys[0]?.key)) elements.formula.dispatchEvent(new KeyboardEvent("keydown", { key: keys[0].key, shiftKey: keys[0].shiftKey, bubbles: true, cancelable: true }));
		return;
	}
}

export function onGridKeydown(event) {
	if (summaryViewActive()) return;
	if (refuseOutside(event)) return;
	if (heldForReturn(event)) return;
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
	if (event.key === "Escape") {
		removeTrace();
		stopAddingToSelection();
	}
	// Shift+F8 adds to the selection from the keyboard, as Ctrl+click does.
	if (event.key === "F8" && event.shiftKey && !modifier && !event.altKey) {
		event.preventDefault();
		addToSelection();
		return;
	}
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
		if (modifier) selectColumn(column, false, row, { moving: true });
		else selectRow(row, false, column, { moving: true });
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

// moveTo and goFar go to a cell by the keyboard: alone, or, after Shift+F8, as
// another area. goFar goes to a cell that may not be loaded.
const moveTo = (row, column) => selectCell(row, column, { moving: true });

async function goFar(reference) {
	const kept = areasToKeep();
	const arrived = await goToReference(reference);
	if (arrived && kept) {
		Object.assign(state.selection, kept);
		renderSelection(false);
	}
	return arrived;
}

// Handles Home, End, Page Up, Page Down and Ctrl with an arrow, Home or End,
// moving or (with Shift) extending the selection. Returns whether the key was one.
function jumpSelection(event, modifier) {
	if (!state.page?.rows.length || event.altKey) return false;
	// Shift moves a range's far end; without it the keys start at the active cell.
	const at = event.shiftKey ? { row: state.selection.focusRow, column: state.selection.focusColumn } : activeCell();
	const size = { rows: state.page.rows.length, columns: state.page.columns.length };
	const screen = screenRowCount(elements.grid.clientHeight, virtualHeaderHeight, virtualRowHeight);
	let target = navigationTarget(event.key, modifier, at, size, screen);
	if (!target) return false;
	if (modifier && event.key === "End" && isBlankSheetSource(state.source)) {
		// A blank sheet ends where its typing does, not at its last empty row.
		const typed = lastUsedCell(state);
		const listed = listExtent();
		const used = { row: Math.max(typed.row, listed.row), column: Math.max(typed.column, listed.column) };
		target = { row: Math.min(size.rows, Math.max(1, used.row)) - 1, column: Math.min(size.columns - 1, Math.max(0, used.column)) };
	}
	event.preventDefault();
	// Shift with Page Down or Page Up goes on past the loaded rows.
	if (event.shiftKey && !modifier && (event.key === "PageDown" || event.key === "PageUp")) {
		moveSelection([event.key === "PageDown" ? screen : -screen, 0], true);
		return true;
	}
	if (modifier && event.key.startsWith("Arrow")) return jumpToDataEdge(event, at, size);
	// Ctrl+Home means the start of the result, which may not be loaded any more.
	if (modifier && event.key === "Home" && state.pageRowNumbers?.[0] > 1) {
		if (event.shiftKey) extendBeyondLoadedRows(1, 0);
		else goFar("A1").then((arrived) => { if (arrived) revealFirstColumns(); }).catch((error) => showToast(error.message));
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
			goFar(`${columnIndexToLetters(target.column)}${size.rows}`)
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
						return goFar(`${columnIndexToLetters(target.column)}${counted.rows}`).then((arrived) => { if (arrived) fillViewport(); });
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
		moveSelection([1, 0], false);
		return true;
	}
	if (event.key === "PageUp" && target.row === at.row) {
		moveSelection([-1, 0], false);
		return true;
	}
	if (event.shiftKey) extendCellSelection(target.row, target.column);
	else moveTo(target.row, target.column);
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
		moveTo(target.row, target.column);
		jumpBeyondLoadedRows(at, step);
		return true;
	} else if (beyond) {
		// With Shift the selection runs on to where Snowflake says the run ends.
		jumpBeyondLoadedRows(at, step, true);
		return true;
	}
	if (event.shiftKey) extendCellSelection(target.row, target.column);
	else moveTo(target.row, target.column);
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
		: (row) => goFar(`${letters}${row}`).then((arrived) => { if (arrived) fillViewport(); return arrived; });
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
	setLoading(true, step > 0 ? "Finding the end of the data in Snowflake…" : "Finding the start of the data in Snowflake…", () => controller.abort(), "Searching…");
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
	const anchor = rowSpan(before)?.anchor ?? globalRowNumber(before.anchorRow);
	return goToReference(`${columnIndexToLetters(column)}${row}`)
		.then((arrived) => {
			if (!arrived) return arrived;
			const { others, adding } = before;
			state.selection = { ...spanSelection(before, anchor, row, column, state.pageRowNumbers), ...(others ? { others } : {}), ...(adding ? { adding } : {}) };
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
	// From the formula bar, the cell may have been scrolled out of view.
	if (!extend && activeCellAway()) {
		bringBack().then((arrived) => { if (arrived && !activeCellAway()) moveSelection(movement, extend, key); }).catch((error) => showToast(error.message));
		return;
	}
	// A plain move starts at the active cell; Shift moves the range's far end.
	const here = extend ? { row: state.selection.focusRow, column: state.selection.focusColumn } : activeCell();
	const inRun = Boolean(tabRun && tabRun.row === here.row && tabRun.column === here.column);
	let start = null;
	if (!extend && key === "Tab") start = inRun ? tabRun.startColumn : here.column;
	else if (!extend && key === "Enter" && movement[0] > 0 && movement[1] === 0 && inRun) movement = [1, tabRun.startColumn - here.column];
	tabRun = null;
	// Enter and Tab, which finish an entry, go back to one cell.
	if (key === "Enter" || key === "Tab") delete state.selection.adding;
	moveSelectionBy(movement, extend, here);
	if (start !== null) tabRun = { startColumn: start, row: state.selection.focusRow, column: state.selection.focusColumn };
}

function moveSelectionBy(movement, extend, here) {
	if (!extend && movement[0] > 0 && here.row >= state.page.rows.length - 1 && state.pageSegments.at(-1)?.page.nextCursor) {
		stepPastLoaded("next", here);
		return;
	}
	if (!extend && movement[0] < 0 && here.row <= 0 && state.pageSegments[0]?.pageIndex > 1) {
		stepPastLoaded("previous", here);
		return;
	}
	if (extend && movement[0] && ["rows", "cells"].includes(state.selection.mode)) {
		extendFarEnd(movement);
	} else if (extend && state.selection.mode === "columns" && movement[0] === 0) {
		state.selection.focusColumn = clampColumn(state.selection.focusColumn + movement[1]);
		renderSelection(true);
	} else if (extend) {
		extendCellSelection(state.selection.focusRow + movement[0], state.selection.focusColumn + movement[1]);
	} else {
		moveTo(here.row + movement[0], here.column + movement[1]);
	}
}

// stepPastLoaded reads the next or previous page, then goes to the row beside
// the one the active cell was on.
function stepPastLoaded(direction, here) {
	const row = globalRowNumber(here.row) + (direction === "next" ? 1 : -1);
	loadRollingPage(direction).then(() => {
		const index = state.pageRowNumbers.indexOf(row);
		if (index >= 0) moveTo(index, here.column);
	});
}

// extendFarEnd moves the selection's far end by rows and columns of the whole
// result, past the loaded rows too: those it reaches are read, and the cell
// the selection began at stays where it is, loaded or not.
function extendFarEnd([rows, columns]) {
	const { selection, pageRowNumbers } = state;
	const ends = selectionEnds(selection, pageRowNumbers);
	const last = pageRowNumbers.at(-1);
	const more = Boolean(state.pageSegments.at(-1)?.page.nextCursor);
	const size = currentResultSize();
	// How far there are rows for sure, or one page on where that is not known.
	const end = !more ? last : size?.exact ? size.rows : last + state.pageSize;
	ends.focus = Math.max(1, Math.min(end, ends.focus + rows));
	state.selection = placeSelection({ ...selection, focusColumn: clampColumn(selection.focusColumn + columns) }, ends, pageRowNumbers);
	delete state.selection.picked;
	renderSelection(true);
	if (farEndAway()) followFarEnd();
}

let followingFarEnd = false;

// followFarEnd reads page after page until the selection's far end is loaded,
// and shows it. Keys pressed meanwhile move it on.
async function followFarEnd() {
	if (followingFarEnd) return;
	followingFarEnd = true;
	const epoch = state.requestEpoch;
	const same = () => state.requestEpoch === epoch && farEndAway();
	try {
		while (same()) {
			// A page the scroll asked for is already on its way.
			if (state.edgeNavigationPending) await new Promise((resolve) => { setTimeout(resolve, 20); });
			else if (!await loadRollingPage(selectionEnds(state.selection).focus > state.pageRowNumbers.at(-1) ? "next" : "previous")) break;
		}
	} finally {
		followingFarEnd = false;
	}
	if (state.requestEpoch !== epoch) return;
	if (farEndAway()) {
		// The rows end here, or the page could not be read.
		const ends = selectionEnds(state.selection);
		ends.focus = ends.focus > state.pageRowNumbers.at(-1) ? state.pageRowNumbers.at(-1) : state.pageRowNumbers[0];
		state.selection = placeSelection(state.selection, ends, state.pageRowNumbers);
	}
	renderSelection(true);
}

// The copies there are: what each puts on the clipboard, and its words. Each
// reads the selection from the rows in the grid, or those a long copy puts in
// their place (see copy-rows.js).
const copies = {
	range: { build: () => rangeCopy(selectionTSV(), selectionClipboardPayload()), said: "copied", again: "Press Ctrl+C once more" },
	// Led by the columns' names: pasted back here, they are the first row, as
	// values like any other, and the cells under them keep their formats.
	headers: { build: () => rangeCopy(selectionTSVWithHeaders(), selectionClipboardPayload({ withHeaders: true })), said: "copied with headers", again: "Choose Copy with headers once more" },
	shown: { build: () => shownCopy(false), said: "copied as shown", again: "Choose Copy as shown once more" },
	shownHeaders: { build: () => shownCopy(true), said: "copied as shown with headers", again: "Choose the same copy once more" },
};

// rangeCopy is the plain text, a table whose numbers carry the formats they
// are shown in, for other programs, and Gridline's own range, for a paste here.
const rangeCopy = ({ text, cells }, range) => ({ text, cells, html: blockHtml(range.matrix), payload: JSON.stringify(range) });

// shownCopy is the selection as the text its cells show ($704.9M), for a
// message or slides, where the plain number would be a long one. No range of
// ours goes with it, so a paste here takes the texts too.
function shownCopy(headers) {
	const { rows, columns } = copyPlaces();
	const texts = rows.map((row) => columns.map((column) => cellShownText(row, column)));
	const cells = rows.length * columns.length;
	if (headers) texts.unshift(columns.map((index) => state.page.columns[index]).map((column) => column.label || column.key));
	return { ...shownTexts(texts), cells };
}

function putOnClipboard(clipboardData, { text, html, payload }, cut = 0) {
	clipboardData.setData("text/plain", text);
	clipboardData.setData("text/html", html);
	if (payload) clipboardData.setData(gridRangeClipboardType, payload);
	rememberCopy(text, payload, cut);
}

function copySelection(event, kind) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (pickedCells()) return void refuseSeparateCells("Copy");
	if (severalAreas() && !selectionLinedUp()) {
		showToast("Nothing copied: these areas cannot be copied together. Copy takes several areas when they cover the same rows or the same columns.");
		return;
	}
	const rows = rowsToCopy();
	if (rows && copyFits(rows)) {
		copyUnloadedRows(event, kind, rows);
		return;
	}
	let part = "";
	if (rows) {
		// Too much for one copy: the loaded part, saying which it is.
		const all = rows.to === null ? "" : number.format(rows.to - rows.from + 1);
		const { startRow, endRow } = selectionBounds();
		if (!rows.whole && severalAreas()) {
			showToast(`Nothing copied: the selected areas run from row ${number.format(rows.from)} to row ${number.format(rows.to)}. ${copyLimitText}`);
			return;
		}
		if (endRow < startRow) {
			showToast(`Nothing copied: ${all} rows are selected. ${copyLimitText}`);
			return;
		}
		part = rows.whole
			? `: the ${number.format(state.page.rows.length)} loaded rows only, not ${all ? `all ${all} rows` : "the whole column"}. ${copyLimitText}`
			: `: rows ${number.format(globalRowNumber(startRow))}–${number.format(globalRowNumber(endRow))} only, of the ${all} selected. ${copyLimitText}`;
	}
	const copy = copies[kind].build();
	const cut = cutCopied();
	putOnClipboard(event.clipboardData, copy, cut);
	showToast(`${cellsText(copy.cells)} ${copies[kind].said}${part}${cutText(cut)}`);
}

// cutCopied warns that a copy takes a list to its foot when the list is cut:
// pasted elsewhere, its rows would pass for all of them.
// It gives the rows the copy holds of the cut list, or 0.
function cutCopied() {
	const { startRow, endRow, startColumn, endColumn } = selectionBounds();
	const cut = endRow > startRow && cutListUnder({ top: state.pageRowNumbers[startRow], bottom: state.pageRowNumbers[endRow], left: startColumn, right: endColumn });
	return cut ? cut.rows : 0;
}

const cutText = (rows) => (rows ? `. The list is cut: these are its first ${number.format(rows)} rows only` : "");

// The copy whose rows are being read, and one read in full that the browser
// would not take later than the key press: the next press of it writes it.
let copying = false;
let readyCopy = null;

// copyUnloadedRows reads the rows a copy lacks, says how far it is, and puts
// the copy on the clipboard. Escape or Cancel leaves the clipboard as it was.
async function copyUnloadedRows(event, kind, rows) {
	const subject = JSON.stringify([kind, summarySubject()]);
	if (readyCopy?.subject === subject) {
		const { copy } = readyCopy;
		readyCopy = null;
		const cut = cutCopied();
		putOnClipboard(event.clipboardData, copy, cut);
		showToast(`${cellsText(copy.cells)} ${copies[kind].said}${cutText(cut)}`);
		return;
	}
	if (copying) {
		showToast("The last copy is still reading its rows. Press Escape to stop it");
		return;
	}
	copying = true;
	readyCopy = null;
	const controller = new AbortController();
	const selection = structuredClone(state.selection);
	const selectionOn = selectionToRead();
	const all = number.format(rows.to - rows.from + 1);
	const cut = cutCopied();
	setLoading(true, `Reading ${all} rows to copy…`, () => controller.abort(), "Copying…");
	const work = readRowsToCopy(rows, controller.signal, (read) => updateLoading(`Reading rows to copy: ${number.format(read)} of ${all}`))
		.then((loaded) => withRows(loaded, selectionOn(loaded.rowNumbers), copies[kind].build));
	const written = writeWhenReady(work);
	try {
		const copy = await work;
		updateLoading("Copying…");
		if (await written) {
			rememberCopy(copy.text, copy.payload, cut);
			showToast(`${cellsText(copy.cells)} ${copies[kind].said}${cutText(cut)}`);
		} else {
			// Reading may have opened a new query session, which the subject names.
			const same = JSON.stringify(state.selection) === JSON.stringify(selection);
			readyCopy = { subject: same ? JSON.stringify([kind, summarySubject()]) : subject, copy };
			showToast(`All ${all} rows are read. ${copies[kind].again} to copy them`);
		}
	} catch (error) {
		showToast(controller.signal.aborted ? "Copy cancelled. The clipboard is as it was" : `Nothing copied: ${error.message}`);
	} finally {
		copying = false;
		setLoading(false);
	}
}

export const onGridCopy = (event) => copySelection(event, "range");
export const onGridCopyWithHeaders = (event) => copySelection(event, "headers");
export const onGridCopyAsShown = (event, { headers = false } = {}) => copySelection(event, headers ? "shownHeaders" : "shown");

export function onGridCut(event) {
	if (!clipboardEventUsable(event)) return;
	event.preventDefault();
	if (outsideCells()) return sayNoCells();
	if (refuseSeparateCells("Cut")) return;
	if (loadSelectionFirst("Cut", () => showToast("The selected rows are loaded now. Press Ctrl+X once more to cut them."))) return;
	const copy = copies.range.build();
	putOnClipboard(event.clipboardData, copy);
	const { cells } = copy;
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
	const text = event.clipboardData.getData("text/plain");
	// A copy whose rows had to be read first carries its text alone: its
	// formulas and formats are the ones kept here.
	requestPaste(text, event.clipboardData.getData(gridRangeClipboardType) || lastCopiedPayload(text));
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
	if (opensMenu(event)) return;
	event.preventDefault();
	const add = addsToSelection(event);
	if (cell.dataset.rowHeader !== undefined) {
		selectRow(Number(cell.dataset.rowHeader), event.shiftKey, 0, { add });
		return;
	}
	if (cell.dataset.row === undefined || cell.dataset.column === undefined) return;
	// A drag goes on from a cell just added, not from one taken out.
	state.draggingSelection = selectCell(Number(cell.dataset.row), Number(cell.dataset.column), { extend: event.shiftKey, focus: true, add }) !== false;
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
