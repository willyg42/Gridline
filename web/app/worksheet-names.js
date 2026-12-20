// Naming and ordering rules for worksheets. Pure functions.
import { splitDimension } from "./field-keys.js";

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
	return path.flatMap(({ dimension, value }) => {
		const { column, bucket } = splitDimension(dimension);
		if (isBlank(value)) return [{ column, operator: "is_blank", value: "" }];
		if (bucket) {
			const range = bucketRange(String(value), bucket);
			if (range) return [{ column, operator: "between", value: range[0], valueTo: range[1] }];
		}
		return [{ column, operator: "equals", value: String(value) }];
	});
}

// bucketRange is the first and last day (ISO dates) of the bucket that starts on
// the given date, or null when the value is not a date.
export function bucketRange(value, bucket) {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
	if (!match) return null;
	const start = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
	const months = { month: 1, quarter: 3, year: 12 }[bucket];
	const end = new Date(start);
	if (bucket === "week") end.setUTCDate(end.getUTCDate() + 6);
	else if (months) { end.setUTCMonth(end.getUTCMonth() + months); end.setUTCDate(end.getUTCDate() - 1); }
	const iso = (day) => day.toISOString().slice(0, 10);
	return [iso(start), iso(end)];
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

// duplicatedWorksheet is a copy of a worksheet with new ids, named "<name> copy"
// (numbered if that is taken). Every id inside it, including ones other objects
// point at, is replaced, so the copy shares nothing with the original.
export function duplicatedWorksheet(sheet, existingNames, makeId) {
	let text = JSON.stringify(sheet);
	const ids = new Set([sheet.id, ...(sheet.objects || []).map((object) => object.id)].filter(Boolean));
	for (const id of ids) text = text.split(JSON.stringify(id)).join(JSON.stringify(makeId()));
	const copy = JSON.parse(text);
	// What the original had loaded is runtime state; the copy starts fresh.
	for (const object of copy.objects || []) delete object.runtime;
	copy.name = uniqueWorksheetName(`${String(sheet.name).slice(0, maximumNameLength - 5)} copy`, existingNames);
	return copy;
}

// movedWorksheets is the list with the sheet at index moved by delta places,
// stopping at either end.
export function movedWorksheets(sheets, index, delta) {
	const target = Math.max(0, Math.min(sheets.length - 1, index + delta));
	if (index < 0 || index >= sheets.length || target === index) return sheets;
	const next = [...sheets];
	const [moved] = next.splice(index, 1);
	next.splice(target, 0, moved);
	return next;
}

// worksheetMenuItems is what the tab's right-click menu offers.
export function worksheetMenuItems(index, count) {
	return [
		{ id: "rename", label: "Rename" },
		{ id: "duplicate", label: "Duplicate" },
		{ id: "move-left", label: "Move left", disabled: index <= 0 },
		{ id: "move-right", label: "Move right", disabled: index >= count - 1 },
		{ id: "delete", label: "Delete…", disabled: count <= 1 },
	];
}
