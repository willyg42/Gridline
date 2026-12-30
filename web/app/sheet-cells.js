// Cells of another worksheet's table: ='Orders'!C3 and 'Orders'!C3:C20 give
// what that worksheet's table holds there, in its own sort and visible columns,
// with the values and formulas typed over it, whether or not it is open. As in
// a spreadsheet, a filter or search only hides rows there, so an address means
// the same with or without one: rows are read as if unfiltered. A formula that
// names its own worksheet reads what that sheet shows. Its rows come from the pages it already holds, or else from the
// pages it would read to show them, asked through that worksheet's own query
// session and shared between formulas. What is kept is bounded, is asked for
// a few pages at a time, and is dropped when nothing on screen reads it.
//
// While a page is on its way a formula is #BUSY!; rows far down a very large
// table are asked about first, as other costly reads are (#BLOCKED! when that
// was declined). Rows past the end of the data are empty.
import { listHooks } from "./list-hooks.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { connectedTableForWorksheet, evaluateFormulaExpression, parseCellReference } from "./globals.js";
import { findName } from "./defined-names.js";
import { indexToLetters, relabelFormula, relabelSheetColumns } from "./formula-columns.js";
import { normalizeReference } from "./formula-refs.js";
import { editScopeHash, isPlaceId, pageReadAs, queryScopeHash } from "./paging.js";
import { sharedRestrictions } from "./restricted-columns.js";
import { askWhenIdle } from "./scan-guard.js";
import { describedColumns } from "./described-columns.js";
import { describedSource } from "./freshness.js";
import { missingColumn, sheetError, withReasons } from "./sheet-errors.js";
import { findWorksheet, isPivotWorksheet } from "./sheet-references.js";
import { pivotColumnTypes, pivotDataOf } from "./pivot-values.js";
import { formulaQuestionsChanged, mayNotAsk, registerFormulaQuestions, stoppedError, whileWorkingOut } from "./formula-stop.js";
import { questionHooks } from "./warehouse-questions.js";
import { everyRowResolvers } from "./every-row.js";
import { hidesSmallGroups, labelIn, liveTable, otherSheetConditional, otherSheetLookup, refuseRows, readFrom, scanFacts, sheetClient, sheetQuery, sheetScanQuestion, visibleColumnKeys } from "./sheet-totals.js";
import { hiddenReadKeys, withHiddenReads } from "./hidden-reads.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { shownThenNote } from "./shown-then.js";
import { asShown, asWritten, inSubtotal, isSubtotal } from "./subtotal.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";

const settleMs = 30;
const releaseMs = 500;
const maximumRequests = 4;
// How many rows are kept for formulas, and how many one of them reads cell by cell.
export const maximumKeptRows = 20_000;
export const maximumRangeRows = 5_000;
const maximumRangeCells = 20_000;
// An aggregate over more pages than this is totalled in Snowflake instead.
const totalledPages = 5;
// Opening a worksheet reads its first rows; a row this far down costs more.
const deepRow = 100_000;
const action = "Reading rows far down another worksheet";
const numericTypes = new Set(["number", "currency", "percent"]);
const countText = (value) => value.toLocaleString("en-US");

const entries = new Map(); // view and page number -> { status, page, pass, … }
const declined = new Set();
const swept = new Set();
let views = new Map(); // what each worksheet shows, worked out once a render
let values = new Map(); // formulas typed on other worksheets, likewise
let forgetQueued = false;
let running = 0;
let pass = 0;
let pumpTimer = 0;
let rerenderTimer = 0;
let sweepTimer = 0;
let asking = false;
let notes = null;

const busy = (name) => sheetError("#BUSY!", { summary: `is reading rows of ${name}.`, detail: "The cell fills in when they arrive." });

// noting runs a formula and gives its result with what there is to say of the
// cells it read: that the row at an address can change, or is past the end.
export function noting(run) {
	const outer = notes;
	notes = new Set();
	try {
		const result = run();
		return { result, notes: [...notes] };
	} finally {
		if (outer) for (const note of notes) outer.add(note);
		notes = outer;
	}
}

// addNotes adds what was said of cells already read, by a formula whose value
// is kept, to the notes of the one reading it.
export function addNotes(list) {
	for (const note of list || []) notes?.add(note);
}

// tableOf is a worksheet's table when its cells can be read from here.
function tableOf(worksheet) {
	const table = worksheet && !isPivotWorksheet(worksheet) ? connectedTableForWorksheet(worksheet) : null;
	return table?.source && !isBlankSheetSource(table.source) ? liveTable(worksheet) : null;
}

// shownKeys are the columns a worksheet shows, A first, never one restricted
// on any sheet of its table; [] until known.
export function shownKeys(table) {
	const keys = [...visibleColumnKeys(table)];
	const drawn = table.runtime?.page?.columns?.length;
	if (!drawn && keys.length && (table.runtime || table.view)?.unique && !keys.includes(uniqueRowsColumn)) keys.push(uniqueRowsColumn);
	const restricted = sharedRestrictions(state.worksheets, table.source);
	const columns = keys.filter((key) => !restricted.has(key));
	// A hidden column a formula reads takes a letter after those shown.
	return withHiddenReads(table, columns);
}

