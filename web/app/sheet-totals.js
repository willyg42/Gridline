// Conditional aggregates over another worksheet's table: a report sheet's
// =SUMIFS('Orders'!E:E, 'Orders'!C:C, A2) is totalled by Snowflake over every
// row of that worksheet's table (`everyRow`), as a spreadsheet's reference
// counts the rows a filter hides. The worksheet need not be open: its saved
// view says what it shows. Each such worksheet asks through a query session of its own,
// which the server expires like any other; answers are kept for the session
// of the page and asked again when that worksheet's view changes.
import { orderOf, sortOrdersEntry } from "./sort-order.js";
import { SummaryRefusal, summaryAnswer, summaryRequest } from "./list-group.js";
import { withheldKeys } from "./table-rules.js";
import { state } from "./state.js";
import { createAnswerCache, tooManyAnswers } from "./answer-cache.js";
import { actions } from "./actions.js";
import { connectedTableForWorksheet, createQuerySessionClient } from "./globals.js";
import { scopedFetchFor } from "./connection-scope.js";
import { observedFetch, questionHooks } from "./warehouse-questions.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { overlayKeysOfColumn } from "./calculated-column-model.js";
import { askWhenIdle, largeScanQuestionFor } from "./scan-guard.js";
import { askingAhead, createQuestionQueue } from "./question-queue.js";
import { lookupBatch, totalsBatch } from "./question-batches.js";
import { describedSource, describeSource } from "./freshness.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { sharedRestrictions } from "./restricted-columns.js";
import { withHiddenReads } from "./hidden-reads.js";
import { sheetColumnsShown } from "./sheet-cells.js";
import { columnsDescribed, describedColumns, describedSoFar } from "./described-columns.js";
import { mayNotAsk, stoppedError } from "./formula-stop.js";
import { lookedUp, missingColumn, notSearched, sheetError } from "./sheet-errors.js";
import { maximumListRows, maximumListSorts } from "./list-formula.js";

const settleMs = 150;
const maximumPending = 4;
const action = "Totalling another worksheet's columns";
const lookupAction = "Looking values up in another worksheet";
const listAction = "Listing another worksheet's rows";
// The server's largest page; a list is read in pages of it up to its cap.
const listPage = 500;

const sessions = new Map();
const clients = new Map();
const remembered = createAnswerCache();
const queue = createQuestionQueue({ settleMs, maximumPending, rerender });
const declined = new Set();
let asking = false;

// liveTable is a worksheet's table as it is now: the one on screen keeps its
// view, columns and typed values in the state until it is left.
export function liveTable(worksheet) {
	const table = connectedTableForWorksheet(worksheet);
	if (!table || worksheet.id !== state.activeWorksheetId) return table;
	return { ...table, source: state.source, columnLayout: state.columnLayout, calculatedColumns: state.calculatedColumns, names: state.names, runtime: state };
}

// sheetClient reads one worksheet through a query session of its own, and every
// row of its table, whatever it is filtered to, through another.
export function sheetClient(sheetId, everyRow = false) {
	const id = everyRow ? `${sheetId}\u001f${JSON.stringify(everyRow)}` : sheetId;
	if (!clients.has(id)) {
		clients.set(id, createQuerySessionClient({
			// On that worksheet's own connection, as of its own time.
			fetchImpl: (url, init) => observedFetch(scopedFetchFor(tableWorksheet(state.worksheets, sheetId)?.table || {}), url, init, () => readFrom(sheetId, everyRow)),
			getSession: () => sessions.get(id) || null,
			setSession: (session) => (session ? sessions.set(id, session) : sessions.delete(id)),
			isCurrent: () => true,
		}));
	}
	return clients.get(id);
}

// readFrom is what Query history needs to tell of a read of this worksheet's
// table: its names and view, not those of the sheet whose formula asked.
export function readFrom(sheetId, everyRow = false) {
	const found = tableWorksheet(state.worksheets, sheetId);
	if (!found) return undefined;
	const { worksheet, table } = found;
	// After a reload that sheet may not have been drawn: its columns' names are
	// then those the table was described with.
	const known = [...(table.runtime?.availableColumns || []), ...(table.runtime?.page?.columns || []), ...(sheetColumnsShown(worksheet.name) || []), ...(describedSoFar(table.source, table.connection || "")?.values() || [])];
	const label = labelIn(table, known);
	const calculated = table.calculatedColumns || [];
	const columns = [...new Map([...known, ...calculated].map((column) => [column.key, { key: column.key, label: label(column.key), type: column.type }])).values()];
	const { sort, direction, thenBy, search, searchColumns, filters, unique } = sheetQuery(table, state.worksheets, everyRow);
	return { sheet: worksheet.name, source: table.source, connection: table.connection || "", columns, calculated: calculated.map(({ key, dependencies }) => ({ key, dependencies })), layout: { hidden: table.columnLayout?.hidden, restricted: table.columnLayout?.restricted }, view: { sort, direction, thenBy, search, searchColumns, filters, unique } };
}

