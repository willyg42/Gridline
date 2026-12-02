// Turning a block of cells into the tab-separated text spreadsheets exchange.
// Pure functions; the caller supplies how to read a cell.

// formatTSVValue quotes a value when it contains a tab, newline, or quote, and
// doubles embedded quotes, so the text round-trips through paste.
export function formatTSVValue(value) {
	if (value === null || value === undefined) return "";
	const text = String(value);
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
