// Loading rows: fetching a page (or a rolling window of pages) from the query
// session, caching and prefetching neighbours, cancelling stale requests, and
// tracking which page the viewport is on.
import { sortOrdersEntry } from "./sort-order.js";
import { isPivotActive } from "./worksheet-state.js";
import { columnIndexToLetters, updateRollingWindow } from "./globals.js";
import { elements } from "./elements.js";
import { state, pageCacheLimit, prefetchDepth, virtualRowHeight, virtualHeaderHeight, rollingPageLimit, querySessionClient } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { placeToast, showToast } from "./toast.js";
import { currentResultSize, forgetMatchingCounts, loadAsyncExactCount, loadExactCount, noteLoadedEnd, renderMatchingCount, renderPagination, spokenMatching } from "./row-count.js";
import {
composeRollingPage as composeRollingSegments, getCachedPage, keptCell, keptRange, newCursorHistory, pageCacheKey, projectedColumnKeys,
	pageReadAs, rememberPage as rememberPageInCache, rowNumberFor, isCalculatedColumnKey } from "./paging.js";
import { activeHiddenReads } from "./hidden-reads.js";
import { placeSelection, selectionEnds, visibleRowIndex as firstVisibleRow } from "./selection.js";
import { activeConnectedTable } from "./workbook-access.js";
import { showSourceSetup } from "./source-setup.js";
import { applyColumnLayoutToPage, normalizeColumnLayout } from "./columns-panel.js";
import { loadPivot, pivotActive } from "./pivot-panel.js";
import { forgetResults } from "./pivot-steps.js";
import { calculatedMetadata } from "./calculated-columns.js";
import { renderSelection, renderSelectionSummary, revealFocusColumn, selectCell } from "./grid-selection.js";
import { renderVirtualRows } from "./grid-render.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";
import { loadSourceInfo, recordSpend } from "./freshness.js";
import { recordQueryChange, rememberLoadedQuery } from "./query-history.js";
import { hideLoadFailure, showLoadFailure } from "./load-error.js";
import { doneText, loadingView } from "./loading-model.js";
import { announce } from "./announce.js";
import { recordFailure, recordRun } from "./run-history.js";
import { blankSheetPage, blankSheetSize, isBlankSheetSource, sizeOfSheet } from "./blank-sheet-model.js";
import { calculatedColumnSpecs, sheetRangesSignature } from "./calculated-specs.js";
import { forgetSheetCells, releaseSheetCells } from "./sheet-cells.js";
import { forgetSheetTotals } from "./sheet-totals.js";
import { forgetColumnTotals } from "./column-totals.js";
import { keyboardInPanel } from "./panels.js";

export function cursorForPage(pageIndex) {
	return state.cursorHistory.get(pageIndex);
}

export function rememberCursor(pageIndex, cursor) {
	state.cursorHistory.set(pageIndex, cursor);
}