// visibleColumnKeys are the columns a worksheet shows, A first: as last drawn
// this session, else as its saved layout lists them.
export function visibleColumnKeys(table) {
	const drawn = table?.runtime?.page?.columns;
	if (Array.isArray(drawn) && drawn.length) return drawn.map((column) => column.key);
	const layout = table?.columnLayout;
	if (!layout?.order?.length) return [];
	const hidden = new Set([...(layout.hidden || []), ...withheldKeys(table.source, table.calculatedColumns, table.runtime?.page)]);
	return layout.order.filter((key) => !hidden.has(key));
}

// letteredKeys are the columns a formula's letters stand for on another
// worksheet: those it shows, then any hidden one a formula reads.
export function letteredKeys(table) {
	return withHiddenReads(table, visibleColumnKeys(table));
}

// labelIn gives a column's heading on a worksheet, or its key while unknown.
// `read` are its columns as read elsewhere, when it has not been opened.
export const labelIn = (table, read = []) => (key) => [...(table.runtime?.page?.columns || []), ...read, ...(table.runtime?.availableColumns || [])].find((column) => column.key === key)?.label || (table.calculatedColumns || []).find((column) => column.key === key)?.name || key;

const columnIndex = (letters) => [...String(letters).replaceAll("$", "").toUpperCase()].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// sheetQuery is the structured query a worksheet's table shows (never SQL):
// its source, sort, search and filters, and the columns it shows. `everyRow`
// leaves out what narrows its rows, or given the filters a formula keeps of it
// (shown-then.js) narrows them by those instead.
export function sheetQuery(table, worksheets, everyRow = false) {
	const shown = table.runtime || table.view || {};
	let view = everyRow ? { ...shown, search: "", searchColumns: [], filters: [], unique: false, ...(everyRow === true ? {} : everyRow) } : shown;
	// The count of a unique row is a column only while the rows are unique: a
	// read of every row is not sorted by it.
	if (!view.unique) view = { ...view, sort: view.sort === uniqueRowsColumn ? "" : view.sort, thenBy: (view.thenBy || []).filter((entry) => entry.column !== uniqueRowsColumn) };
	return {
		source: table.source,
		pageSize: view.pageSize || 100,
		sort: view.sort || "",
		direction: view.direction || "asc",
		thenBy: structuredClone(view.thenBy || []),
		search: view.search || "",
		searchColumns: [...(view.searchColumns || [])],
		filters: structuredClone(view.filters || []),
		// The count of a unique row comes with it; it is not asked for.
		// Unique rows are of the columns shown, so no other is read with them.
		columns: (view.unique ? uniqueColumnsOf(table, view, worksheets) : letteredKeys(table)).filter((key) => key !== uniqueRowsColumn),
		...(view.unique ? { unique: true } : {}),
		calculatedColumns: calculatedColumnSpecs(table.calculatedColumns, worksheets),
		...sortOrdersEntry(table.columnLayout, [view.sort, ...(view.thenBy || []).map((entry) => entry.column)]),
	};
}

// uniqueColumnsOf are the columns unique rows are taken over: those shown, or
// those a formula kept (shown-then.js), less any restricted since.
function uniqueColumnsOf(table, view, worksheets) {
	if (!view.uniqueColumns?.length) return visibleColumnKeys(table);
	const restricted = sharedRestrictions(worksheets, table.source);
	return view.uniqueColumns.filter((key) => !restricted.has(key));
}

// tableWorksheet is the worksheet with this id when it shows a Snowflake table
// (not a blank sheet), with that table.
export function tableWorksheet(worksheets, sheetId) {
	const worksheet = (worksheets || []).find((sheet) => sheet.id === sheetId);
	const table = worksheet ? liveTable(worksheet) : null;
	return table && !isBlankSheetSource(table.source) ? { worksheet, table } : null;
}

// typedOnSheet are the keys of the cells typed over, with a value or a
// formula, in a column (by its letters) of another worksheet's table.
export function typedOnSheet(sheetId, letters) {
	const key = letteredKeys(tableWorksheet(state.worksheets, sheetId)?.table)[columnIndex(letters)];
	return key ? typedOnKeys(sheetId, key) : [];
}

// typedOnKeys are the same for a column by its key.
export function typedOnKeys(sheetId, key) {
	const table = tableWorksheet(state.worksheets, sheetId)?.table;
	if (!table) return [];
	return [table.runtime?.values || table.values, table.runtime?.formulas || table.formulas].flatMap((store) => overlayKeysOfColumn(store || {}, key));
}