// viewKeys are a view's columns, A first. A formula that keeps unique rows
// reads their count though the sheet may show every row again.
function viewKeys(table, everyRow) {
	const keys = shownKeys(table).filter((key) => !everyRow || everyRow.unique || key !== uniqueRowsColumn);
	return everyRow?.unique && keys.length && !keys.includes(uniqueRowsColumn) ? [...keys, uniqueRowsColumn] : keys;
}

// viewOf is a worksheet's rows as they are read: its query, its columns and the
// pages of it already held by its grid. `unfiltered` leaves out what its search,
// filters and unique rows hide, as every read from another worksheet does, but
// for one that keeps what they were (shown-then.js), given in its place.
function viewOf(worksheet, unfiltered = false) {
	const table = tableOf(worksheet);
	const shown = table.runtime || table.view || {};
	const everyRow = typeof unfiltered === "object" ? unfiltered : unfiltered && Boolean(shown.search || shown.filters?.length || shown.unique);
	const memo = everyRow ? `${worksheet.id}\u001f${JSON.stringify(everyRow)}` : worksheet.id;
	const known = views.get(memo);
	if (known) return known;
	const query = sheetQuery(table, state.worksheets, everyRow);
	const readAs = pageReadAs(query, table);
	const view = {
		id: worksheet.id, name: worksheet.name, worksheet, everyRow, table, query, size: query.pageSize,
		keys: viewKeys(table, everyRow),
		key: JSON.stringify([table.connection || "", table.asOf || "", query]),
		scope: editScopeHash(query), legacyScope: queryScopeHash(query),
		ordered: Boolean(query.sort || query.thenBy.length || query.search || query.filters.length || query.unique),
		held: new Map(), end: null, rowsById: null,
	};
	const calculated = query.calculatedColumns.length > 0;
	const lateColumns = hiddenReadKeys(table, visibleColumnKeys(table)).filter((key) => query.columns.includes(key) && !key.startsWith("__calculated__"));
	for (const { pageIndex, page } of table.runtime?.pageSegments || []) {
		if (page?.readAs?.rows !== readAs.rows || (calculated && page.readAs.calculated !== readAs.calculated)) continue;
		// A page read before a column was hidden and then read by a formula may lack it.
		if (page.rows.length && lateColumns.some((key) => !Object.prototype.hasOwnProperty.call(page.rows[0], key))) continue;
		view.held.set(pageIndex, page);
		noteEnd(view, pageIndex, page);
	}
	for (const entry of entries.values()) if (entry.view.key === view.key && entry.status === "ready") noteEnd(view, entry.index, entry.page);
	if (!view.keys.length) {
		const first = pageFor(view, 1);
		if (!first) throw busy(view.name);
		const restricted = sharedRestrictions(state.worksheets, table.source);
		view.keys = first.columns.map((column) => column.key).filter((key) => !restricted.has(key));
	}
	views.set(memo, view);
	forgetSoon();
	return view;
}

function noteEnd(view, index, page) {
	if (page.nextCursor) return;
	const end = (index - 1) * view.size + page.rows.length;
	view.end = view.end === null ? end : Math.min(view.end, end);
}

// Views and values hold for one render: anything may change after it.
function forgetSoon() {
	if (forgetQueued) return;
	forgetQueued = true;
	queueMicrotask(() => { forgetQueued = false; forgetViews(); });
}

function forgetViews() {
	views = new Map();
	values = new Map();
}

const noRows = { rows: [], rowIds: [], columns: [], nextCursor: "" };

// pageFor is one page of a worksheet's rows, or null while it is on its way.
function pageFor(view, index) {
	const held = view.held.get(index);
	if (held) return held;
	if (view.end !== null && (index - 1) * view.size >= view.end) return noRows;
	const key = `${view.key}\u001f${index}`;
	const entry = entries.get(key);
	if (entry) {
		entry.pass = pass;
		entries.delete(key);
		entries.set(key, entry);
		if (entry.status === "failed") throw sheetError("#REF!", { summary: `could not read ${view.name}: ${entry.error}`, detail: "Press F2 then Enter to read it again, or open that worksheet." });
		return entry.status === "ready" ? entry.page : null;
	}
	if (mayNotAsk()) throw stoppedError();
	if (!mayRead(view, (index - 1) * view.size)) return null;
	if (!makeRoom(view.size)) {
		sweepFor(key);
		throw sheetError("#REF!", { summary: `reads rows of ${view.name}, and the formulas on screen already read ${countText(maximumKeptRows)} rows of other worksheets, the most kept at once.`, detail: "Use whole columns in SUMIFS or COUNTIFS, or point the formulas at fewer rows." });
	}
	entries.set(key, { key, view, index, pass, status: "waiting", rows: view.size, tries: 0 });
	formulaQuestionsChanged();
	pumpSoon();
	return null;
}