export async function loadPage(cursor = "", options = {}) {
	if (!state.source) {
		showSourceSetup();
		return;
	}
	if (isBlankSheetSource(state.source)) {
		showBlankSheet();
		return;
	}
  if (state.requestController) state.requestController.abort();
	const controller = new AbortController();
	state.requestController = controller;
	const targetPage = options.pageIndex || state.pageIndex;
	const targetHistory = options.history instanceof Map ? options.history : options.history ? newCursorHistory(options.history[0] || "") : state.cursorHistory;
	const requestContext = createRequestContext();
	const cacheKey = pageCacheKey(cursor, requestContext.query);
	const cachedPage = options.force ? null : getCachedPage(requestContext.cache, cacheKey);
	state.connectedTableError = "";
	hideLoadFailure();
	if (!cachedPage && options.edge) setEdgeLoading(options.edge, options.message || `Loading page ${number.format(targetPage)}…`);
	else setLoading(!cachedPage, options.message || `Loading page ${number.format(targetPage)}…`, () => {
		controller.cancelledByUser = true;
		controller.abort();
	});

  try {
	const page = cachedPage || await getPageData(cursor, cacheKey, controller.signal, requestContext);
	if (controller.signal.aborted || requestContext.epoch !== state.requestEpoch) return;
	state.page = page;
	page.readForPivot = !requestContext.query.sort && Boolean(state.sort || state.thenBy?.length) && isPivotActive(state.pivot);
	// The blank-sheet values its lookups were read with (see showWorksheet).
	page.sheetRanges = sheetRangesSignature(requestContext.query.calculatedColumns);
	rememberLoadedQuery(requestContext.query);
	const sourceColumns = (page.availableColumns?.length ? page.availableColumns : page.columns).filter((column) => !column.calculated);
	state.availableColumns = [...sourceColumns, ...calculatedMetadata(state.calculatedColumns, state.source, page)];
	// A column that came back (a restriction lifted) was not asked for, as the
	// layout did not list it: the page is read once more, with it.
	const listed = new Set(state.layoutReady ? state.columnLayout.order : []);
	normalizeColumnLayout();
	const unread = listed.size && state.columnLayout.order.some((key) => !listed.has(key) && !isCalculatedColumnKey(key) && !state.columnLayout.hidden.includes(key) && !page.columns.some((column) => column.key === key));
	if (unread && !options.returned) return loadPage(cursor, { ...options, force: true, returned: true });
	applyColumnLayoutToPage();
	state.pageSegments = [{ cursor, pageIndex: targetPage, page: state.page }];
	state.pageRowNumbers = state.page.rows.map((_, rowIndex) => ((targetPage - 1) * state.pageSize) + rowIndex + 1);
	noteLoadedEnd();
	rememberPage(requestContext.cache, pageCacheKey(cursor, requestContext.query), page);
    state.cursor = cursor;
	state.pageIndex = targetPage;
	state.cursorHistory = targetHistory;
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	keepPivotAsStale();
	if (!cachedPage) {
		const table = activeConnectedTable();
		table.lastRefreshedAt = new Date().toISOString();
		table.lastQueryId = page.queryId || "";
		table.lastElapsedMS = page.elapsedMs;
		actions.persistWorkbook();
		loadSourceInfo();
	}
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	// A sort or filter keeps the active cell, so the view stays across as it
	// was, as a spreadsheet's does: the column just sorted stays in sight.
	const keptScrollLeft = options.keepCell ? elements.grid.scrollLeft : 0;
	actions.render();
	// The rows read here are behind a pivot: one on screen stays where it is.
	const behindPivot = Boolean(state.pivotResult) && pivotActive();
	if (!behindPivot) elements.grid.scrollTop = options.scrollPosition === "end" ? Math.max(0, elements.grid.scrollHeight - elements.grid.clientHeight - 2) : 1;
	// Otherwise the selection went back to A1, so column A is brought into view
	// with it, unless the caller lands on a column of its own (below).
	if (!behindPivot && !Number.isInteger(options.focusColumn)) elements.grid.scrollLeft = keptScrollLeft;
	state.lastGridScrollTop = elements.grid.scrollTop;
	renderVirtualRows(true);
	updateVisiblePageFromViewport();
	const revealIndex = options.focusColumnKey ? state.page.columns.findIndex((column) => column.key === options.focusColumnKey) : -1;
	if (revealIndex >= 0) {
		// A column just added shows on the row the person was on, near or far.
		const row = options.focusRowNumber || 1;
		if (row <= state.page.rows.length) selectCell(row - 1, revealIndex);
		else {
			selectCell(0, revealIndex);
			goBackToKept({ row }, revealIndex);
		}
	}
	// After a sort or filter the active cell stays in its column and row,
	// or goes to the first row when its row is past the first page.
	const kept = options.keepCell && !Number.isInteger(options.focusColumn) ? keptCell(options.keepCell, state.page) : null;
	// It never takes the keyboard: a panel the sort or filter came from keeps it.
	const range = kept ? keptRange(options.keepCell, state.page) : null;
	if (kept && options.keepCell.columns && kept.column === options.keepCell.columns.focusColumn) {
		state.selection = { ...options.keepCell.columns };
		renderSelection(false);
	} else if (range) {
		state.selection = range;
		renderSelection(false);
	} else if (kept && (kept.row || kept.column)) selectCell(kept.row, kept.column, { focus: false });
	// The view stays across where it was, but the active cell stays in sight:
	// A1 active brings column A back.
	if (kept && !behindPivot) revealFocusColumn();
	// A change that leaves the rows where they were (a calculated column added
	// back or taken away) goes back to the active cell's row, past the first page too.
	const keptRow = Number(options.keepCell?.row);
	if (kept && options.keepCell.sameRows && Math.max(keptRow, Number(options.keepCell.anchor?.row) || 0) > state.page.rows.length) goBackToKept(options.keepCell, kept.column);
	if (Number.isInteger(options.focusColumn)) {
		const targetRow = options.focusRow === "end" ? Math.max(0, state.page.rows.length - 1) : 0;
		selectCell(targetRow, options.focusColumn, { scroll: false });
	}
	// A fresh read of a view is a run; a pivot worksheet records its pivot instead.
	if (!cursor && targetPage === 1 && !pivotActive()) recordRun("rows", page, { cached: Boolean(cachedPage), rows: currentResultSize()?.exact ? currentResultSize().rows : undefined });
	countTableRows();
	// Say what finished: the sort or filter that was asked for, and the rows now shown.
	const asked = doneText(options.message);
	// A pivot sheet says its pivot when it is built, not the rows under it first.
	if (state.page.rows.length && !pivotActive()) {
		const shown = [elements.visibleRows.textContent, spokenMatching()].filter(Boolean).join(", ");
		announce(asked && !asked.startsWith("Loaded page") ? `${asked}: ${shown}` : shown);
	}
	schedulePagePrefetch(state.page.nextCursor, state.prefetchGeneration, requestContext);
	if (pivotActive()) await loadPivot({ automatic: true, fresh: options.freshPivot });
  } catch (error) {
	if (error.name !== "AbortError" && state.layoutReady && !options.projectionFallback && error.message.includes("unknown projected column")) {
		state.columnLayout = { order: [], hidden: [], pinned: [], widths: {} };
		state.layoutReady = false;
		actions.persistWorkbook();
		loadPage("", { pageIndex: 1, history: newCursorHistory(), projectionFallback: true, message: "Refreshing the changed table schema…" });
		return;
	}
	if (error.name !== "AbortError") {
		state.connectedTableError = error.message;
		// The search or filters asked for are not the ones last counted: the
		// tile follows them (Not counted), not the count of the rows before.
		renderMatchingCount();
		if (!cursor && !pivotActive()) recordFailure("rows", error.message);
		// A caller that answers a failure itself (Unique rows goes back to every
		// row and says why) needs no second message or Try again.
		if (options.quietFailure) return;
		// Nor does the status bar keep the figures of the rows before.
		renderSelectionSummary();
		renderPagination();
		showToast(error.message);
		showLoadFailure(error.message, requestContext.query, () => loadPage("", { pageIndex: 1, history: newCursorHistory(), force: true }));
	}
  } finally {
	if (state.requestController === controller) {
		clearEdgeLoading();
		setLoading(false);
		state.edgeNavigationPending = false;
	}
	// Cancelled before anything was loaded: say so, and offer to start again.
	if (controller.cancelledByUser && !state.page) showLoadFailure("Loading was cancelled. Nothing was read.", requestContext.query, () => loadPage("", { pageIndex: 1, history: newCursorHistory(), force: true }));
  }
}