// hideLimit is the fewest rows a group of this table needs to be shown, by the
// pivot of it on any worksheet that hides small groups, or 0 when none does.
export const hideLimit = (worksheets, source) => Math.max(0, ...(worksheets || []).map((worksheet) => {
	const table = connectedTableForWorksheet(worksheet);
	return (table?.source === source && table.view?.pivot?.hideBelow) || 0;
}));
export const hidesSmallGroups = (worksheets, source) => hideLimit(worksheets, source) > 0;

// refuseRows is where another sheet asks anything of the rows of a table whose
// pivot hides small groups, or of only some of them: a cell, a range, a lookup.
// Such a figure may be one person's, so the formula reads hidden; it gets only
// totals of all the rows, as the pivot's grand total is shown.
export function refuseRows(source) {
	if (!hidesSmallGroups(state.worksheets, source)) return;
	noteHidden();
	throw new Error("hidden");
}
export const hiddenRefusal = "hidden";
export const hiddenNote = "Hidden: a pivot of the table this reads hides small groups, so another sheet gets only totals of all its rows and figures that pivot shows, not its rows, lookups or other totals of some of them";

// The names of the places (shares of the way up a column) a pivot offers.
const placeNames = { 0.25: "p25", 0.5: "median", 0.75: "p75", 0.9: "p90" };

// figureAsk is the one summary a formula wants, as the server looks for it in
// the pivot, or null for one no pivot shows.
function figureAsk(measure, want, column, when) {
	const name = typeof want === "number" ? placeNames[want] || "" : want ? "" : measure;
	if (!name) return null;
	return { measure: name, ...(name === "count" ? {} : { column }), ...(when.length ? { where: when } : {}) };
}

// The pivots that hide a table's small groups, as report-schedule.js describes
// them, which registers itself: it imports this module.
let findHidingPivots = () => [];
export const registerHidingPivots = (find) => { findHidingPivots = find; };

// shownFigure is the figure of the pivot that hides small groups, read by the
// server, as the totals a formula reads it from. A figure the pivot does not
// show throws hidden, with the server's reason.
function shownFigure(worksheet, table, query, ask, everyRow) {
	const pivots = findHidingPivots(table.source, table.connection || "");
	if (!pivots.length) refuseRows(table.source);
	const below = hideLimit(state.worksheets, table.source);
	const { source, search, searchColumns, filters, calculatedColumns, unique } = query;
	const asked = { pivots, query: { source, search, searchColumns, filters, calculatedColumns, unique }, below, ask };
	const key = JSON.stringify(["shown-figure", table.connection || "", table.asOf || "", asked]);
	const known = remembered.get(key);
	if (known?.status === "ready") {
		const { shown, value, reason } = known.totals;
		if (!shown) {
			noteHidden(reason);
			throw new Error(hiddenRefusal);
		}
		return { rows: ask.measure === "count" ? value : null, numbers: 1, sum: value, maximum: value, minimum: value, percentiles: [value] };
	}
	if (known) throw sheetError("#VALUE!", { summary: `got no figure from ${worksheet.name}: ${String(known.error || known.reason || "its pivot cannot be read").replace(/[.!?]$/, "")}.`, detail: "Press F2 then Enter to ask again." });
	return askOnce(key, worksheet, scanFacts(table, everyRow), action, async (client, signal) => {
		const send = (url, init) => observedFetch(scopedFetchFor(table), url, init, () => readFrom(worksheet.id, everyRow));
		const response = await send("/api/v1/shown-figure", { method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify(asked) });
		const answer = await response.json().catch(() => ({}));
		if (!response.ok) throw new Error(answer.error || "The pivot could not be read");
		return answer;
	}, { everyRow });
}

// The places (shares of the way up a column) a pivot offers over a group.
const groupPlaces = [0.25, 0.5, 0.75];

// someRowsWanted says whether a total is of only some rows, or picks a row's
// own value by its rank.
const someRowsWanted = (conditions, rows, want) => Boolean(conditions.length || rows || want?.nth || (typeof want === "number" && !groupPlaces.includes(want)));

// How many figures small-group hiding has withheld from formulas so far: one
// that met any, itself or through a cell it reads, is hidden too, as a
// scheduled report sends it.
let withheld = 0;
let withheldWhy = "";
export const hiddenMet = () => withheld;
export const noteHidden = (reason = "") => { withheld += 1; withheldWhy = reason; };
// hiddenNoteText says why the latest figure was withheld.
export const hiddenNoteText = () => (withheldWhy ? `Hidden: ${withheldWhy}.` : hiddenNote);

