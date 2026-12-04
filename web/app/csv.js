// Building CSV text and file names for "Export view". Pure functions.

// Every value is quoted and embedded quotes are doubled, so any text (commas,
// newlines, quotes) survives a round trip into a spreadsheet.
export function escapeCsvField(value) {
	return `"${String(value).replaceAll('"', '""')}"`;
}

// buildCsv joins a header row and data rows (arrays of raw values) with newlines.
export function buildCsv(headers, rows) {
	const line = (values) => values.map(escapeCsvField).join(",");
	return [line(headers), ...rows.map(line)].join("\n");
}

// csvFileName makes a safe file name from a worksheet name.
export function csvFileName(worksheetName) {
	const safe = worksheetName.replace(/[^a-z0-9_-]+/gi, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "") || "page-1";
	return `${safe}.csv`;
}

// exportQualifier says when an export holds only part of the view, because the
// server caps group and pivot results.
export function exportQualifier({ groupTruncated, pivotTruncated }) {
	if (groupTruncated) return " (first 500 groups)";
	if (pivotTruncated) return " (first 500 pivot cells)";
	return "";
}