// goBackToKept goes to the active cell's row past the first page, or to the
// range that was selected, after a change that left the rows where they were.
// The view stays across where it is, unless the column is out of sight.
function goBackToKept(place, column) {
	const anchorColumn = place.anchor ? state.page.columns.findIndex((each) => each.key === place.anchor.column) : -1;
	const start = anchorColumn >= 0 ? `${columnIndexToLetters(anchorColumn)}${place.anchor.row}:` : "";
	return Promise.resolve(actions.goToReference(`${start}${columnIndexToLetters(column)}${place.row}`, { recordHistory: false })).catch(() => {});
}

// useBlankSheetPage makes the page of a blank sheet of this size the grid's.
function useBlankSheetPage(size) {
	const page = blankSheetPage(size);
	state.page = page;
	state.availableColumns = page.columns;
	normalizeColumnLayout();
	applyColumnLayoutToPage();
	state.pageSegments = [{ cursor: "", pageIndex: 1, page: state.page }];
	state.pageRowNumbers = state.page.rows.map((_, rowIndex) => rowIndex + 1);
	state.exactCount = page.rows.length;
	return page;
}

// growBlankSheet makes the blank sheet on screen large enough for these cells
// (keys), as a paste, or redoing one, needs; it never makes it smaller. The
// grid still draws only the rows and columns in view.
export function growBlankSheet(keys) {
	if (!isBlankSheetSource(state.source) || !state.page) return;
	const size = blankSheetSize(keys);
	const now = { rows: state.page.rows.length, columns: state.availableColumns.length };
	if (size.rows <= now.rows && size.columns <= now.columns) return;
	useBlankSheetPage({ rows: Math.max(size.rows, now.rows), columns: Math.max(size.columns, now.columns) });
}