// otherSheetConditional answers a conditional aggregate whose columns are on
// another worksheet: { rows, numbers, sum, maximum, minimum } once Snowflake
// has worked it out. While it is being asked it throws #BUSY!, and #BLOCKED!
// when reading that whole table was declined. `rows` ({ from, to }) totals
// only those rows, in that worksheet's order, and `through` the last of
// several columns totalled together. `want` is as in wholeColumnTotals, and
// `everyRow` leaves that worksheet's search and filters out of it (every-row.js).
export function otherSheetConditional({ sheet, conditions, sum, through = sum, rows = null, want = null, everyRow = false, measure = "" }) {
	const { worksheet, table, keys, keyOf, calculated, warehouse } = columnsOf(sheet, "totals a column");
	const elsewhere = sheet !== state.activeWorksheetId;
	const narrowed = elsewhere && hidesSmallGroups(state.worksheets, table.source);
	const when = conditions.map((condition) => ({ column: keyOf(condition.column), criterion: condition.criterion }));
	const sumKey = keyOf(sum);
	const sums = keys.slice(keys.indexOf(sumKey), keys.indexOf(keyOf(through)) + 1);
	// Columns multiplied into the sum (SUMPRODUCT) are named by their keys too.
	if (want?.times) want = { times: want.times.map(keyOf) };
	if (!warehouse && [...sums, ...(want?.times || []), ...when.map((condition) => condition.column)].some((key) => calculated.has(key))) throw new Error("#VALUE!");
	if (isPlace(want) && sums.length > 1) throw oneColumnAtATime();
	const query = sheetQuery(table, state.worksheets, everyRow);
	// SUBTOTAL totals the rows a filter or search leaves, which may be one.
	if (narrowed && (someRowsWanted(conditions, rows, want) || query.search || query.filters.length || query.unique)) {
		// Only a figure the pivot itself shows.
		const ask = !rows && sums.length === 1 ? figureAsk(measure, want, sumKey, when) : null;
		if (!ask) refuseRows(table.source);
		return shownFigure(worksheet, table, query, ask, everyRow);
	}
	// A whole table of fewer rows than the limit is itself a small group.
	const tooSmall = (totals) => {
		if (elsewhere && totals.rows < hideLimit(state.worksheets, table.source)) refuseRows(table.source);
		return totals;
	};
	// The order of the rows changes no total of all of them, so sorting that
	// worksheet asks nothing again; only a stretch of rows depends on it.
	const asked = [sheet, table.connection || "", table.asOf || "", rows ? query : unordered(query)];
	const key = JSON.stringify([...asked, when, sums, rows, want]);
	const known = remembered.get(key);
	if (known?.status === "ready") return tooSmall(known.totals);
	if (known?.status === "failed") throw sheetError("#VALUE!", { summary: `got no total from ${worksheet.name}: ${String(known.error).replace(/[.!?]$/, "")}.`, detail: "Press F2 then Enter to ask again." });
	if (known?.status === "unsupported") {
		// A range is refused as it is on its own sheet: the rows cannot be told.
		throw sheetError(rows ? "#REF!" : "#VALUE!", { summary: `gets no total from ${worksheet.name}${known.reason ? `: ${known.reason}` : ", as that view cannot be totalled"}.`, detail: rows ? "Sorting, searching or filtering that worksheet settles which rows the range covers." : "" });
	}
	// Rows of a table in no order are read down to the last of them, no further.
	const inOrder = query.sort || query.thenBy.length || query.search || query.filters.length || query.unique;
	const facts = rows && !inOrder ? { ...scanFacts(table), rows: rows.to } : scanFacts(table, everyRow);
	return askOnce(key, worksheet, facts, action, (client, signal) => client.totals(query, sums, signal, 0, rows ? null : when, rows, want),
		{ everyRow, batch: when.length && !rows && !want ? totalsBatch(() => JSON.stringify([asked, sums]), when, (each, signal) => sheetClient(sheet, everyRow).totals(query, sums, signal, 0, null, null, { each })) : null });
}

// otherSheetLookup answers XLOOKUP and VLOOKUP over whole columns of another
// worksheet: { found, values } of the first row, in that worksheet's order and
// among the rows it shows, whose column equals the value.
export function otherSheetLookup({ sheet, column, value, returns, position = false, last = false, everyRow = false }) {
	const { worksheet, table, keyOf, calculated, warehouse } = columnsOf(sheet, "looks a value up in a column");
	if (sheet !== state.activeWorksheetId) refuseRows(table.source);
	const question = { column: keyOf(column), value: lookedUp(value), returns: returns.map(keyOf), ...(position ? { position } : {}), ...(last ? { last } : {}) };
	if (!warehouse && [question.column, ...question.returns].some((key) => calculated.has(key))) throw notSearched("that table's calculated columns are worked out for its loaded rows only", worksheet.name);
	const query = sheetQuery(table, state.worksheets, everyRow);
	const key = JSON.stringify(["lookup", sheet, table.connection || "", table.asOf || "", query, question]);
	const known = remembered.get(key);
	if (known?.status === "ready") return known.totals;
	if (known) throw notSearched(known.reason || known.error, worksheet.name);
	return askOnce(key, worksheet, scanFacts(table, everyRow), lookupAction, (client, signal) => client.lookup(query, question, signal, 0),
		{ everyRow, batch: lookupBatch(() => JSON.stringify([sheet, table.connection || "", table.asOf || "", query]), question, (batch, signal) => sheetClient(sheet, everyRow).lookup(query, batch, signal, 0)) });
}

