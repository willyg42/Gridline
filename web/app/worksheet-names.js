// Naming and ordering rules for worksheets. Pure functions.
import { bandRange, isCalendarBucket, isFiscalBucket, splitDimension } from "./field-keys.js";
import { periodText } from "./globals.js";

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
	return path.map(({ value, label }) => (isBlank(value) ? "Blank" : String(label || value))).join(" · ").slice(0, maximumNameLength) || "All detail";
}

// drillDetailFilters turns a drill path into the filters that select its rows.
export function drillDetailFilters(path) {
	return path.flatMap(({ dimension, value }) => {
		const { column, bucket } = splitDimension(dimension);
		if (isBlank(value)) return [{ column, operator: "is_blank", value: "" }];
		if (isCalendarBucket(bucket)) return [{ column, operator: bucket === "weekday" ? "on_weekday" : "in_month", value: periodText(value, dimension) ?? String(value) }];
		const band = bandRange(value, bucket);
		if (band) return [...(band.from === null ? [] : [{ column, operator: "greater_than_or_equal", value: String(band.from) }]), ...(band.to === null ? [] : [{ column, operator: "less_than", value: String(band.to) }])];
		if (bucket) {
			const range = bucketRange(String(value), bucket);
			if (range) return [{ column, operator: "between", value: range[0], valueTo: range[1] }];
		}
		return [{ column, operator: "equals", value: String(value) }];
	});
}

// withoutRepeats keeps one of each filter that is the same condition as an
// earlier one (column, operator, values and group), so drilling into
// West on a sheet already filtered to West shows "Region Equals West" once.
export function withoutRepeats(filters) {
	const seen = new Set();
	return filters.filter((filter) => {
		const key = conditionKey(filter);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

// conditionKey is what a filter asks, whatever way it was made: a sheet's
// own filter carries its group ("group-1") and a drill-down's does not, and a
// list of one value (Is one of West) asks the same as Equals West.
function conditionKey(filter) {
	const { id, group, groupLogic, values, ...condition } = filter || {};
	void id;
	const list = condition.operator === "in_list" && Array.isArray(values) && values.length === 1;
	const asked = list ? { ...condition, operator: "equals", value: String(values[0]) } : { ...condition, ...(values?.length ? { values } : {}) };
	if (!asked.value) delete asked.value;
	if (!asked.valueTo) delete asked.valueTo;
	const shown = { ...asked, group: group || "group-1", groupLogic: groupLogic === "or" ? "or" : "and" };
	return JSON.stringify(Object.keys(shown).sort().map((name) => [name, shown[name]]));
}

// bucketRange is the first and last day (ISO dates) of the bucket that starts on
// the given date, or null when the value is not a date.
export function bucketRange(value, bucket) {
	if (isFiscalBucket(bucket)) return fiscalRange(value, bucket);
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

// fiscalRange is the first and last day of the fiscal year, quarter or period a label
// such as "FY2027 Q1" names, for the start month in its bucket ("fq4"); null if the label does not fit.
function fiscalRange(value, bucket) {
	const match = /^FY(\d{4})(?: Q([1-4])| P(0[1-9]|1[0-2]))?$/.exec(value);
	const kind = /^f([yqp])(\d+)$/.exec(bucket);
	if (!match || !kind) return null;
	const startMonth = Number(kind[2]);
	const year = Number(match[1]) - (startMonth > 1 ? 1 : 0);
	let first = year * 12 + (startMonth - 1);
	let months = 12;
	if (kind[1] === "q" && match[2] && !match[3]) { first += (Number(match[2]) - 1) * 3; months = 3; }
	else if (kind[1] === "p" && match[3]) { first += Number(match[3]) - 1; months = 1; }
	else if (kind[1] !== "y" || match[2] || match[3]) return null;
	const start = new Date(Date.UTC(Math.floor(first / 12), first % 12, 1));
	const end = new Date(Date.UTC(Math.floor((first + months) / 12), (first + months) % 12, 0));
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

// cancelledWorksheetTarget is the sheet to go back to when a sheet just added
// with + is cancelled before it has any data: the sheet that was open before,
// or null when there is nothing to cancel (another sheet is showing, the sheet
// it came from has gone, or the new sheet is the only one).
export function cancelledWorksheetTarget(worksheets, added, activeId, hasData) {
	if (!added || added.id !== activeId || hasData || worksheets.length < 2) return null;
	if (!worksheets.some((sheet) => sheet.id === added.id)) return null;
	return worksheets.some((sheet) => sheet.id === added.returnTo) ? added.returnTo : null;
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
export function worksheetMenuItems(index, count, isProtected = false) {
	return [
		{ id: "rename", label: "Rename" },
		{ id: "duplicate", label: "Duplicate" },
		isProtected ? { id: "unprotect", label: "Unprotect sheet" } : { id: "protect", label: "Protect sheet…" },
		{ id: "move-left", label: "Move left", disabled: index <= 0, reason: "This is the first worksheet" },
		{ id: "move-right", label: "Move right", disabled: index >= count - 1, reason: "This is the last worksheet" },
		{ id: "delete", label: "Delete…", disabled: count <= 1, reason: "A workbook must contain at least one worksheet" },
	];
}