// showBlankSheet draws a blank sheet from the page made in the browser: no
// query, count, prefetch or run is made, as there is no table behind it.
function showBlankSheet() {
	if (state.requestController) state.requestController.abort();
	state.connectedTableError = "";
	hideLoadFailure();
	// As large as what was typed or pasted in it needs.
	const page = useBlankSheetPage(sizeOfSheet(state));
	state.cursor = "";
	state.pageIndex = 1;
	state.cursorHistory = newCursorHistory();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.pivotResult = null;
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	actions.render();
	elements.grid.scrollTop = 1;
	elements.grid.scrollLeft = 0;
	state.lastGridScrollTop = elements.grid.scrollTop;
	renderVirtualRows(true);
	updateVisiblePageFromViewport();
}

// A sheet that shows a pivot reads its rows only for the table's columns:
// they are not on screen, so they are read in the table's own order, which
// stops after the first page, rather than sorting the whole table for them.
// Removing the pivot reads them again in the sheet's order (rowsReadForPivot).
export function createQuerySnapshot() {
	const forPivot = isPivotActive(state.pivot);
	return {
		source: state.source, pageSize: state.pageSize,
		sort: forPivot ? "" : state.sort, direction: forPivot ? "asc" : state.direction, thenBy: forPivot ? [] : structuredClone(state.thenBy),
		search: state.search, searchColumns: [...state.searchColumns], filters: structuredClone(state.filters), columns: requestedColumnKeys(),
		...(state.unique ? { unique: true } : {}),
		calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets),
		...sortOrdersEntry(state.columnLayout, forPivot ? [] : [state.sort, ...(state.thenBy || []).map((key) => key.column)]),
	};
}

export function createRequestContext() {
	return { epoch: state.requestEpoch, cache: state.pageCache, prefetches: state.prefetches, query: createQuerySnapshot() };
}

// requestedColumnKeys are the columns asked for: those shown, and what their
// calculated columns and formulas read of the others.
function requestedColumnKeys() {
	const keys = projectedColumnKeys({
		layoutReady: state.layoutReady,
		columnLayout: state.columnLayout,
		calculatedColumns: state.calculatedColumns,
		supportsWarehouseFormulas: state.page?.supportsWarehouseFormulas === true,
	});
	return keys.length ? [...keys, ...activeHiddenReads().filter((key) => !keys.includes(key))] : keys;
}

export function rememberPage(cache, key, page) {
	rememberPageInCache(cache, key, page, pageCacheLimit);
}

async function getPageData(cursor, key, signal, context) {
	const existingPrefetch = context.prefetches.get(key);
	if (existingPrefetch) return existingPrefetch;
	const page = await querySessionClient.page(context.query, cursor, signal, context.epoch);
	recordSpend(page.elapsedMs);
	markRead(page, context.query);
	if (context.epoch === state.requestEpoch && context.cache === state.pageCache) rememberPage(context.cache, key, page);
	return page;
}

// readPageForCopy is a page a copy needs: the cached one, or read from
// Snowflake and not cached, so a long copy leaves the pages near the view.
// `reads` collects the pages Snowflake was asked for.
export async function readPageForCopy(cursor, key, signal, context, reads = []) {
	const known = getCachedPage(context.cache, key);
	if (known) return known;
	const page = await querySessionClient.page(context.query, cursor, signal, context.epoch);
	recordSpend(page.elapsedMs);
	reads.push(page);
	return page;
}

// findDataEdge asks Snowflake where Ctrl with Up or Down lands in one column,
// beyond the loaded rows; null when this view cannot say.
export function findDataEdge(edge, signal) {
	const context = createRequestContext();
	return querySessionClient.dataEdge(context.query, edge, signal, context.epoch).then((result) => (context.epoch === state.requestEpoch ? result : undefined));
}

// findNextRow asks for the next row beyond the loaded rows that contains the
// find bar's text; null when this view cannot say.
export function findNextRow(find, signal) {
	const context = createRequestContext();
	return querySessionClient.findNext(context.query, find, signal, context.epoch).then((result) => (context.epoch === state.requestEpoch ? result : undefined));
}

// columnTotals asks for the summary of whole columns over every row; null when
// this view cannot say. The answer belongs to the view asked about, which the
// caller keeps it under: a sort made meanwhile leaves it as good.
export function columnTotals(columns, signal, when = null, rows = null, want = null) {
	const context = createRequestContext();
	return querySessionClient.totals(context.query, columns, signal, context.epoch, when, rows, want);
}

// columnLookup asks for the first row whose column equals a value.
export function columnLookup(question, signal) {
	const context = createRequestContext();
	return querySessionClient.lookup(context.query, question, signal, context.epoch).then((result) => (context.epoch === state.requestEpoch ? result : undefined));
}