// listQuery is the structured query a list formula asks of a worksheet's table
// (never SQL): every row of it, whatever its sheet's search and filters show,
// narrowed, grouped and ordered as the formula says, with only its columns.
function listQuery(table, plan) {
	const groups = plan.groups.flatMap((group, at) => group.map((filter) => ({ ...filter, group: `list-${at + 1}`, ...(group.length > 1 ? { groupLogic: "or" } : {}) })));
	const columns = plan.columns;
	const [first, ...rest] = plan.sorts;
	const override = { filters: groups, ...(plan.unique ? { unique: true, uniqueColumns: columns } : {}), ...(first ? { sort: first.column, direction: first.direction, thenBy: rest } : {}), list: columns };
	const query = sheetQuery(table, state.worksheets, override);
	// Unless the formula sorts, the rows come in the order that sheet shows.
	const limit = plan.take === null ? listPage : Math.max(25, Math.min(listPage, plan.take));
	return { override, query: { ...query, columns, pageSize: limit }, columns };
}

// listSheet is what a list formula needs of the worksheet it names (see
// columnsOf), found by its name.
export function listSheet(name) {
	const found = (state.worksheets || []).find((worksheet) => String(worksheet.name || "").toLowerCase() === String(name).toLowerCase());
	return columnsOf(found?.id, "lists a column");
}

// listOfSheet is the worksheet a list formula reads and what is asked of it,
// refused when a column of it is restricted or cannot be worked out.
function listOfSheet(plan) {
	const { worksheet, table, calculated, warehouse } = listSheet(plan.sheet);
	const restricted = sharedRestrictions(state.worksheets, table.source);
	const gone = plan.columns.find((key) => restricted.has(key) || (table.columnLayout?.restricted || []).includes(key));
	if (gone) throw sheetError("#REF!", { summary: `lists ${labelIn(table)(gone)} of ${worksheet.name}, which is restricted.`, detail: "Lift the restriction in the Columns panel, or list other columns." });
	const { query, override, columns } = listQuery(table, plan);
	if (!warehouse && [...columns, ...query.filters.map((filter) => filter.column), query.sort, ...query.thenBy.map((entry) => entry.column)].some((key) => calculated.has(key))) {
		throw sheetError("#VALUE!", { summary: `gets no list from ${worksheet.name}: that table's calculated columns are worked out for its loaded rows only.` });
	}
	return { worksheet, table, query, override, columns };
}

// otherSheetListTotals is the totals of every row of a list that is only
// chosen, filtered and sorted, worked out by Snowflake over the list's own
// filters: of all its rows, however many it shows. `rows` ({ from, to }) totals
// the first rows of a list cut by TAKE, in its order. `want` is as in
// wholeColumnTotals: a median or an Nth number of the list's one column.
export function otherSheetListTotals(plan, rows = null, wanted = null, want = null) {
	if (isPlace(want) && plan.columns.length > 1) throw oneColumnAtATime();
	const found = listOfSheet(rows ? plan : { ...plan, sorts: [], take: null });
	const { worksheet, table, override, columns } = found;
	// Of only some rows: a filtered list, or the first of one.
	if (someRowsWanted(plan.groups, rows, want) && hidesSmallGroups(state.worksheets, table.source)) {
		// The median or a percentile of the groups of a pivot, when it shows it.
		const equal = plan.groups.every((group) => group.length === 1 && group[0].operator === "equals");
		const ask = !rows && equal && columns.length === 1 && typeof want === "number"
			? figureAsk("", want, columns[0], plan.groups.map(([filter]) => ({ column: filter.column, criterion: `=${filter.value}` }))) : null;
		if (!ask) {
			noteHidden();
			throw new Error(hiddenRefusal);
		}
		const { filters: listed, ...rest } = found.query;
		return shownFigure(worksheet, table, { ...rest, filters: listed.filter((filter) => !String(filter.group || "").startsWith("list-")), unique: false }, ask, true);
	}
	const query = rows ? found.query : unordered(found.query);
	const key = JSON.stringify(["list-totals", worksheet.id, table.connection || "", table.asOf || "", query, columns, rows, ...(want ? [want] : [])]);
	wanted?.add(key);
	const known = remembered.get(key);
	if (known?.status === "ready") {
		if (known.totals.rows < hideLimit(state.worksheets, table.source)) throw new Error(hiddenRefusal);
		return known.totals;
	}
	if (known) throw sheetError("#VALUE!", { summary: `got no total from ${worksheet.name}: ${String(known.error || known.reason || "that view cannot be totalled").replace(/[.!?]$/, "")}.`, detail: "Press F2 then Enter to ask again." });
	return askOnce(key, worksheet, scanFacts(table, override), action, (client, signal) => client.totals(found.query, columns, signal, 0, null, rows, want), { everyRow: override });
}

