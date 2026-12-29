// The row-count badge and the "Rows 1-14 · Page 1 of 3" status line: fetching
// the table's exact count (immediately, or by polling a background job) and
// showing where the viewport is within the result. The decisions live in
// count.js; this file does the fetching and the DOM updates.
import { isPivotActive } from "./worksheet-state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { api } from "./globals.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { state, virtualHeaderHeight, virtualRowHeight } from "./state.js";
import { actions } from "./actions.js";
import { announce } from "./announce.js";
import { number } from "./format.js";
import { interpretAsyncCount, matchingDisplay, pageStatus, rowRangeText } from "./count.js";
import { rowNumberFor } from "./paging.js";
import { visibleRowIndex } from "./selection.js";
import { resultSize } from "./scroll-rail-model.js";
import { renderScrollRail } from "./scroll-rail-view.js";
import { columnTotals } from "./page-loading.js";
import { noteRunRows } from "./run-history.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { agreedLargeScan, askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { countingRead } from "./scan-rules.js";


export async function loadExactCount() {
	state.countController?.abort();
	const controller = new AbortController();
	const worksheetId = state.activeWorksheetId;
	const source = state.source;
	const epoch = state.requestEpoch;
	state.countController = controller;
	try {
		const result = await api(`/api/v1/count?${new URLSearchParams({ source })}`, { signal: controller.signal, fallbackMessage: "Count failed" });
		if (controller.signal.aborted || epoch !== state.requestEpoch || worksheetId !== state.activeWorksheetId || source !== state.source) return;
		state.exactCount = result.rows;
		elements.rowCount.textContent = number.format(result.rows);
		elements.rowCount.title = `${number.format(result.rows)} exact rows · counted in ${number.format(result.elapsedMs)} ms`;
		renderPagination();
	} catch (error) {
		if (error.name !== "AbortError" && epoch === state.requestEpoch && worksheetId === state.activeWorksheetId) {
			elements.rowCount.textContent = "Count unavailable";
			actions.showToast(error.message);
		}
	} finally {
		if (state.countController === controller) state.countController = null;
	}
}

// loadAsyncExactCount reads the background count job's status and keeps polling
// until it finishes. `request` starts the job (POST) instead of only reading it.
export async function loadAsyncExactCount(request = false) {
	state.countController?.abort();
	clearTimeout(state.countPollTimer);
	state.countPollTimer = 0;
	const controller = new AbortController();
	const worksheetId = state.activeWorksheetId;
	const source = state.source;
	const epoch = state.requestEpoch;
	state.countController = controller;
	try {
		const result = await api(`/api/v1/counts?${new URLSearchParams({ source })}`, {
			method: request ? "POST" : "GET",
			signal: controller.signal,
			fallbackMessage: "Count status failed",
		});
		if (controller.signal.aborted || epoch !== state.requestEpoch || worksheetId !== state.activeWorksheetId || source !== state.source) return;
		const outcome = interpretAsyncCount(result);
		state.countState = outcome.countState;
		if (outcome.exactCount !== null) state.exactCount = outcome.exactCount;
		if (outcome.display) {
			elements.rowCount.textContent = outcome.display.text;
			elements.rowCount.title = outcome.display.title;
		}
		if (outcome.exactCount !== null) renderPagination();
		if (outcome.poll) {
			const next = outcome.poll.request;
			state.countPollTimer = window.setTimeout(() => loadAsyncExactCount(next), outcome.poll.delayMs);
		}
	} catch (error) {
		if (error.name !== "AbortError" && epoch === state.requestEpoch && worksheetId === state.activeWorksheetId) {
			state.countState = "failed";
			elements.rowCount.textContent = "Count unavailable";
			elements.rowCount.title = error.message;
			actions.showToast(error.message);
		}
	} finally {
		if (state.countController === controller) state.countController = null;
	}
}

// The matching count belongs to one query definition. It is remembered with the
// definition it counted, and shown only while that is still the current one, so
// changing a filter, search, calculated column, worksheet or source can never
// leave a stale number on screen.
export function matchingFiltered() {
	return Boolean(state.search) || state.filters.length > 0 || state.unique === true;
}

// countReadsCalculated says whether the matching rows depend on calculated
// columns: a filter on one, a search that covers one (a search of every column
// does), or unique rows. Otherwise adding or editing one leaves the count as it is.
export function countReadsCalculated({ filters = [], search = "", searchColumns = [], unique = false, calculatedKeys = [] }) {
	if (!calculatedKeys.length) return false;
	const calculated = new Set(calculatedKeys);
	if (unique) return true;
	if (filters.some((filter) => calculated.has(filter.column))) return true;
	return Boolean(search) && (!searchColumns.length || searchColumns.some((key) => calculated.has(key)));
}