// rankColumns asks for what ranking rules need from every row; null when
// this view cannot say.
export function rankColumns(rules, signal) {
	const context = createRequestContext();
	return querySessionClient.rank(context.query, rules, signal, context.epoch).then((result) => (context.epoch === state.requestEpoch ? result : undefined));
}

export async function getPageAtRow(row, signal, context) {
	return markRead(await querySessionClient.pageAtRow(context.query, row, signal, context.epoch), context.query);
}

// markRead notes what a page was read as, for formulas on other worksheets
// that read this one's rows (sheet-cells.js).
function markRead(page, query) {
	if (page) page.readAs = pageReadAs(query, activeConnectedTable() || {});
	return page;
}

async function prefetchFollowingPages(cursor, generation, context) {
	let nextCursor = cursor;
	for (let index = 0; index < prefetchDepth && nextCursor && generation === state.prefetchGeneration && context.epoch === state.requestEpoch; index += 1) {
	  const key = pageCacheKey(nextCursor, context.query);
	  let page = getCachedPage(context.cache, key);
	  if (!page) {
		let request = context.prefetches.get(key);
		if (!request) {
		  const controller = new AbortController();
		  state.prefetchControllers.add(controller);
		  request = getPageData(nextCursor, key, controller.signal, context).finally(() => {
			context.prefetches.delete(key);
			state.prefetchControllers.delete(controller);
		  });
		  context.prefetches.set(key, request);
		}
		try {
		  page = await request;
		} catch {
		  return;
		}
	  }
	  nextCursor = page.nextCursor;
	}
}

function schedulePagePrefetch(cursor, generation, context) {
	if (!cursor) return;
	const run = () => {
		if (context.epoch === state.requestEpoch && generation === state.prefetchGeneration) {
			prefetchFollowingPages(cursor, generation, context);
		}
	};
	if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 1200 });
	else setTimeout(run, 350);
}

export function composeRollingPage(latestPage) {
	const { page, rowNumbers } = composeRollingSegments({
		segments: state.pageSegments,
		pageSize: state.pageSize,
		latestPage,
		columns: state.page.columns,
		availableColumns: state.page.availableColumns,
		cursorForPage,
	});
	state.pageRowNumbers = rowNumbers;
	noteLoadedEnd();
	return page;
}

export async function loadRollingPage(direction) {
	if (!state.page || state.edgeNavigationPending || !state.pageSegments.length) return;
	const first = state.pageSegments[0];
	const last = state.pageSegments.at(-1);
	const cursor = direction === "next" ? last.page.nextCursor : first.page.previousCursor ?? cursorForPage(first.pageIndex - 1);
	if ((direction === "next" && !cursor) || (direction === "previous" && (first.pageIndex <= 1 || cursor === undefined))) return;
	state.edgeNavigationPending = true;
	const targetPage = direction === "next" ? last.pageIndex + 1 : first.pageIndex - 1;
	const context = createRequestContext();
	const key = pageCacheKey(cursor, context.query);
	const cachedPage = getCachedPage(context.cache, key);
	const controller = new AbortController();
	state.requestController = controller;
	let completed = false;
	if (!cachedPage) setEdgeLoading(direction, `Loading rows for page ${number.format(targetPage)}…`);
	try {
		const page = cachedPage || await getPageData(cursor, key, controller.signal, context);
		if (controller.signal.aborted || context.epoch !== state.requestEpoch) return;
		const oldScrollTop = elements.grid.scrollTop;
		const candidate = { cursor, pageIndex: targetPage, page };
		const update = updateRollingWindow(state.pageSegments, candidate, direction, rollingPageLimit, virtualRowHeight);
		if (direction === "next") {
			rememberCursor(targetPage, cursor);
		}
		state.pageSegments = update.segments;
		// The selection stays on its own rows of the result, also once they are
		// no longer among the loaded ones.
		const ends = selectionEnds(state.selection, state.pageRowNumbers);
		state.page = composeRollingPage(page);
		state.selection = placeSelection(state.selection, ends, state.pageRowNumbers);
		const table = activeConnectedTable();
		if (table) {
			table.lastRefreshedAt = new Date().toISOString();
			table.lastQueryId = page.queryId || "";
			table.lastElapsedMS = page.elapsedMs;
			actions.persistWorkbook();
		}
		state.formulaValueCache.clear();
		state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
		clearEdgeLoading();
		// A formula being typed while the grid scrolls is not finished by it.
		const typing = state.formulaEditing && document.activeElement === elements.formula ? { text: elements.formula.value, from: elements.formula.selectionStart, to: elements.formula.selectionEnd } : null;
		actions.render();
		if (typing) {
			elements.formula.value = typing.text;
			elements.formula.setSelectionRange?.(typing.from, typing.to);
			state.formulaEditing = true;
		}
		elements.grid.scrollTop = Math.max(1, oldScrollTop + update.scrollAdjustment);
		state.lastGridScrollTop = elements.grid.scrollTop;
		renderVirtualRows(true);
		updateVisiblePageFromViewport();
		schedulePagePrefetch(state.pageSegments.at(-1).page.nextCursor, state.prefetchGeneration, context);
		completed = true;
	} catch (error) {
		if (error.name !== "AbortError") showToast(error.message);
	} finally {
		clearEdgeLoading();
		elements.grid.setAttribute("aria-busy", "false");
		if (state.requestController === controller) state.requestController = null;
		state.edgeNavigationPending = false;
		renderConnectedTableHeader();
		if (completed) requestAnimationFrame(loadPageAtRestingEdge);
	}
	return completed;
}

