// Saving the workbook to browser storage, and opening a summary cell's detail
// rows as a new worksheet.
import { WORKBOOK_VERSION, createDetailWorksheet, defaultWorksheetView, serializeWorkbook } from "./globals.js";
import { workbookStorageKey, state } from "./state.js";
import { showToast } from "./toast.js";
import { pivotFiltersForRequest } from "./pivot-draft.js";
import { activeConnectedTable } from "./workbook-access.js";
import { drillDetailFilters, drillDetailName, nextWorksheetNumber, uniqueWorksheetName } from "./worksheet-names.js";
import { saveWorksheetTable, switchWorksheet } from "./worksheets.js";

export function persistWorkbook() {
	saveWorksheetTable();
	try {
		localStorage.setItem(workbookStorageKey, JSON.stringify(serializeWorkbook({
			version: WORKBOOK_VERSION,
			activeWorksheetId: state.activeWorksheetId,
			worksheets: state.worksheets,
		})));
	} catch (error) {
		console.warn("Workbook persistence failed", error);
		showToast("This workbook is too large for browser storage. Recent layout or formula changes may not persist.");
	}
}

export function drillThroughPath(path, options = {}) {
	const detailFilters = drillDetailFilters(path);
	const name = uniqueWorksheetName(drillDetailName(path), state.worksheets.map((worksheet) => worksheet.name));
	const sheet = createDetailWorksheet({
		index: nextWorksheetNumber(state.worksheets),
		name,
		tableName: `${activeConnectedTable()?.name || "Connected table"} detail`,
		source: state.source,
		columnLayout: state.columnLayout,
		view: {
			...defaultWorksheetView(),
			sort: state.sort,
			direction: state.direction,
			search: state.search,
			filters: [...structuredClone(state.filters), ...pivotFiltersForRequest(state.pivot?.filters), ...detailFilters],
			pageSize: state.pageSize,
		},
		calculatedColumns: state.calculatedColumns,
	});
	state.worksheets.push(sheet);
	if (options.truncated) showToast("The summary is truncated; opening the selected cell’s complete detail rows");
	switchWorksheet(sheet.id);
}