// mayRead says whether a page starting after `offset` rows may be read: a
// shallow one always, as opening the worksheet reads it. A very deep one of a
// very large table is asked about; false while it is.
function mayRead(view, offset) {
	if (offset < deepRow) return true;
	const refusal = () => sheetError("#BLOCKED!", { summary: `needs rows far down ${view.name}, which was not agreed to.`, detail: "On a table this large, Snowflake reads every row before them, which uses warehouse credits.", action: "To read them, press F2 then Enter, and choose Continue." });
	if (declined.has(view.table.source)) throw refusal();
	// In no order, Snowflake stops at the row; to sort or match it reads them all.
	const facts = scanFacts(view.table, view.everyRow);
	const question = sheetScanQuestion(view.ordered ? facts : { ...facts, rows: offset }, action, rerender);
	if (!question) return true;
	if (question === "waiting") return false;
	if (!asking) {
		asking = true;
		queueMicrotask(() => askWhenIdle(question)
			.then((agreed) => { if (!agreed) declined.add(view.table.source); })
			.finally(() => { asking = false; rerender(); }));
	}
	return false;
}

// makeRoom drops the pages least lately read by nothing on screen until
// `rows` more fit; false when what is on screen needs them all.
function makeRoom(rows) {
	let kept = [...entries.values()].reduce((total, entry) => total + entry.rows, 0);
	for (const entry of [...entries.values()]) {
		if (kept + rows <= maximumKeptRows) break;
		if (entry.pass >= pass - 1 || entry.status === "loading") continue;
		entries.delete(entry.key);
		swept.clear();
		kept -= entry.rows;
	}
	return kept + rows <= maximumKeptRows;
}

// sweepFor draws the formulas on screen again, twice, so pages only read by
// ones scrolled away are seen to be unused: once for each page refused.
function sweepFor(key) {
	if (swept.has(key)) return;
	swept.add(key);
	clearTimeout(sweepTimer);
	sweepTimer = setTimeout(() => { rerender(); rerender(); }, settleMs);
}

function pumpSoon() {
	clearTimeout(pumpTimer);
	pumpTimer = setTimeout(pump, settleMs);
}

function pump() {
	for (const entry of entries.values()) {
		if (running >= maximumRequests) return;
		if (entry.status === "waiting") read(entry);
	}
}

async function read(entry) {
	const { view, index } = entry;
	const first = (index - 1) * view.size + 1;
	entry.status = "loading";
	entry.controller = new AbortController();
	running += 1;
	try {
		const client = sheetClient(view.id, view.everyRow);
		const { signal } = entry.controller;
		const page = await (index === 1 ? client.page(view.query, "", signal, 0) : client.pageAtRow(view.query, first, signal, 0));
		// One entry in Query history, however many pages the formulas read.
		questionHooks.onQuestion?.({ question: "Rows read by formulas", elapsedMs: page.elapsedMs, queryId: page.queryId || "", gathered: true, pages: 1, of: readFrom(view.id, view.everyRow) });
		// Asked for a row past the end, the last page may come back instead.
		const past = index > 1 && (!page.rows.length || (page.startRow && page.startRow !== first));
		entry.page = past ? noRows : { rows: page.rows, rowIds: page.rowIds, columns: page.columns, nextCursor: page.nextCursor || "", approximateRows: page.approximateRows };
		entry.rows = entry.page.rows.length;
		entry.status = "ready";
	} catch (error) {
		// Another formula's cancelled read may have taken the shared session with it.
		if (error.name === "AbortError" && !entry.controller.signal.aborted && entry.tries < 2) {
			entry.tries += 1;
			entry.status = "waiting";
		} else {
			entry.status = "failed";
			entry.rows = 0;
			entry.error = /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;
		}
	} finally {
		running -= 1;
		pumpSoon();
		formulaQuestionsChanged();
		if (entries.get(entry.key) === entry && entry.status !== "waiting") {
			clearTimeout(rerenderTimer);
			rerenderTimer = setTimeout(rerender, 0);
		}
	}
}

function rerender() {
	pass += 1;
	forgetViews();
	state.formulaValueCache?.clear();
	actions.renderVirtualRows?.(true);
}

const onTheirWay = () => [...entries.values()].filter((entry) => ["waiting", "loading"].includes(entry.status));

// releaseSheetCells follows an edit, or a change of worksheet or view: reads
// under way that no formula on screen asks for again soon are cancelled.
export function releaseSheetCells() {
	forgetViews();
	if (!onTheirWay().length) return;
	pass += 1;
	const now = pass;
	setTimeout(() => {
		dropReads((entry) => entry.pass < now);
	}, releaseMs);
}

// dropReads gives up the reads on their way that `which` picks.
function dropReads(which = () => true) {
	for (const entry of onTheirWay().filter(which)) {
		entries.delete(entry.key);
		entry.controller?.abort();
	}
	formulaQuestionsChanged();
}

registerFormulaQuestions({ count: () => onTheirWay().length, stop: () => { dropReads(); forgetViews(); } });

// allowSheetCellReads lets a formula typed in again ask once more for rows
// that were declined or could not be read; true when there were any.
export function allowSheetCellReads() {
	const failed = [...entries.values()].filter((entry) => entry.status === "failed");
	for (const entry of failed) entries.delete(entry.key);
	const again = declined.size > 0 || failed.length > 0;
	declined.clear();
	swept.clear();
	if (again) forgetViews();
	return again;
}