function loadPageAtRestingEdge() {
	// A range being loaded from Go to picks its own pages.
	if (state.edgeNavigationPending || state.rangeLoading || !state.pageSegments.length) return;
	const first = state.pageSegments[0];
	const last = state.pageSegments.at(-1);
	const remaining = Math.max(0, elements.grid.scrollHeight - elements.grid.scrollTop - elements.grid.clientHeight);
	if (elements.grid.scrollTop <= 96 && first.pageIndex > 1) loadRollingPage("previous");
	else if (remaining <= 96 && last.page.nextCursor) loadRollingPage("next");
}

// fillViewport loads a neighbouring page when a jump landed so close to the end
// of its page that the view is not full of rows.
export function fillViewport() {
	const rows = state.page?.rows.length || 0;
	const short = rows * virtualRowHeight < elements.grid.clientHeight - virtualHeaderHeight;
	const remaining = elements.grid.scrollHeight - elements.grid.scrollTop - elements.grid.clientHeight;
	if ((short || remaining <= 96) && state.pageSegments.at(-1)?.page.nextCursor) loadRollingPage("next");
	else if (short && state.pageSegments[0]?.pageIndex > 1) loadRollingPage("previous");
}

// countTableRows starts, or picks up again, the count of the whole table.
export function countTableRows() {
	if (state.exactCount !== null) return;
	if (state.page.countMode === "exact") loadExactCount();
	else if (state.page.countMode === "async") loadAsyncExactCount(true);
}

export function invalidateAsyncRequests() {
	state.requestEpoch += 1;
	releaseSheetCells();
	state.requestController?.abort();
	state.countController?.abort();
	clearTimeout(state.countPollTimer);
	state.countPollTimer = 0;
	state.pivotController?.abort();
	state.distinctValueController?.abort();
	clearTimeout(state.distinctValueTimer);
	if (state.virtualRenderFrame) cancelAnimationFrame(state.virtualRenderFrame);
	state.virtualRenderFrame = 0;
	state.edgeNavigationPending = false;
	for (const controller of state.prefetchControllers) controller.abort();
	state.prefetchControllers.clear();
}

// The work the status is showing: when it began, how to stop it, and the
// timer that counts its elapsed time.
const loading = { active: false, startedAt: 0, cancel: null, timer: null, message: "" };

// Formulas being worked out in Snowflake, shown while nothing else is loading:
// the grid stays as it is and can be used meanwhile.
const formulaWork = { active: false, startedAt: 0, cancel: null, timer: null, message: "" };

function renderLoadingStatus() {
	const shown = loading.active || !formulaWork.active ? loading : formulaWork;
	const view = loadingView(Date.now() - shown.startedAt, Boolean(state.page));
	elements.loading.classList.toggle("hidden", !shown.active);
	elements.loading.classList.toggle("quiet", shown.active && !view.visible);
	elements.loading.classList.toggle("covering", view.covering);
	// Written only when it changes, so a screen reader hears it once, not on
	// every tick of the timer.
	const label = view.long ? `${shown.message.replace(/ in Snowflake…$|…$/, "")} · still running in Snowflake` : shown.message;
	if (elements.loadingLabel.textContent !== label) elements.loadingLabel.textContent = label;
	if (elements.loadingElapsed.textContent !== view.elapsed) elements.loadingElapsed.textContent = view.elapsed;
	elements.loadingCancel.hidden = !shown.cancel;
	// A message on screen makes way for the status, and comes back down after.
	if (elements.toast?.classList?.contains?.("show")) placeToast();
}