// labelList says whether a list shows only the headings a pivot would: each
// different row of text and dates once, narrowed by nothing and ordered by
// those labels alone. A list that repeats them would tell how many rows each
// has, and one that is not unique comes in its sheet's order, which may be that
// of a figure. Unique rows of more columns than can be sorted by would tie.
function labelList(worksheet, table, plan) {
	if (!plan.unique || plan.columns.length > maximumListSorts || plan.groups.length) return false;
	const read = [...plan.columns, ...plan.sorts.map((sort) => sort.column)];
	const known = [...(describedSoFar(table.source, table.connection || "")?.values() || []), ...(table.calculatedColumns || []), ...(sheetColumnsShown(worksheet.name) || [])];
	const types = new Map(known.filter((column) => column.type).map((column) => [column.key, column.type]));
	// A sheet not drawn since the page opened has its types asked for first.
	if (read.some((key) => !types.has(key)) && describedSoFar(table.source, table.connection || "") === null && describedColumns(table.source, table.connection || "") === null) throw new Error("#BUSY!");
	return read.every((key) => ["text", "status", "date", "datetime", "boolean"].includes(types.get(key)));
}

// otherSheetList answers a list formula (list-formula.js) over another
// worksheet's table: { columns: [{ key, label, type }], rows: [[value]], more }
// with at most maximumListRows rows; `more` says the table has further rows the
// list does not show. It throws #BUSY! while Snowflake reads them. `wanted`
// collects the keys asked for, for abandonLists.
export function otherSheetList(plan, wanted = null) {
	const found = listOfSheet(plan);
	if (plan.group) return otherSheetSummary(plan, found, wanted);
	const { worksheet, table, query, override, columns } = found;
	if (hidesSmallGroups(state.worksheets, table.source) && !labelList(worksheet, table, plan)) throw new Error(hiddenRefusal);
	const cap = Math.min(plan.take ?? maximumListRows, maximumListRows);
	const key = JSON.stringify(["list", worksheet.id, table.connection || "", table.asOf || "", query, cap]);
	wanted?.add(key);
	const known = remembered.get(key);
	if (known?.status === "ready") return { ...known.totals, sheet: worksheet.id };
	if (known) throw sheetError("#VALUE!", { summary: `got no list from ${worksheet.name}: ${String(known.error || known.reason || "that view cannot be read").replace(/[.!?]$/, "")}.`, detail: "Press F2 then Enter to ask again." });
	return askOnce(key, worksheet, scanFacts(table, true), listAction, async (client, signal) => {
		// A list is a query like any other, and Query history tells of it.
		const reads = [];
		const started = Date.now();
		const tell = (more) => questionHooks.onQuestion?.({
			question: "List formula", columns: columns.slice(0, 5), of: readFrom(worksheet.id, override),
			elapsedMs: Date.now() - started, queryId: [...new Set(reads.map((read) => read.queryId).filter(Boolean))].join(", "), ...(reads.length > 1 ? { pages: reads.length } : {}), ...more,
		});
		const readPage = async (cursor) => {
			const read = await client.page(query, cursor, signal);
			if (read) reads.push(read);
			return read;
		};
		let page;
		const rows = [];
		try {
			page = await readPage("");
			if (!page) return page;
			rows.push(...page.rows);
			// A filtered page can come short of its size: read on, a bounded number of times.
			for (let read = 1; rows.length < cap && page.nextCursor && read < 8; read += 1) {
				page = await readPage(page.nextCursor);
				rows.push(...page.rows);
			}
		} catch (error) {
			if (error.name !== "AbortError") tell({ failed: error.message });
			throw error;
		}
		// Named as that sheet names them in Query history.
		if (!table.runtime?.page) await columnsDescribed(table.source, table.connection || "");
		tell();
		const shown = new Map(page.columns.map((column) => [column.key, column]));
		// A list cut by TAKE shows all it asked for.
		const more = plan.take === null || plan.take > cap ? rows.length > cap || Boolean(page.nextCursor) : false;
		const total = more && !plan.unique ? await rowsInAll(worksheet, table, query, signal) : null;
		return {
			total: total !== null && plan.take !== null ? Math.min(total, plan.take) : total,
			columns: columns.map((column) => ({ key: column, label: shown.get(column)?.label || column, type: shown.get(column)?.type || "" })),
			rows: rows.slice(0, cap).map((row) => columns.map((column) => row[column])),
			more,
			// A filtered read that stopped short of the rows asked for.
			short: rows.length < cap && Boolean(page.nextCursor),
		};
	}, { everyRow: override });
}