// forgetSheetCells drops every row kept, for a refresh or another connection.
export function forgetSheetCells() {
	for (const timer of [pumpTimer, rerenderTimer, sweepTimer]) clearTimeout(timer);
	const dropped = [...entries.values()];
	entries.clear();
	for (const entry of dropped) entry.controller?.abort();
	declined.clear();
	swept.clear();
	forgetViews();
}

// identitiesOf are the names a row's typed values may be kept under, the
// current one first (see cell-values.js).
function identitiesOf(view, page, at, row) {
	const raw = page.rowIds?.[at] || `position:${row}`;
	return isPlaceId(raw) ? [`view:${view.scope}\u001e${raw}`, raw, String(row), `view:${view.legacyScope}\u001e${raw}`] : [raw];
}

function typedAt(store, identities, key) {
	for (const identity of identities) {
		const stored = `${identity}\u001f${key}`;
		if (Object.prototype.hasOwnProperty.call(store || {}, stored)) return { value: store[stored] };
	}
	return null;
}

// numberFrom reads a number column's text ("2593.00") as the number it is,
// unless that would lose digits.
function numberFrom(value, type) {
	if (typeof value !== "string" || !numericTypes.has(type) || !/^-?\d+(\.\d+)?$/.test(value)) return value;
	return value.replace(/^-?0*|\.|0+$/g, "").length <= 15 ? Number(value) : value;
}

const typeOf = (view, page, key) => [page.columns, view.table.runtime?.page?.columns, view.table.runtime?.availableColumns].map((columns) => (columns || []).find((column) => column.key === key)).find(Boolean)?.type || "";

function cellAt(view, row, key, stack, reader) {
	const index = Math.floor((row - 1) / view.size) + 1;
	const page = pageFor(view, index);
	if (!page) throw busy(view.name);
	const at = (row - 1) % view.size;
	if (at >= page.rows.length) {
		if (view.end !== null) notes?.add(`Row ${countText(row)} is past the last row of ${view.name} (${countText(view.end)})`);
		return "";
	}
	const identities = identitiesOf(view, page, at, row);
	if (!view.ordered && isPlaceId(page.rowIds?.[at] || "position:")) notes?.add(`The row at an address of ${view.name} can change: it has no sort and its table has no row key. Sort it to keep its rows in place`);
	const { runtime, formulas, values: typedValues } = view.table;
	const formula = typedAt(runtime?.formulas || formulas, identities, key);
	if (formula) {
		if (inSubtotal() && isSubtotal(formula.value?.expression ?? formula.value)) return "";
		return formulaValue(view, formula.value, `${identities[0]}\u001f${key}`, stack, reader, row);
	}
	const typed = typedAt(runtime?.values || typedValues, identities, key);
	if (typed) return typed.value;
	const shown = page.rows[at];
	if (!Object.prototype.hasOwnProperty.call(shown, key)) throw sheetError("#REF!", { summary: `reads a column of ${view.name} that was not read with its rows.`, detail: "Open that worksheet to read it again." });
	return numberFrom(shown[key], typeOf(view, page, key));
}

// addressOf is a reference's column key and row on a worksheet.
function addressOf(view, reference) {
	const { column, globalRow } = parseCellReference(reference);
	if (column < 0 || globalRow < 1) throw new Error("#REF!");
	const key = view.keys[column];
	if (key === undefined) throw missingColumn(view.name, reference, view.keys, labelIn(view.table, sheetColumnsShown(view.name) || []));
	return { key, column, row: globalRow };
}

// boundCell is the cell a formula typed on that worksheet was pinned to: the
// row itself, wherever the sort has put it.
function boundCell(view, binding, reference, stack, reader) {
	const lost = () => sheetError("#REF!", { summary: `reads a formula on ${view.name} that points at a row not found there now.`, detail: "Open that worksheet to see it, or type its formula again." });
	if (!view.keys.includes(binding.columnKey)) throw lost();
	const place = String(binding.rowId).match(/^(?:view:([^\u001e]*)\u001e)?(offset|position):(\d+)$/);
	if (place) {
		if (place[1] !== undefined && place[1] !== view.scope && place[1] !== view.legacyScope) throw lost();
		return cellAt(view, Number(place[3]) + (place[2] === "offset" ? 1 : 0), binding.columnKey, stack, reader);
	}
	const { row } = addressOf(view, reference);
	let found = rowOf(view, binding.rowId);
	if (found === undefined) {
		if (!pageFor(view, Math.floor((row - 1) / view.size) + 1)) throw busy(view.name);
		found = rowOf(view, binding.rowId);
	}
	if (found === undefined) throw lost();
	return cellAt(view, found, binding.columnKey, stack, reader);
}

function rowOf(view, id) {
	if (!view.rowsById) {
		view.rowsById = new Map();
		const add = (index, page) => (page.rowIds || []).forEach((rowId, at) => view.rowsById.set(rowId, (index - 1) * view.size + at + 1));
		for (const entry of entries.values()) if (entry.view.key === view.key && entry.status === "ready") add(entry.index, entry.page);
		for (const [index, page] of view.held) add(index, page);
	}
	return view.rowsById.get(id);
}

