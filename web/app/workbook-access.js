// The worksheet and connected table the user is looking at.
import { connectedTableForWorksheet } from "./globals.js";
import { state } from "./state.js";

export function activeWorksheet() {
	return state.worksheets.find((sheet) => sheet.id === state.activeWorksheetId);
}

export function activeConnectedTable() {
	return connectedTableForWorksheet(activeWorksheet());
}