// otherSheetSummary answers GROUPBY and PIVOTBY (list-group.js) with the pivot
// the warehouse makes of that table. It reads every row, as a list does.
function otherSheetSummary(plan, { worksheet, table, query, override }, wanted) {
	// Its groups are not the ones a pivot that hides small groups chose what to
	// hide over, so their figures could give a hidden one away.
	if (hidesSmallGroups(state.worksheets, table.source)) throw new Error(hiddenRefusal);
	const request = summaryRequest(query, plan);
	const fields = [...request.rows, ...request.columns];
	const orders = fields.map((field) => orderOf(table.columnLayout, field) ?? null);
	const key = JSON.stringify(["summary", worksheet.id, table.connection || "", table.asOf || "", request, plan.group, plan.take, orders]);
	wanted?.add(key);
	const known = remembered.get(key);
	if (known?.status === "ready") {
		const { refused } = known.totals;
		if (refused) throw sheetError("#CALC!", refused);
		return { ...known.totals, sheet: worksheet.id };
	}
	if (known) throw sheetError("#VALUE!", { summary: `got no summary from ${worksheet.name}: ${String(known.error || known.reason || "that view cannot be summarized").replace(/[.!?]$/, "")}.`, detail: "Press F2 then Enter to ask again." });
	return askOnce(key, worksheet, scanFacts(table, true), listAction, async (client, signal) => {
		const started = Date.now();
		const tell = (more) => questionHooks.onQuestion?.({
			question: "Grouped summary formula", columns: [...fields, ...plan.group.values].slice(0, 5), of: readFrom(worksheet.id, override),
			elapsedMs: Date.now() - started, ...more,
		});
		let result;
		try {
			const response = await scopedFetchFor(table)("/api/v1/pivot", { method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify(request) });
			result = await response.json();
			if (!response.ok) throw new Error(result.error || "The summary could not be read");
		} catch (error) {
			if (error.name !== "AbortError") tell({ failed: error.message });
			throw error;
		}
		if (!table.runtime?.page) await columnsDescribed(table.source, table.connection || "");
		tell({ queryId: [...new Set([result.leaf, result.rowTotals, result.columnTotals, result.grandTotal].map((part) => part?.queryId).filter(Boolean))].join(", ") });
		const known = [...(table.runtime?.availableColumns || []), ...(sheetColumnsShown(worksheet.name) || []), ...(describedSoFar(table.source, table.connection || "")?.values() || [])];
		try {
			return summaryAnswer(plan, result, { labelOf: labelIn(table, known), orderOf: (field) => orderOf(table.columnLayout, field) });
		} catch (error) {
			if (!(error instanceof SummaryRefusal)) throw error;
			return { refused: { summary: error.message, detail: error.detail } };
		}
	}, { everyRow: override });
}

// rowsInAll is how many rows a cut list's query has: the table's count when
// nothing narrows it, else one count of the rows that match. null when that is
// not known; the list is shown without it.
async function rowsInAll(worksheet, table, { source, search, searchColumns, filters, calculatedColumns }, signal) {
	if (!search && !filters.length) return table.runtime?.exactCount ?? table.runtime?.page?.approximateRows ?? null;
	try {
		const send = (url, init) => observedFetch(scopedFetchFor(table), url, init, () => readFrom(worksheet.id, true));
		const response = await send("/api/v1/matching-count", {
			method: "POST", headers: { "Content-Type": "application/json" }, signal,
			body: JSON.stringify({ source, search, searchColumns, filters, calculatedColumns }),
		});
		return response.ok ? (await response.json()).rows ?? null : null;
	} catch (error) {
		if (error.name === "AbortError") throw error;
		return null;
	}
}

// abandonList cancels a list no formula asks for any more.
export const abandonList = (key) => queue.cancel(key);

// unordered is a worksheet's query as far as a total of all its rows depends
// on it: not on their order, how many are read at a time, or, unless unique
// rows are of the columns shown, which columns those are.
function unordered({ sort, direction, thenBy, pageSize, columns, ...query }) {
	return query.unique ? { ...query, columns } : query;
}