// gather reads several cells, asking for every page they need before it says
// that some are on their way.
function gather(cells) {
	let waiting = null;
	const read = [];
	for (const cell of cells) {
		try {
			read.push(cell());
		} catch (error) {
			if (error.message !== "#BUSY!") throw error;
			waiting = error;
		}
	}
	if (waiting) throw waiting;
	return read;
}

const isWhole = (start, end) => !/\d/.test(start) && !/\d/.test(end);

function tooMany(view, rows) {
	return Object.assign(sheetError("#REF!", {
		summary: `reads ${rows ? `${countText(rows)} rows` : `more than ${countText(maximumRangeRows)} rows`} of ${view.name}; at most ${countText(maximumRangeRows)} (${countText(maximumRangeCells)} cells) are read cell by cell.`,
		detail: `SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, MEDIAN, LARGE, SMALL, STDEV and the like take a longer range, and SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS, MINIFS, XLOOKUP and VLOOKUP whole columns such as '${view.name.replaceAll("'", "''")}'!A:A: Snowflake works those out.`,
	}), { tooMany: true });
}

// pagesReady asks for the pages of rows `from` to `to`, a few at a time, and
// says whether all are here.
function pagesReady(view, from, to) {
	let missing = 0;
	for (let index = Math.floor((from - 1) / view.size) + 1; (index - 1) * view.size < to && missing < maximumRequests; index += 1) {
		if (!pageFor(view, index)) missing += 1;
	}
	return missing === 0;
}

function rangeCells(view, start, end, stack, reader) {
	const [first, last] = [addressOf(view, start), addressOf(view, end)];
	const [top, bottom] = [Math.min(first.row, last.row), Math.max(first.row, last.row)];
	const keys = view.keys.slice(Math.min(first.column, last.column), Math.max(first.column, last.column) + 1);
	const rows = bottom - top + 1;
	if (rows > maximumRangeRows || rows * keys.length > maximumRangeCells) throw tooMany(view, rows);
	if (!pagesReady(view, top, bottom)) throw busy(view.name);
	const cells = [];
	for (let row = top; row <= bottom; row += 1) for (const key of keys) cells.push(() => cellAt(view, row, key, stack, reader));
	return gather(cells);
}

// wholeCells are whole columns read cell by cell, for what only the cells
// can answer (a lookup), while the worksheet has few enough rows.
function wholeCells(view, start, end, stack, reader) {
	const [from, to] = [start, end].map((letters) => letters.replaceAll("$", "").toUpperCase());
	for (const letters of [from, to]) addressOf(view, `${letters}1`);
	while (view.end === null) {
		const first = pageFor(view, 1);
		if (!first) throw busy(view.name);
		if (view.end !== null) break;
		const known = view.query.search || view.query.filters.length || view.query.unique ? null : view.table.runtime?.exactCount ?? first.approximateRows ?? null;
		if (known > maximumRangeRows) throw tooMany(view, known);
		if (!pagesReady(view, 1, maximumRangeRows)) throw busy(view.name);
		if (view.end === null) throw tooMany(view);
	}
	// A search that finds no row leaves no cells, not one empty one.
	return view.end === 0 ? [] : rangeCells(view, `${from}1`, `${to}${view.end}`, stack, reader);
}

// lookupCells are whole columns' cells for a lookup, or null when there are too
// many rows to read: Snowflake then looks in them all. One known to have more
// is not read first; a narrowed one of unknown size is only when its own cells
// hold what Snowflake does not have.
function lookupCells(view, start, end, stack, reader) {
	const { runtime, values: typedValues, formulas, calculatedColumns } = view.table;
	const narrowed = Boolean(view.query.search || view.query.filters.length || view.query.unique);
	const known = narrowed ? null : runtime?.exactCount ?? runtime?.page?.approximateRows ?? describedSource(view.table.source, view.table.connection || "")?.approximateRows ?? null;
	if (view.end === null && known > maximumRangeRows) return null;
	if (view.end === null && !pageFor(view, 1)) throw busy(view.name);
	const own = (calculatedColumns?.length && runtime?.page?.supportsWarehouseFormulas !== true) || [runtime?.values || typedValues, runtime?.formulas || formulas].some((store) => Object.keys(store || {}).length > 0);
	if (view.end === null && narrowed) {
		if (!own) return null;
		// One total says how many rows there are, before they are read for it: of
		// the first column, whichever is looked in, so it is asked for once.
		try {
			if (otherSheetConditional({ sheet: view.id, conditions: [], sum: "A" }).rows > maximumRangeRows) return null;
		} catch (error) {
			if (["#BUSY!", "#BLOCKED!", "#STOPPED!"].includes(error.message)) throw error;
		}
	}
	const [first, last] = [start, end].map((letters) => addressOf(view, `${letters.replaceAll("$", "")}1`).column);
	if (view.end !== null && (Math.abs(last - first) + 1) * view.end > maximumRangeCells) return null;
	try {
		return wholeCells(view, start, end, stack, reader);
	} catch (error) {
		if (error.tooMany) return null;
		throw error;
	}
}