function matchingDefinition() {
	const reads = countReadsCalculated({ filters: state.filters, search: state.search, searchColumns: state.searchColumns, unique: state.unique === true, calculatedKeys: state.calculatedColumns.map((column) => column.key) });
	return {
		source: state.source, search: state.search, searchColumns: state.searchColumns.length ? state.searchColumns : undefined, filters: state.filters,
		...(reads ? { calculatedColumns: calculatedColumnSpecs(state.calculatedColumns, state.worksheets) } : {}),
		...(state.unique ? { unique: true, columns: (state.page?.columns || []).map((column) => column.key) } : {}),
	};
}

const matchingKey = () => JSON.stringify(matchingDefinition());

// countedMatches keeps the last few matching counts by their definition, so
// a worksheet shows its count again when you come back to it instead of
// asking Snowflake once more. Refresh forgets them (forgetMatchingCounts).
const countedMatches = new Map();
const countedLimit = 32;

function keepCount(entry) {
	countedMatches.delete(entry.key);
	countedMatches.set(entry.key, entry);
	if (countedMatches.size > countedLimit) countedMatches.delete(countedMatches.keys().next().value);
}

// seenMatches is how far into each definition's rows the grid has read: the
// highest row number seen, and whether more follow it. A count below that is
// wrong whatever the source says, and is never shown.
const seenMatches = new Map();

function noteSeenRows() {
	if (!state.source || !matchingFiltered()) return;
	const key = matchingKey();
	const rows = state.pageRowNumbers?.at(-1) || 0;
	if (!rows || rows < (seenMatches.get(key)?.rows || 0)) return;
	seenMatches.delete(key);
	seenMatches.set(key, { rows, more: Boolean(state.pageSegments.at(-1)?.page?.nextCursor) });
	if (seenMatches.size > countedLimit) seenMatches.delete(seenMatches.keys().next().value);
}

export function forgetMatchingCounts() {
	countedMatches.clear();
	seenMatches.clear();
	lookedUp = "";
}

export function currentMatching() {
	const key = matchingKey();
	const held = state.matchingCount?.key === key ? state.matchingCount : countedMatches.get(key) || { status: "idle", rows: null };
	const seen = held.status === "ready" ? seenMatches.get(key) : null;
	if (seen && (held.rows < seen.rows || (held.rows === seen.rows && seen.more))) return { key, status: "outnumbered", rows: null, seen: seen.rows };
	return held;
}

// matchingText is how many rows match, in words, or "" while that is not known.
export function matchingText() {
	const { status, rows } = currentMatching();
	if (!matchingFiltered() || status !== "ready" || !Number.isFinite(rows)) return "";
	const what = state.unique ? "unique" : "matching";
	return `${number.format(rows)} ${what} ${rows === 1 ? "row" : "rows"}`;
}

// spokenMatching is matchingText for the announcement after a search or a
// filter: a count nobody has made yet is said too, with the command that
// makes it. One about to run by itself is spoken when it is there.
export function spokenMatching() {
	if (!matchingFiltered() || state.unique || currentMatching().status !== "idle" || agreedLargeScan(countingRead)) return matchingText();
	return "matching rows not counted; Count matching rows in the commands counts them";
}

// noteKnownMatching keeps an exact count of the rows that match definition
// `key` (matchingKey() when it was asked) that another answer already gave:
// the column profile's row count, or a result read to its last row. The tile
// shows it, with where it came from, rather than Not counted, at no cost. A
// count held or under way is left alone.
export function noteKnownMatching(key, rows, basis) {
	if (!Number.isFinite(rows) || rows < 0 || state.unique) return;
	const current = key === matchingKey();
	const held = current ? currentMatching() : countedMatches.get(key);
	if (held && !["idle", "failed", "outnumbered"].includes(held.status)) return;
	const entry = { key, status: "ready", rows, basis };
	keepCount(entry);
	if (!current) return;
	state.matchingCount = entry;
	renderMatchingCount();
	renderPagination();
}

// noteLoadedEnd notes the matching count when the rows on screen reach the
// end of the result: its last row's number is then the count.
export function noteLoadedEnd() {
	noteSeenRows();
	if (!state.source || !matchingFiltered() || state.unique) return;
	const last = state.pageSegments.at(-1);
	if (!last?.page || last.page.nextCursor) return;
	const lastRow = state.pageRowNumbers?.at(-1) || 0;
	// An empty first page with nowhere to go: nothing matches.
	const rows = lastRow || (state.pageSegments.length === 1 && last.pageIndex === 1 && !last.page.rows?.length ? 0 : null);
	if (rows !== null) noteKnownMatching(matchingKey(), rows, "every matching row is loaded");
}

