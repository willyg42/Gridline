// The browser's title names the open worksheet and the saved workbook, as a
// spreadsheet's window names its file, so a window list or a screen reader
// says which sheet this is.
import { pageTitle } from "./sheet-tab-keys.js";

let worksheet = "";
let workbook = "";

function apply() {
	if (globalThis.document) globalThis.document.title = pageTitle(worksheet, workbook);
}

export function titleWorksheet(name) {
	worksheet = name || "";
	apply();
}

export function titleWorkbook(name) {
	workbook = name || "";
	apply();
}