// complete says whether a worksheet is known to have few enough rows to read
// them all.
const complete = (view) => view.end !== null && view.end <= maximumRangeRows;

// allHeld says whether every row of a worksheet is here to be read as cells.
// Values typed over it are in a total only then, so its first page, which may
// be all there is, is asked for when it has any.
function allHeld(view) {
	const { runtime, values: typedValues, formulas } = view.table;
	const typed = [runtime?.values || typedValues, runtime?.formulas || formulas].some((store) => Object.keys(store || {}).length > 0);
	if (typed && view.end === null) {
		try {
			if (!pageFor(view, 1)) throw busy(view.name);
		} catch (error) {
			if (["#BUSY!", "#STOPPED!"].includes(error.message)) throw error;
			return false;
		}
	}
	if (!complete(view)) return false;
	if (typed) return true;
	for (let index = 1; (index - 1) * view.size < view.end; index += 1) if (!view.held.has(index) && entries.get(`${view.key}\u001f${index}`)?.status !== "ready") return false;
	return true;
}

const sortedLetters = (view, start, end) => [start, end].map((reference) => addressOf(view, /\d/.test(reference) ? reference : `${reference}1`).column).sort((left, right) => left - right).map(indexToLetters);

// rowsTotal answers a range in SUM, COUNT and the like, or with
// `want` in MEDIAN, STDEV and their kin: its cells, or for a long one Snowflake's
// answer over those rows.
function rowsTotal(view, start, end, stack, reader, want = null) {
	const rows = [addressOf(view, start).row, addressOf(view, end).row].sort((left, right) => left - right);
	const [first, last] = sortedLetters(view, start, end);
	const short = (from, to) => to - from < totalledPages * view.size && to - from < maximumRangeRows;
	if (!short(...rows)) {
		if (view.end === null && !pageFor(view, 1)) throw busy(view.name);
		if (view.end !== null) rows[1] = Math.max(rows[0], Math.min(rows[1], view.end));
	}
	if (short(...rows)) return rangeCells(view, `${first}${rows[0]}`, `${last}${rows[1]}`, stack, reader);
	return { totals: otherSheetConditional({ sheet: view.id, conditions: [], sum: first, through: last, rows: { from: rows[0], to: rows[1] }, want, everyRow: view.everyRow }) };
}

// formulaValue works out a formula typed on another worksheet's table there.
// `view` is the rows it was found in; its own whole columns are what that
// worksheet shows, as they are when it is open.
function formulaValue(view, stored, cell, stack, outer, row) {
	const reader = outer.as(view.id, stored?.shownThen);
	const shown = view.everyRow ? viewOf(view.worksheet) : view;
	const stackKey = `${view.id}!${cell}`;
	if (values.has(stackKey)) return values.get(stackKey);
	if (stack.has(stackKey)) throw new Error("#CYCLE!");
	const formula = relabelSheetColumns(relabelFormula(typeof stored === "string" ? { expression: stored } : stored, view.keys), sheetColumnKeys);
	if (formula.missing || formula.sheetMissing) throw sheetError("#REF!", { summary: `reads a formula on ${view.name} that points at a column not shown there now.`, detail: "Show the column again, once any restriction on it is lifted, and the formula comes back as it was." });
	// A row it is pinned to is that row whether or not the filter keeps it.
	const pinnedCell = (binding, reference) => {
		try {
			return boundCell(shown, binding, reference, stack, reader);
		} catch (error) {
			if (shown === view || error.message !== "#REF!") throw error;
			return boundCell(view, binding, reference, stack, reader);
		}
	};
	// Its own rows are all there to read once its first page shows they are few.
	const allShown = () => {
		if (shown !== view && shown.end === null && !pageFor(shown, 1)) throw busy(shown.name);
		return complete(shown);
	};
	const bound = (reference) => {
		const binding = formula.bindings?.[normalizeReference(reference)];
		if (binding) return pinnedCell(binding, reference);
		const { row, key } = addressOf(view, reference);
		return cellAt(view, row, key, stack, reader);
	};
	const range = (start, end) => {
		if (isWhole(start, end)) return wholeCells(shown, start, end, stack, reader);
		const pinned = formula.ranges?.[`${normalizeReference(start)}:${normalizeReference(end)}`];
		return pinned ? gather(pinned.map((binding) => () => pinnedCell(binding, start))) : rangeCells(view, start, end, stack, reader);
	};
	const { resolvers, reason } = withReasons({
		name: (name) => nameOn(view.table.names, name),
		reference: bound,
		isNumber: (reference) => { try { return typeof bound(reference) === "number"; } catch (error) { if (error.message === "#BUSY!") throw error; return false; } },
		range,
		rows: (start, end, want) => (formula.ranges?.[`${normalizeReference(start)}:${normalizeReference(end)}`] ? range(start, end) : rowsTotal(view, start, end, stack, reader, want)),
		columns: (start, end, want = null) => {
			if (allShown()) return wholeCells(shown, start, end, stack, reader);
			const [first, last] = sortedLetters(shown, start, end);
			return { totals: otherSheetConditional({ sheet: view.id, conditions: [], sum: first, through: last, want }) };
		},
		conditional: (question) => {
			const elsewhere = Boolean(question.sheet) && question.sheet !== view.id;
			if (question.sheet || !allShown()) return otherSheetConditional({ ...question, sheet: question.sheet || view.id, everyRow: elsewhere && !inSubtotal() });
			const column = (letters) => wholeCells(shown, letters, letters, stack, reader);
			return { cells: question.conditions.map((condition) => column(condition.column)), sums: column(question.sum) };
		},
		lookup: (question) => {
			if (question.sheet && question.sheet !== view.id) return otherSheetLookup({ ...question, everyRow: !inSubtotal() });
			const cells = [question.column, ...question.returns].map((letters) => lookupCells(shown, letters, letters, stack, reader));
			return cells.includes(null) ? otherSheetLookup({ ...question, sheet: view.id }) : { cells: cells[0], returns: cells.slice(1) };
		},
		refused: (why) => { throw sheetError("#VALUE!", why); },
		isTable: (sheet) => Boolean(tableOf(findWorksheet(state.worksheets, sheet))),
		subtotal: asShown,
		row: () => row,
		list: (argument, want) => listHooks.figures(argument, {
			formulas: null, record: formula, blank: false,
			scalar: (text) => {
				const value = evaluateFormulaExpression(`=${text}`, resolvers);
				if (isErrorValue(value)) throw new Error(value);
				return value;
			},
		}, want),
		shownThen: (sheet) => Boolean(reader.shownThen?.[findWorksheet(state.worksheets, sheet)?.id]),
		everyRow: (set) => everyRowResolvers(set, view.id),
		sheetReference: (sheet, reference) => reader.reference(sheet, reference, stack),
		sheetRange: (sheet, start, end) => reader.range(sheet, start, end, stack),
		sheetColumns: (sheet, start, end) => reader.columns(sheet, start, end, stack),
		sheetLookup: (sheet, start, end) => reader.lookupColumns(sheet, start, end, stack),
		sheetRows: (sheet, start, end, want) => reader.rows(sheet, start, end, stack, want),
		pivotData: (sheet, valueName, pairs) => reader.pivotData(sheet, valueName, pairs),
	});
	stack.add(stackKey);
	try {
		const result = asWritten(() => whileWorkingOut(formula.expression, () => evaluateFormulaExpression(formula.expression, resolvers)));
		if (isErrorValue(result)) throw Object.assign(new Error(result), { reason: reason(result) });
		values.set(stackKey, result);
		forgetSoon();
		return result;
	} finally {
		stack.delete(stackKey);
	}
}