// setLoading shows the warehouse status. cancel, when given, is what Cancel and
// Escape call to stop the work; the loaded page stays as it was.
// `brief` is the message where the toolbar has room for a word or two.
export function setLoading(active, message = "Querying warehouse…", cancel = null, brief = message) {
	clearInterval(loading.timer);
	loading.active = active;
	loading.message = message;
	loading.cancel = active ? cancel : null;
	loading.startedAt = Date.now();
	loading.timer = active ? setInterval(renderLoadingStatus, 500) : null;
	// Under the test runner a timer must not keep the process alive.
	loading.timer?.unref?.();
	elements.grid.parentElement?.classList.toggle("is-loading", active);
	renderLoadingStatus();
	elements.grid.setAttribute("aria-busy", String(active));
	if (active) {
		renderConnectedTableHeader();
		elements.connectedTableRefreshState.textContent = brief;
		elements.connectedTableRefreshState.title = message;
		elements.connectedTableRefreshState.className = "querying";
	} else renderConnectedTableHeader();
}

// setFormulaWork shows that formulas are being worked out ({ message, cancel }),
// from when the first was asked, or with null that none is.
export function setFormulaWork(work) {
	if (!work && !formulaWork.active) return;
	if (!elements.loading) return;
	if (!work || !formulaWork.active) {
		clearInterval(formulaWork.timer);
		formulaWork.startedAt = Date.now();
		formulaWork.timer = work ? setInterval(renderLoadingStatus, 500) : null;
		formulaWork.timer?.unref?.();
	}
	Object.assign(formulaWork, { active: Boolean(work), message: work?.message || "", cancel: work?.cancel || null });
	renderLoadingStatus();
}

// updateLoading changes the status's words while the same work goes on.
export function updateLoading(message) {
	if (!loading.active) return;
	loading.message = message;
	renderLoadingStatus();
}

// cancelLoading stops the work the status shows, if it can be stopped. It
// returns whether there was something to stop.
export function cancelLoading({ formulas = false } = {}) {
	if (formulas && !loading.active && formulaWork.cancel) {
		formulaWork.cancel();
		return true;
	}
	if (!loading.active || !loading.cancel) return false;
	const cancel = loading.cancel;
	loading.cancel = null;
	cancel();
	showToast("Query cancelled. The rows you had stay on screen.");
	return true;
}

// Cancel and Escape stop the work the status shows. Escape is caught before
// the grid's own handling so it never also clears a selection; an open dialog,
// or a panel with the keyboard in it, keeps Escape for itself.
export function registerLoadingEvents() {
	elements.loadingCancel.addEventListener("click", () => {
		cancelLoading({ formulas: true });
		elements.grid.focus({ preventScroll: true });
	});
	document.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog:modal") || keyboardInPanel()) return;
		// Formulas are stopped from the grid alone: in a cell being typed in, or
		// the formula bar, Escape leaves the edit.
		const active = document.activeElement;
		const onGrid = Boolean(elements.grid?.contains?.(active)) && !["INPUT", "TEXTAREA"].includes(active?.tagName) && !active?.isContentEditable;
		if (cancelLoading({ formulas: onGrid })) {
			event.preventDefault();
			event.stopPropagation();
		}
	}, true);
}

function setEdgeLoading(edge, message) {
	clearEdgeLoading();
	const row = document.createElement("tr");
	row.className = `virtual-loading-row virtual-loading-${edge}`;
	// The status line says this; the row is only for the eye.
	row.setAttribute("aria-hidden", "true");
	row.setAttribute("role", "presentation");
	const cell = document.createElement("td");
	cell.colSpan = Math.max(2, (state.page?.columns.length || 0) + 2);
	const spinner = document.createElement("span");
	spinner.className = "loading-spinner";
	const label = document.createElement("span");
	label.textContent = message;
	cell.append(spinner, label);
	row.append(cell);
	if (edge === "previous") elements.body.prepend(row);
	else elements.body.append(row);
	elements.grid.setAttribute("aria-busy", "true");
	elements.connectedTableRefreshState.textContent = message;
	elements.connectedTableRefreshState.title = message;
	elements.connectedTableRefreshState.className = "querying";
}

function clearEdgeLoading() {
	elements.body.querySelectorAll(".virtual-loading-row").forEach((row) => row.remove());
}

// keepPivotAsStale is what happens to the pivot on screen when the rows under
// it are read again: it stays in view, marked out of date, until the pivot is
// built again over them, as a spreadsheet keeps a pivot until it refreshes.
// With no pivot on this sheet there is nothing to keep.
function keepPivotAsStale() {
	if (state.pivotResult && pivotActive()) state.pivotStale = true;
	else {
		state.pivotResult = null;
		state.pivotStale = false;
	}
}

