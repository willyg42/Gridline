// The worksheet and connected table the user is looking at.
import { connectedTableForWorksheet } from "./globals.js";
import { state } from "./state.js";

export function activeWorksheet() {
	return state.worksheets.find((sheet) => sheet.id === state.activeWorksheetId);
}

export function activeConnectedTable() {
	return connectedTableForWorksheet(activeWorksheet());
}

// tableReadKey names the data a pivot result was read from: its table, as of
// the time the table is pinned to, if any.
export function tableReadKey(result) {
	const table = activeConnectedTable();
	return JSON.stringify([result?.source || table?.source || "", table?.asOf || ""]);
}