// nameOn is what a defined name of a worksheet stands for, or null.
export function nameOn(names, name) {
	const entry = findName(names, name);
	if (entry?.missing) throw new Error("#REF!");
	return entry?.reference || null;
}

const errorValues = new Set(["#REF!", "#NAME?", "#DIV/0!", "#VALUE!", "#CYCLE!", "#NUM!", "#LOOKUP!", "#N/A", "#BUSY!", "#BLOCKED!", "#STOPPED!", "#FORMULA!", "#SPILL!", "#CALC!"]);
export const isErrorValue = (value) => typeof value === "string" && errorValues.has(value);

// readView is a worksheet's rows as `reader`'s formula sees them. By an
// address (`addressed`), a formula written while that sheet was filtered counts
// the rows shown then.
function readView(worksheet, reader, addressed = false) {
	const elsewhere = worksheet.id !== reader.own && !inSubtotal();
	const then = elsewhere && addressed ? reader.shownThen?.[worksheet.id] : null;
	if (then) notes?.add(shownThenNote(worksheet.name, then, sheetColumnsShown(worksheet.name) || []));
	return viewOf(worksheet, then || elsewhere);
}

// ownRows refuses the cells of a table that hides small groups to any sheet but
// its own (sheet-totals.js).
function ownRows(worksheet, reader) {
	if (worksheet.id !== reader.own) refuseRows(tableOf(worksheet).source);
}

