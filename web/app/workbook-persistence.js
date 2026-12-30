// Saving the workbook to browser storage, and opening a summary cell's detail
// rows as a new worksheet.
import { WORKBOOK_VERSION, connectedTableForWorksheet, createDetailWorksheet, defaultWorksheetView, serializeWorkbook, workbookStore } from "./globals.js";
import { freshRuntime } from "./worksheet-state.js";
import { workbookStorageKey, state } from "./state.js";
import { showToast } from "./toast.js";
import { pivotFiltersForRequest } from "./pivot-draft.js";
import { activeConnectedTable } from "./workbook-access.js";
import { shownScope } from "./pivot-scope.js";
import { uniqueRowsChange } from "./unique-rows-model.js";
import { drillDetailFilters, withoutRepeats, drillDetailName, nextWorksheetNumber, uniqueWorksheetName } from "./worksheet-names.js";
import { saveWorksheetTable, switchWorksheet } from "./worksheets.js";
import { noteBrowserStore, scheduleAutosave } from "./workbook-autosave.js";

let lastWrite = Promise.resolve();
// The workbook being written, until it is stored.
let unwritten = null;
// True once another workbook has replaced this one, just before the reload.
let replaced = false;

// persistHooks run once the workbook holds what is on screen.
export const persistHooks = [];

// persistWorkbook stores the workbook as it is now. The write finishes in the
// background, in order with earlier writes; await workbookWritten() before
// anything that reloads the page.
export function persistWorkbook() {
	saveWorksheetTable();
	for (const hook of persistHooks) hook();
	const text = JSON.stringify(serializeWorkbook({
		version: WORKBOOK_VERSION,
		activeWorksheetId: state.activeWorksheetId,
		worksheets: state.worksheets,
	}, { shared: true }));
	unwritten = text;
	lastWrite = lastWrite.then(() => workbookStore.setItem(workbookStorageKey, text)).then(() => {
		if (unwritten === text) unwritten = null;
		noteBrowserStore(true);
	}).catch((error) => {
		noteBrowserStore(false);
		console.warn("Workbook persistence failed", error);
		showToast("This workbook could not be stored in the browser. Recent layout or formula changes may not persist.");
	});
	scheduleAutosave();
	return lastWrite;
}

export function workbookWritten() {
	return lastWrite;
}

// keepLastChange runs as the page goes (a reload, a closed tab): a change made
// just before is still being written, which stops with the page, so it is kept
// at once where the next visit reads it first.
export function keepLastChange() {
	if (unwritten !== null && !replaced) workbookStore.keepUnfinished(workbookStorageKey, unwritten);
}

// Local storage holds about five million characters, the last change with it.
const unfinishedLimit = 4_000_000;

// changeWouldBeLost says a change is still being stored and is too large for
// keepLastChange, so leaving the page now would lose it.
export const changeWouldBeLost = () => unwritten !== null && !replaced && unwritten.length > unfinishedLimit;

// workbookReplaced says the stored workbook is now another one, so nothing more
// of this one is to be kept as the page reloads.
export function workbookReplaced() {
	replaced = true;
}

export function drillThroughPath(path, options = {}) {
	const detailFilters = drillDetailFilters(path);
	const name = uniqueWorksheetName(drillDetailName(path), state.worksheets.map((worksheet) => worksheet.name));
	// The rows behind the figure that was chosen, though the pivot is out of date.
	const { search, searchColumns, filters } = shownScope(state);
	const sheet = createDetailWorksheet({
		index: nextWorksheetNumber(state.worksheets),
		name,
		tableName: `${activeConnectedTable()?.name || "Connected table"} detail`,
		source: state.source,
		connection: activeConnectedTable()?.connection || "",
		asOf: activeConnectedTable()?.asOf || "",
		autoRefreshMinutes: activeConnectedTable()?.autoRefreshMinutes || 0,
		columnLayout: state.columnLayout,
		view: {
			...defaultWorksheetView(),
			sort: state.sort,
			direction: state.direction,
			thenBy: structuredClone(state.thenBy),
			search,
			searchColumns,
			filters: withoutRepeats([...filters, ...pivotFiltersForRequest(state.pivot?.filters), ...detailFilters]),
			pageSize: state.pageSize,
		},
		calculatedColumns: state.calculatedColumns,
		conditionalFormats: state.conditionalFormats,
		validations: state.validations,
	});
	state.worksheets.push(sheet);
	if (options.truncated) showToast("The summary is truncated; opening the selected cell’s complete detail rows");
	switchWorksheet(sheet.id);
}

// pivotTableName names the table of a new pivot worksheet after the one it
// summarizes: "SALES pivot", not "SALES pivot pivot" when made from a pivot
// worksheet.
export function pivotTableName(name) {
	const base = String(name || "").trim() || "Connected table";
	return /\spivot$/i.test(base) ? base : `${base} pivot`;
}

// insertPivotWorksheet adds a worksheet beside the current one with the same
// source, filters and calculated columns, and no pivot yet, and shows it. The
// new worksheet takes the current search as its own, and the current one's
// filters until its pivot is built (see pivot-follow.js). The current worksheet is left as it was.
export function insertPivotWorksheet() {
	const names = state.worksheets.map((worksheet) => worksheet.name);
	// A pivot reads every row, so a unique-rows sheet's filter on its row
	// count (a column the pivot's table does not have) stays behind. The
	// sort stays behind too: a pivot orders its own rows, and the page read
	// for the new sheet's columns is then a plain read of the first rows,
	// not a sort of the whole table in the warehouse.
	const { filters } = state.unique ? uniqueRowsChange({ ...state, unique: true }) : state;
	const sheet = createDetailWorksheet({
		index: nextWorksheetNumber(state.worksheets),
		name: uniqueWorksheetName("Pivot", names),
		tableName: pivotTableName(activeConnectedTable()?.name),
		source: state.source,
		connection: activeConnectedTable()?.connection || "",
		asOf: activeConnectedTable()?.asOf || "",
		autoRefreshMinutes: activeConnectedTable()?.autoRefreshMinutes || 0,
		columnLayout: state.columnLayout,
		view: { ...defaultWorksheetView(), search: state.search, searchColumns: [...state.searchColumns], filters: structuredClone(filters), pageSize: state.pageSize },
		calculatedColumns: state.calculatedColumns,
		followsWorksheetId: state.activeWorksheetId,
		pivotSheet: true,
	});
	// A pivot sheet shows a pivot, or the prompt to build one, never its rows:
	// it needs the columns of a page, not its rows. This sheet's page, read
	// over the same rows, is handed over so making the sheet asks nothing of
	// Snowflake. It is marked as read for the pivot, so removing the pivot
	// reads the rows again in the new sheet's own order.
	const table = connectedTableForWorksheet(sheet);
	if (state.page && !state.unique && table) {
		// Read when its data sheet was, and counted the same: the rows are the
		// same, so it does not say "Not queried yet" or count again.
		const from = activeConnectedTable();
		if (from?.lastRefreshedAt) table.lastRefreshedAt = from.lastRefreshedAt;
		if (from?.lastQueryId) table.lastQueryId = from.lastQueryId;
		table.runtime = {
			...freshRuntime({ view: table.view, columnLayout: table.columnLayout }),
			exactCount: state.exactCount,
			countState: state.exactCount !== null ? state.countState : "idle",
			page: { ...state.page, readForPivot: true },
			availableColumns: state.availableColumns,
			pageSegments: [...(state.pageSegments || [])],
			pageRowNumbers: [...(state.pageRowNumbers || [])],
		};
	}
	state.worksheets.push(sheet);
	switchWorksheet(sheet.id);
}
