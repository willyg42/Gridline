// Copying a selection that runs past the loaded rows. The grid keeps only the
// rows near the view, so a copy reads the others first, page after page as
// scrolling does, and holds them only until the copy is made. How much one
// copy takes is limited, so the browser never holds a whole table.
import { state } from "./state.js";
import { number } from "./format.js";
import { pageCacheKey, composeRollingPage } from "./paging.js";
import { createRequestContext, getPageAtRow, readPageForCopy } from "./page-loading.js";
import { currentResultSize } from "./row-count.js";
import { recordCopy } from "./run-history.js";
import { placeSelection, rowSpan, selectionEnds } from "./selection.js";
import { missingRows, selectionBounds, selectionLinedUp, severalAreas } from "./grid-selection.js";

export const maximumCopyRows = 10_000;
export const maximumCopyCells = 100_000;

export const copyLimitText = `Copy takes up to ${number.format(maximumCopyRows)} rows and ${number.format(maximumCopyCells)} cells at once; filter to fewer rows, or use File › Export all rows`;

// rowsToCopy is the rows of the result a copy covers, { from, to }, when some
// of them are not loaded, else null. `to` is null for whole columns of a
// result whose size is not known.
export function rowsToCopy() {
	const { mode } = state.selection;
	if (mode === "columns" || mode === "all") {
		if (!state.page.nextCursor && !state.page.previousCursor) return null;
		const size = currentResultSize();
		return { from: 1, to: size?.exact ? size.rows : null, whole: true };
	}
	// Areas are read from the first of their rows to the last.
	const span = severalAreas() ? missingRows() : rowSpan(state.selection);
	return span ? { from: span.from, to: span.to, whole: false } : null;
}

// copyFits says whether one copy may take these rows of the selected columns.
export function copyFits({ from, to }) {
	if (to === null) return false;
	const { startColumn, endColumn } = selectionBounds();
	const rows = to - from + 1;
	const columns = severalAreas() ? selectionLinedUp().columns.length : endColumn - startColumn + 1;
	return rows <= maximumCopyRows && rows * columns <= maximumCopyCells;
}

// readRowsToCopy reads the pages that hold the rows from and to and returns
// them as one page with each row's number. A page already loaded or visited is
// read the way it was then, so its rows keep their identities, which typed
// values are held under. `progress` hears how many rows are read. The pages
// Snowflake read are one entry in Query history, also of a copy that stopped.
export async function readRowsToCopy(rows, signal, progress = () => {}) {
	const reads = [];
	const sheet = state.activeWorksheetId;
	// Another sheet's history is not the place for it.
	const record = (outcome) => { if (state.activeWorksheetId === sheet) recordCopy(rows.to - rows.from + 1, reads, outcome); };
	try {
		const read = await readPagesToCopy(rows, signal, progress, reads);
		record();
		return read;
	} catch (error) {
		record(signal.aborted ? { cancelled: true } : { failed: error.message });
		throw error;
	}
}

async function readPagesToCopy({ from, to }, signal, progress, reads) {
	const context = createRequestContext();
	const { pageSize, page: shown } = state;
	const loaded = new Map(state.pageSegments.map((segment) => [segment.pageIndex, segment.page]));
	const cursors = new Map(state.cursorHistory);
	const pageOf = (row) => Math.floor((row - 1) / pageSize) + 1;
	const segments = [];
	let previous = null;
	for (let pageIndex = pageOf(from); pageIndex <= pageOf(to); pageIndex += 1) {
		let page = loaded.get(pageIndex);
		if (!page) {
			// The rows end before the selection does.
			if (previous && !previous.nextCursor) break;
			const cursor = cursors.get(pageIndex) ?? previous?.nextCursor;
			const first = (pageIndex - 1) * pageSize + 1;
			page = cursor === undefined ? await getPageAtRow(first, signal, context) : await readPageForCopy(cursor, pageCacheKey(cursor, context.query), signal, context, reads);
			if (cursor === undefined) reads.push(page);
			if (signal.aborted) throw new DOMException("Aborted", "AbortError");
			if (context.epoch !== state.requestEpoch) throw new Error("the sheet changed while its rows were read");
			if (cursor === undefined && page.startRow && page.startRow !== first) break;
		}
		segments.push({ pageIndex, page });
		previous = page;
		progress(Math.min(to, pageIndex * pageSize) - from + 1);
	}
	if (!segments.some((segment) => segment.page.rows.length)) throw new Error("the selected rows could not be read");
	return composeRollingPage({ segments, pageSize, latestPage: shown, columns: shown.columns, availableColumns: shown.availableColumns, cursorForPage: () => "" });
}

// selectionToRead is the selection as it stands now, for withRows: with several
// areas the last one is put on the rows read, wherever they begin.
export function selectionToRead() {
	const selection = structuredClone(state.selection);
	if (!severalAreas()) return () => selection;
	const ends = selectionEnds(selection, state.pageRowNumbers);
	return (rowNumbers) => placeSelection(selection, ends, rowNumbers);
}

// withRows runs `work` with these rows in place of the loaded ones, so a copy
// reads values, typed cells, formulas and formats exactly as it does from the
// grid. Nothing is drawn meanwhile: it does not wait for anything.
export function withRows({ page, rowNumbers }, selection, work) {
	const { page: shown, pageRowNumbers, selection: selected, formulaValueCache, calculatedColumnCache } = state;
	Object.assign(state, { page, pageRowNumbers: rowNumbers, selection, formulaValueCache: new Map(), calculatedColumnCache: new Map() });
	try {
		return work();
	} finally {
		Object.assign(state, { page: shown, pageRowNumbers, selection: selected, formulaValueCache, calculatedColumnCache });
	}
}

// writeWhenReady gives the clipboard a copy that is still being worked out,
// which keeps this key press's permission to write. It resolves true once
// written, and false where the browser does not allow it.
export function writeWhenReady(copy) {
	const { clipboard } = globalThis.navigator || {};
	if (!clipboard?.write || typeof globalThis.ClipboardItem !== "function") return Promise.resolve(false);
	const part = (type, textOf) => {
		const blob = copy.then((ready) => new Blob([textOf(ready)], { type }));
		// A cancelled copy is reported once, by whoever started it.
		blob.catch(() => {});
		return blob;
	};
	try {
		return clipboard.write([new ClipboardItem({ "text/plain": part("text/plain", (ready) => ready.text), "text/html": part("text/html", (ready) => ready.html) })]).then(() => true, () => false);
	} catch {
		return Promise.resolve(false);
	}
}
