// Turning a block of cells into the tab-separated text spreadsheets exchange.
// Pure functions; the caller supplies how to read a cell.

// formatTSVValue quotes a value when it contains a tab, newline, or quote, and
// doubles embedded quotes, so the text round-trips through paste. A worked-out
// number is copied at 15 significant digits, as its cell shows it: =0.1+0.2
// copies as 0.3, not 0.30000000000000004.
export function formatTSVValue(value) {
	if (value === null || value === undefined) return "";
	const text = typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value) ? String(Number(value.toPrecision(15))) : String(value);
	return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// selectionToTSV builds the clipboard text for an inclusive cell range. Rows end
// with CRLF, matching what spreadsheets put on the clipboard.
export function selectionToTSV(bounds, getValue) {
	const lines = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		const values = [];
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			values.push(formatTSVValue(getValue(row, column)));
		}
		lines.push(values.join("\t"));
	}
	return {
		text: lines.join("\r\n"),
		cells: (bounds.endRow - bounds.startRow + 1) * (bounds.endColumn - bounds.startColumn + 1),
	};
}
