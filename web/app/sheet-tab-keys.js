// Keys for the worksheet tabs, as in a spreadsheet: arrows move along the
// tabs (Enter or Space opens one), and Ctrl+Page Down or Ctrl+Page Up opens
// the next or the previous sheet from anywhere. Pure: worksheets.js acts.

// tabMove is the tab a key moves to from `index` among `count` tabs, wrapping
// at the ends as a tab list does, or null for a key that is not a move.
export function tabMove(key, index, count) {
	if (count < 1) return null;
	switch (key) {
		case "ArrowRight": return (index + 1) % count;
		case "ArrowLeft": return (index - 1 + count) % count;
		case "Home": return 0;
		case "End": return count - 1;
		default: return null;
	}
}

// sheetStep is +1 for the next sheet and -1 for the previous one when a press
// asks for it (Ctrl+Page Down or Up, also with Shift, which some browsers
// keep Ctrl alone for), else 0. A sheet never wraps: the last stays last.
export function sheetStep(event) {
	if (!(event.ctrlKey || event.metaKey) || event.altKey) return 0;
	if (event.key === "PageDown") return 1;
	if (event.key === "PageUp") return -1;
	return 0;
}

// adjacentSheet is the id of the sheet `step` away from the active one, or ""
// at either end.
export function adjacentSheet(sheets, activeId, step) {
	const index = sheets.findIndex((sheet) => sheet.id === activeId);
	const next = sheets[index + step];
	return index >= 0 && step && next ? next.id : "";
}

// pageTitle names the open sheet in the browser's title, as a spreadsheet's
// window names its file: "Pivot - Weekly pack - Gridline".
export function pageTitle(worksheet, workbook = "") {
	return [worksheet, workbook, "Gridline"].map((part) => String(part || "").trim()).filter(Boolean).join(" - ");
}