export const currentMatchingKey = () => matchingKey();

export function renderMatchingCount() {
	const remembered = state.matchingCount;
	if (remembered && remembered.key !== matchingKey()) {
		// The definition moved on: stop counting the old one and forget it.
		state.matchingController?.abort();
		state.matchingController = null;
		state.matchingCount = countedMatches.get(matchingKey()) || null;
	}
	const current = currentMatching();
	const display = matchingDisplay({
		filtered: matchingFiltered() && Boolean(state.source), status: current.status, rows: current.rows, seen: current.seen,
		tableRows: state.exactCount, cached: current.cached, elapsedMs: current.elapsedMs, error: current.error, unique: state.unique === true, basis: current.basis,
	});
	if (elements.matchingLabel) elements.matchingLabel.textContent = state.unique ? "Unique rows" : "Matching rows";
	elements.matchingMetric.hidden = !display.visible;
	elements.datasetMetrics.classList.toggle("with-matching", display.visible);
	if (!display.visible) return;
	if (current.status === "idle") lookUpCountedMatches();
	elements.matchingCount.textContent = display.text;
	elements.matchingCount.title = display.title;
	elements.matchingDetail.textContent = display.detail;
	elements.matchingCountButton.textContent = display.button;
	elements.matchingCountButton.title = display.buttonTitle || "";
	setUnavailable(elements.matchingCountButton, display.buttonDisabled ? "Counting in Snowflake…" : "");
}

// stopMatchingCount stops a running count: the request is dropped, so the
// server cancels its Snowflake query, and the tile goes back to Not counted.
export function stopMatchingCount() {
	if (currentMatching().status !== "counting") return false;
	state.matchingController?.abort();
	state.matchingController = null;
	state.matchingCount = null;
	renderMatchingCount();
	actions.showToast("Count stopped");
	return true;
}

// countOrStop is the tile's button: Count matches, or Stop while counting.
// A count already shown is Recount: it asks Snowflake again, not a cache.
export function countOrStop() {
	if (stopMatchingCount()) return;
	const fresh = ["ready", "outnumbered"].includes(currentMatching().status);
	whenAgreedToCount(() => loadMatchingCount({ fresh }));
}

// whenAgreedToCount runs a count of the matching rows, asking first on a very
// large table, as every read of the whole table for an answer does. Unique
// rows that are all loaded are counted from the page, with nothing to ask.
export function whenAgreedToCount(count) {
	const question = state.unique && currentResultSize()?.exact ? null : largeScanQuestion(countingRead);
	if (!question) return count();
	const key = matchingKey();
	return askLargeScan(question).then((agreed) => (agreed && key === matchingKey() ? count() : undefined));
}

// lookUpCountedMatches shows a count this server already holds for the current
// search and filters, as after a reload: it asks the server's cache only, never
// Snowflake, once for each definition. When there is none, the rows are counted
// if counts of this very large table were already agreed to.
let lookedUp = "";
function lookUpCountedMatches() {
	if (!state.source || !matchingFiltered() || state.unique) return;
	const key = matchingKey();
	if (lookedUp === key) return;
	lookedUp = key;
	api("/api/v1/matching-count", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ...matchingDefinition(), cachedOnly: true }),
		fallbackMessage: "Matching count failed",
	}).then((result) => {
		if (key !== matchingKey() || currentMatching().status !== "idle") return;
		if (result?.found !== true) {
			// Counts agreed to for this table run for the next filter too.
			if (agreedLargeScan(countingRead)) loadMatchingCount();
			return;
		}
		state.matchingCount = { key, status: "ready", rows: result.rows, cached: true, elapsedMs: result.elapsedMs };
		keepCount(state.matchingCount);
		renderMatchingCount();
		renderPagination();
		announce(matchingText());
	}, () => {});
}

// loadMatchingCount asks Snowflake how many rows the current search and
// filters select. It runs on request, because it scans the table, or by itself
// once counts of the table were agreed to.
export async function loadMatchingCount({ fresh = false } = {}) {
	if (!state.source || !matchingFiltered()) return;
	state.matchingController?.abort();
	const controller = new AbortController();
	state.matchingController = controller;
	const key = matchingKey();
	state.matchingCount = { key, status: "counting", rows: null };
	renderMatchingCount();
	try {
		const result = state.unique ? await countUniqueRows(controller.signal) : await api("/api/v1/matching-count", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(fresh ? { ...matchingDefinition(), fresh: true } : matchingDefinition()),
			signal: controller.signal,
			fallbackMessage: "Matching count failed",
		});
		if (controller.signal.aborted || key !== matchingKey()) return;
		state.matchingCount = { key, status: "ready", rows: result.rows, cached: Boolean(result.cached), elapsedMs: result.elapsedMs };
		keepCount(state.matchingCount);
		renderPagination();
		announce(matchingText());
	} catch (error) {
		if (error.name === "AbortError" || key !== matchingKey()) return;
		state.matchingCount = { key, status: "failed", rows: null, error: error.message };
		actions.showToast(error.message);
	} finally {
		if (state.matchingController === controller) state.matchingController = null;
		renderMatchingCount();
	}
}

