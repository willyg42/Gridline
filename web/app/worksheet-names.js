// Naming and ordering rules for worksheets. Pure functions.

// nextWorksheetNumber is one more than the highest "Worksheet N" in use, so a
// new sheet never collides with an existing default name. Renamed sheets do not
// count, which means their number can be reused.
export function nextWorksheetNumber(worksheets) {
	const numbers = worksheets.map((sheet) => Number(sheet.name.match(/^Worksheet (\d+)$/)?.[1] || 0));
	return Math.max(0, ...numbers) + 1;
}

const maximumNameLength = 60;

// uniqueWorksheetName appends " (2)", " (3)", ... until the name is not taken
// (ignoring case), shortening the base so the result still fits.
export function uniqueWorksheetName(baseName, existingNames) {
	const taken = new Set([...existingNames].map((name) => name.toLowerCase()));
	let name = baseName;
	for (let suffix = 2; taken.has(name.toLowerCase()); suffix += 1) {
		const addition = ` (${suffix})`;
		name = `${baseName.slice(0, maximumNameLength - addition.length)}${addition}`;
	}
	return name;
}

const isBlank = (value) => value === null || value === undefined || value === "";

// drillDetailName names the worksheet opened by drilling into a summary cell
// after the path of values that led to it.
export function drillDetailName(path) {
	return path.map(({ value }) => (isBlank(value) ? "Blank" : String(value))).join(" · ").slice(0, maximumNameLength) || "All detail";
}

// drillDetailFilters turns a drill path into the filters that select its rows.
export function drillDetailFilters(path) {
	return path.map(({ dimension, value }) => (isBlank(value)
		? { column: dimension, operator: "is_blank", value: "" }
		: { column: dimension, operator: "equals", value: String(value) }));
}

// renamedWorksheetName is the trimmed new name, or null when the input is blank
// (a blank rename is ignored).
export function renamedWorksheetName(input) {
	const name = String(input).trim();
	return name || null;
}

// worksheetAfterDelete is the sheet to show once the sheet at `deletedIndex`
// has been removed from `remaining`: the one that took its place, or the last.
export function worksheetAfterDelete(remaining, deletedIndex) {
	return remaining[Math.min(deletedIndex, remaining.length - 1)];
}