// columnsOf is what a formula needs of another worksheet to name its columns
// by their letters. `reads` words what it does with them.
function columnsOf(sheet, reads) {
	const found = tableWorksheet(state.worksheets, sheet);
	if (!found) throw new Error("#REF!");
	const { worksheet, table } = found;
	const keys = letteredKeys(table);
	// A worksheet never shown has no columns yet: open it once.
	if (!keys.length) throw sheetError("#REF!", { summary: `${reads} of ${worksheet.name}, which has not been opened yet.`, detail: "Open that worksheet once, so its columns are known." });
	const keyOf = (letters) => {
		const key = keys[columnIndex(letters)];
		if (!key) throw missingColumn(worksheet.name, letters, keys, labelIn(table, sheetColumnsShown(worksheet.name) || []));
		return key;
	};
	return { worksheet, table, keys, keyOf, calculated: new Set((table.calculatedColumns || []).map((column) => column.key)), warehouse: table.runtime?.page?.supportsWarehouseFormulas === true };
}

// askOnce asks Snowflake a question of another worksheet unless it is being
// asked, after the large-table question when that is due. It always throws:
// #BUSY! until the answer is remembered, or #BLOCKED! when it was declined.
function askOnce(key, worksheet, facts, what, run, { batch = null, everyRow = false } = {}) {
	if (mayNotAsk()) throw stoppedError();
	if (declined.has(facts.source)) throw new Error("#BLOCKED!");
	const scan = sheetScanQuestion(facts, what, rerender);
	if (scan === "waiting") throw new Error("#BUSY!");
	if (scan) {
		if (!asking) {
			asking = true;
			queueMicrotask(() => askWhenIdle(scan)
				.then((agreed) => { if (!agreed) declined.add(facts.source); })
				.finally(() => { asking = false; rerender(); }));
		}
		throw new Error("#BUSY!");
	}
	if (remembered.isFull()) throw sheetError("#VALUE!", { summary: `asks nothing more of ${worksheet.name}: ${tooManyAnswers}.`, detail: "A pivot answers many totals in one query. Or keep fewer of these formulas on one sheet." });
	if (!queue.has(key)) {
		const question = {
			batch,
			ask: (signal) => run(sheetClient(worksheet.id, everyRow), signal),
			answered: (totals) => remembered.set(key, totals && !totals.unavailable ? { status: "ready", totals } : { status: "unsupported", reason: totals?.reason || "" }),
			failed: (error) => remembered.set(key, { status: "failed", error: error.message }),
		};
		if (!queue.join(key, question) && !askingAhead() && !queue.isFull()) queue.ask(key, question);
	}
	throw new Error("#BUSY!");
}

// isPlace says whether what is wanted of a column is one of its numbers by its
// place (a median, the 3rd largest) or how many of its values are different:
// columns together do not add up to it, and the loaded rows do not stand for it.
export const isPlace = (want) => typeof want === "number" || Boolean(want?.nth || want?.distinct);

// oneColumnAtATime is why a long range of several columns has no median: each
// column's is worked out by itself, and they do not add up.
export const oneColumnAtATime = () => sheetError("#VALUE!", { summary: "takes the median, a percentile, the largest or smallest, or the count of different values of one column at a time where it reads more rows than are loaded.", detail: "Work each column out in a cell of its own." });

// scanFacts is what the large-table question needs to know of another sheet.
export function scanFacts(table, everyRow = false) {
	const view = everyRow ? (everyRow === true ? {} : everyRow) : table.runtime || table.view || {};
	return {
		source: table.source,
		rows: table.runtime?.exactCount ?? table.runtime?.page?.approximateRows ?? null,
		warehouse: table.runtime?.page?.warehouse || "",
		narrowed: Boolean(view.search || view.filters?.length),
		connection: table.connection || "",
		info: describedSource(table.source, table.connection || "") || null,
	};
}

// sheetScanQuestion is the question before a read of another worksheet's
// table, or null. After a reload that table may not have been shown yet: its
// size, and that it is the demo's, are then asked for first ("waiting", until
// `again` is called), so the question can say them.
export function sheetScanQuestion(facts, what, again) {
	const question = largeScanQuestionFor(facts, what);
	if (!question || describedSource(facts.source, facts.connection) !== undefined) return question;
	describeSource(facts.source, facts.connection).finally(again);
	return "waiting";
}

function rerender() {
	state.formulaValueCache?.clear();
	actions.renderVirtualRows?.(true);
}

// allowSheetScanQuestion lets a formula typed in again ask once more about
// reading another worksheet's whole table, after it was declined or got no
// answer. It says whether there was one to forget.
export function allowSheetScanQuestion() {
	const again = remembered.forgetUnanswered() > 0 || declined.size > 0;
	declined.clear();
	return again;
}

// forgetSheetTotals drops what is known and the sessions asked through, when
// the connection changes and for tests.
export function forgetSheetTotals() {
	queue.cancelAll();
	remembered.clear();
	declined.clear();
	sessions.clear();
	clients.clear();
}