// countUniqueRows counts the combinations a unique-rows view shows, as the
// row count of the session's totals: the session reads the grouped rows.
async function countUniqueRows(signal) {
	const started = performance.now();
	const loaded = currentResultSize();
	if (loaded?.exact) return { rows: loaded.rows, cached: false, elapsedMs: 0 };
	const first = state.page?.columns?.[0]?.key;
	const totals = first ? await columnTotals([first], signal) : null;
	if (signal.aborted || totals === undefined) throw new DOMException("Aborted", "AbortError");
	if (!totals || totals.unavailable) throw new Error("Unique rows can't be counted here; scroll to the end to see them all");
	return { rows: totals.rows, cached: false, elapsedMs: Math.round(performance.now() - started) };
}

// currentResultSize is how many rows the result on screen has, or null.
export function currentResultSize() {
	const matching = currentMatching();
	return resultSize({
		filtered: matchingFiltered(), matching: matching.status === "ready" ? matching.rows : null,
		exactCount: state.exactCount, approximateRows: state.page?.approximateRows,
		lastRow: state.pageRowNumbers?.at(-1) || 0, more: Boolean(state.pageSegments.at(-1)?.page.nextCursor),
	});
}

export function renderPagination() {
	// A pivot has its own footer, drawn with it.
	if (!state.page || state.pivotResult) {
		renderScrollRail(null);
		return;
	}
	// A pivot not built yet says so, not where its unseen rows are; nor does a
	// pivot worksheet with no fields chosen show the last worksheet's rows.
	const pivotSheet = Boolean(activeConnectedTable()?.pivotSheet);
	if (isPivotActive(state.pivot) || pivotSheet) {
		renderScrollRail(null);
		elements.visibleRows.textContent = state.pivotController ? "Building the pivot…" : isPivotActive(state.pivot) ? "Pivot not built" : "No pivot fields yet";
		setUnavailable(elements.previous, "A pivot table is one page");
		setUnavailable(elements.next, "A pivot table is one page");
		return;
	}
	// Rows that could not be read have no place to show: the ones behind the
	// message are the view before.
	if (state.connectedTableError) {
		elements.visibleRows.textContent = "Rows not loaded";
		return;
	}
	const size = currentResultSize();
	renderScrollRail(size);
	if (size?.exact) noteRunRows(size.rows);
	// The row count arrives later than the rows; the grid's size follows it.
	elements.grid.setAttribute?.("aria-rowcount", size?.exact ? String(size.rows + 1) : "-1");
	const rowCount = state.page.rows.length;
	const firstVisible = visibleRowIndex({ scrollTop: elements.grid.scrollTop, rowCount, headerHeight: virtualHeaderHeight, rowHeight: virtualRowHeight });
	const visibleCapacity = Math.max(1, Math.ceil((elements.grid.clientHeight - virtualHeaderHeight) / virtualRowHeight));
	const lastVisible = Math.min(rowCount - 1, firstVisible + visibleCapacity - 1);
	const rowStart = rowCount ? rowNumberFor(state, firstVisible) : 0;
	const rowEnd = rowStart ? rowNumberFor(state, lastVisible) : 0;
	const status = pageStatus({
		pageIndex: state.pageIndex,
		pageSize: state.pageSize,
		exactCount: state.exactCount,
		approximateRows: state.page.approximateRows,
		unfiltered: !matchingFiltered(),
		// With every row loaded, the loaded rows are the count.
		matchingRows: currentMatching().status === "ready" ? currentMatching().rows : size?.exact ? size.rows : null,
		lastRow: rowEnd,
	});
	// A blank sheet is all on one page: its rows are named, not paged.
	elements.visibleRows.textContent = isBlankSheetSource(state.source) ? `Rows ${number.format(rowStart)}–${number.format(rowEnd)} of ${number.format(rowCount)}` : rowRangeText(rowStart, rowEnd, status);
	const lastSegment = state.pageSegments.at(-1);
	setUnavailable(elements.previous, state.pageIndex <= 1 ? "This is the first page" : "");
	setUnavailable(elements.next, !lastSegment ? "No rows are loaded yet" : state.pageIndex >= lastSegment.pageIndex && !lastSegment.page.nextCursor ? "This is the last page" : "");
}