// tableCells is how sheetReader reads the worksheets that show a table.
export const tableCells = {
	shows: (worksheet) => Boolean(tableOf(worksheet)),
	reference(worksheet, reference, stack, reader) {
		ownRows(worksheet, reader);
		const view = readView(worksheet, reader, true);
		const { row, key } = addressOf(view, reference);
		const value = cellAt(view, row, key, stack, reader);
		if (isErrorValue(value)) throw new Error(value);
		return value;
	},
	range(worksheet, start, end, stack, reader) {
		ownRows(worksheet, reader);
		const view = readView(worksheet, reader, !isWhole(start, end));
		const read = (isWhole(start, end) ? wholeCells : rangeCells)(view, start, end, stack, reader);
		const wrong = read.find(isErrorValue);
		if (wrong) throw new Error(wrong);
		return read;
	},
	// Asked by a blank sheet's formula, so of every row, as its addresses are.
	conditional: (question) => otherSheetConditional({ ...question, everyRow: !inSubtotal() }),
	lookup: (question) => otherSheetLookup({ ...question, everyRow: !inSubtotal() }),
	everyRow: (set) => everyRowResolvers(set, ""),
	lookupColumns(worksheet, start, end, stack, reader) {
		ownRows(worksheet, reader);
		const read = lookupCells(readView(worksheet, reader), start, end, stack, reader);
		const wrong = read?.find(isErrorValue);
		if (wrong) throw new Error(wrong);
		return read;
	},
	// typedIn is how many cells of whole columns read from another worksheet have
	// something typed over them.
	typedIn(worksheet, start, end) {
		const view = viewOf(worksheet, !inSubtotal());
		const { runtime, values: typedValues, formulas } = view.table;
		const stores = [runtime?.values || typedValues, runtime?.formulas || formulas].filter((store) => Object.keys(store || {}).length);
		if (!stores.length || !allHeld(view)) return 0;
		const [first, last] = [start, end].map((letters) => addressOf(view, `${letters.replaceAll("$", "")}1`).column).sort((left, right) => left - right);
		const keys = view.keys.slice(first, last + 1);
		let count = 0;
		for (let row = 1; row <= view.end; row += 1) {
			const page = pageFor(view, Math.floor((row - 1) / view.size) + 1);
			if (!page) return 0;
			const identities = identitiesOf(view, page, (row - 1) % view.size, row);
			count += keys.filter((key) => stores.some((store) => typedAt(store, identities, key))).length;
		}
		return count;
	},
	// columns are whole columns' cells when all of them are here, else null:
	// Snowflake totals them, without what is typed over them.
	columns(worksheet, start, end, stack, reader) {
		if (worksheet.id === state.activeWorksheetId || !visibleColumnKeys(tableOf(worksheet)).length) return null;
		// Where its small groups are hidden its cells are not handed over: its
		// whole columns are totalled, or refused (sheet-totals.js).
		if (hidesSmallGroups(state.worksheets, tableOf(worksheet).source)) return null;
		const view = readView(worksheet, reader);
		if (!allHeld(view)) return null;
		const [first, last] = [start, end].map((letters) => addressOf(view, `${letters.replaceAll("$", "")}1`).column);
		return (Math.abs(last - first) + 1) * view.end > maximumRangeCells ? null : tableCells.range(worksheet, start, end, stack, reader);
	},
	rows: (worksheet, start, end, stack, reader, want) => {
		ownRows(worksheet, reader);
		return rowsTotal(readView(worksheet, reader, true), start, end, stack, reader, want);
	},
};

// sheetColumnKeys is another table worksheet's column keys, A first: as last
// drawn, else as its saved layout or its rows read here say; null when not known.
export function sheetColumnKeys(name) {
	const worksheet = findWorksheet(state.worksheets, name);
	if (worksheet && worksheet.id === state.activeWorksheetId) return isPivotWorksheet(worksheet) ? null : state.page?.columns?.map((column) => column.key) || null;
	const table = tableOf(worksheet);
	if (!table) return null;
	const keys = shownKeys(table);
	return keys.length ? keys : null;
}

// sheetColumnsShown is the same as columns, with their types and labels.
export function sheetColumnsShown(name) {
	const worksheet = findWorksheet(state.worksheets, name);
	const table = worksheet ? connectedTableForWorksheet(worksheet) : null;
	const drawn = table?.runtime?.page?.columns;
	// Hidden columns a formula reads follow those drawn, as their letters do.
	if (Array.isArray(drawn)) {
		const hidden = tableOf(worksheet) ? hiddenReadKeys(liveTable(worksheet), drawn.map((column) => column.key)) : [];
		if (!hidden.length) return drawn;
		const known = new Map((liveTable(worksheet).runtime?.availableColumns || []).map((column) => [column.key, column]));
		const described = describedColumns(table.source, table.connection || "");
		const all = [...drawn, ...hidden.map((key) => known.get(key) || described?.get(key) || { key })];
		// The count of unique rows is lettered after them all (withHiddenReads).
		return [...all.filter((column) => column.key !== uniqueRowsColumn), ...all.filter((column) => column.key === uniqueRowsColumn)];
	}
	if (!worksheet || !tableOf(worksheet)) return null;
	const read = [...entries.values()].find((entry) => entry.view.id === worksheet.id && entry.status === "ready" && entry.page.columns.length);
	if (!read) return null;
	const columns = new Map(read.page.columns.map((column) => [column.key, column]));
	return (sheetColumnKeys(name) || [...columns.keys()]).map((key) => columns.get(key) || { key });
}

// sheetColumnTypes is the same for the format a formula takes from them. A
// worksheet not drawn since the page opened has its columns described by its
// table, and its calculated columns by the workbook.
export function sheetColumnTypes(name) {
	const worksheet = findWorksheet(state.worksheets, name);
	if (worksheet && isPivotWorksheet(worksheet)) return pivotColumnTypes(pivotDataOf(worksheet.id));
	const shown = sheetColumnsShown(name);
	if (shown) return shown;
	const table = tableOf(worksheet);
	const keys = table ? sheetColumnKeys(name) : null;
	if (!keys) return null;
	const described = describedColumns(table.source, table.connection || "");
	const calculated = new Map((table.calculatedColumns || []).map((column) => [column.key, column]));
	return keys.map((key) => described?.get(key) || calculated.get(key) || { key });
}