export function resetPaging(message, options = {}) {
	if (options.recordHistory !== false) recordQueryChange();
	invalidateAsyncRequests();
	keepPivotAsStale();
	state.querySession = null;
	state.prefetchGeneration += 1;
	state.locationBack = [];
	state.locationForward = [];
	actions.updateLocationHistoryControls();
	if (options.clearCache) {
		state.pageCache = new Map();
		state.prefetches = new Map();
		// A refresh reads other worksheets' totals again too, in new sessions,
		// and counts matching rows and totals whole columns afresh.
		forgetSheetTotals();
		forgetSheetCells();
		forgetMatchingCounts();
		forgetColumnTotals();
		forgetResults();
	}
	actions.persistWorkbook();
	// The "No rows match" card speaks of the search and filters that found
	// nothing; while new ones are read it would name the old ones, so it goes
	// until the new page says whether it is empty too.
	if (elements.noRows) elements.noRows.hidden = true;
	return loadPage("", { pageIndex: 1, history: newCursorHistory(), message, freshPivot: Boolean(options.clearCache), focusColumnKey: options.focusColumnKey, focusRowNumber: options.focusColumnKey && !state.unique ? keptPlace(options)?.row : 0, keepCell: options.focusColumnKey ? null : keptPlace(options), quietFailure: options.quietFailure });
}

// While a filter leaves no rows there is no active cell: the last one is kept
// for its worksheet, so undoing the filter goes back to it, not to A1.
let lastPlace = { sheet: "", place: null };

// keptPlace is the active cell's place, marked when the change keeps the rows
// in their order so the cell can go back to its own row.
function keptPlace(options) {
	const sheet = state.activeWorksheetId;
	let place = activeCellPlace();
	if (place) lastPlace = { sheet, place };
	else if (state.page && !state.page.rows.length && lastPlace.sheet === sheet) place = lastPlace.place;
	return place && options.sameRows ? { ...place, sameRows: true } : place;
}

// activeCellPlace is where the active cell is, by its column's key and its
// row number, so a sort or filter can leave it there, as a spreadsheet does,
// rather than send it back to A1.
function activeCellPlace() {
	const column = state.page?.columns?.[state.selection?.focusColumn]?.key;
	const ends = state.page && state.selection ? selectionEnds(state.selection, state.pageRowNumbers) : {};
	const row = ends.focus;
	if (!column || !Number.isInteger(row)) return null;
	// Whole columns stay selected: a sort or filter leaves the columns in place.
	if (state.selection.mode === "columns") {
		const { span: _, others, adding: __, ...columns } = state.selection;
		// Of several areas the whole columns stay; which rows the others were on
		// changes with the sort and the filters.
		const whole = (others || []).filter((area) => area.to === null);
		if (whole.length) columns.others = whole;
		return { column, row, columns };
	}
	// So does a range of cells, by its far corner.
	const anchorColumn = state.page.columns[state.selection.anchorColumn]?.key;
	const anchorRow = ends.anchor;
	const range = state.selection.mode === "cells" && anchorColumn && Number.isInteger(anchorRow) && (anchorColumn !== column || anchorRow !== row);
	return { column, row, ...(range ? { anchor: { column: anchorColumn, row: anchorRow } } : {}) };
}

export function visibleRowIndex() {
	return firstVisibleRow({
		scrollTop: elements.grid.scrollTop,
		rowCount: state.page?.rows.length || 0,
		headerHeight: virtualHeaderHeight,
		rowHeight: virtualRowHeight,
	});
}

export function globalRowNumber(row) {
	return rowNumberFor(state, row);
}

export function updateVisiblePageFromViewport() {
	if (!state.page?.rows.length) return;
	const globalRow = globalRowNumber(visibleRowIndex());
	state.pageIndex = Math.max(1, Math.ceil(globalRow / state.pageSize));
	const segment = state.pageSegments.find((candidate) => candidate.pageIndex === state.pageIndex);
	if (segment) state.cursor = segment.cursor;
	renderPagination();
}

export function scrollToLoadedPage(pageIndex) {
	let rowOffset = 0;
	for (const segment of state.pageSegments) {
		if (segment.pageIndex === pageIndex) {
			elements.grid.scrollTop = Math.max(1, virtualHeaderHeight + (rowOffset * virtualRowHeight));
			state.lastGridScrollTop = elements.grid.scrollTop;
			renderVirtualRows(true);
			updateVisiblePageFromViewport();
			return true;
		}
		rowOffset += segment.page.rows.length;
	}
	return false;
}
