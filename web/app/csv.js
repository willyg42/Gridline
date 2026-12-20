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

// exportFileLabel is the name an export file starts from. A worksheet the person
// named keeps its name; one still called "Worksheet 2" (or empty) is named after
// the table instead, so a download says what it holds. A filtered or searched
// export says so, since it is not the whole table.
export function exportFileLabel({ worksheetName = "", source = "", filtered = false } = {}) {
	const sheet = String(worksheetName).trim();
	const table = String(source).split(".").pop().replace(/^"+|"+$/g, "").trim();
	const generic = !sheet || /^(worksheet|sheet|page)\s*\d*$/i.test(sheet);
	const base = generic ? (table || sheet || "export") : sheet;
	return filtered ? `${base} filtered` : base;
}

// exportQualifier says when an export holds only part of the view, because the
// server caps pivot results.
export function exportQualifier({ pivotTruncated }) {
	if (pivotTruncated) return " (first 500 pivot cells)";
	return "";
}
