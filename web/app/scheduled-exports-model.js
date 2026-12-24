// Scheduled exports, without the page: how a schedule is described in the
// list and what is sent to save one. The server owns the timing and the runs;
// these only say what it reports.

export const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// clockText shows "07:30" as the reader's locale writes a time of day.
export function clockText(at, locale) {
	const [hour, minute] = String(at || "").split(":").map(Number);
	if (!Number.isInteger(hour) || !Number.isInteger(minute)) return at || "";
	return new Date(2000, 0, 1, hour, minute).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

// cadenceText says when a schedule runs: "Every weekday at 7:30 AM".
export function cadenceText(schedule, locale) {
	const time = clockText(schedule.at, locale);
	if (schedule.every === "weekday") return `Every weekday at ${time}`;
	if (schedule.every === "week") return `Every ${weekdayNames[schedule.weekday] || "week"} at ${time}`;
	return `Every day at ${time}`;
}

function whenText(value, locale) {
	const moment = new Date(value);
	if (Number.isNaN(moment.getTime())) return "";
	return moment.toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// scheduleDetail is the line under a schedule's name: when it runs, when it
// runs next, and how the last run went.
export function scheduleDetail(schedule, formatNumber, locale) {
	const sheets = packSheets(schedule).length;
	const format = String(schedule.request?.format || "csv").toUpperCase();
	const parts = [cadenceText(schedule, locale), sheets > 1 ? `${format}, ${sheets} sheets` : format];
	const next = whenText(schedule.next, locale);
	if (next) parts.push(`next ${next}`);
	if (schedule.waiting) parts.push(schedule.waiting);
	if (schedule.lastRun) {
		const rows = schedule.lastFile ? `, ${formatNumber(schedule.lastRows || 0)} ${schedule.lastRows === 1 ? "row" : "rows"}` : "";
		parts.push(`last run ${whenText(schedule.lastRun, locale)}: ${schedule.lastOutcome || "unknown"}${rows}`);
		// The warehouse query it read, to look it up in the warehouse's history.
		if (schedule.lastQueryId) parts.push(`query ${schedule.lastQueryId}`);
	} else {
		parts.push("not run yet");
	}
	return parts.join(" · ");
}

// sourceText names what a schedule exports.
export function sourceText(schedule) {
	const request = schedule.request || {};
	const source = String(request.pivot?.source || request.source || "").split(".").at(-1);
	const what = request.pivot ? `Pivot of ${source}` : source;
	const more = (schedule.sheets || []).length;
	const all = more ? `${what} and ${more} more ${more === 1 ? "sheet" : "sheets"}` : what;
	return schedule.connection ? `${all}, on ${schedule.connection}` : all;
}

// The most sheets one scheduled Excel file holds, as the server allows.
export const maximumPackSheets = 10;

// packSheets are the sheets a scheduled export writes, in order: its own
// (named for the schedule unless named when it was made) and any added
// since, each with the index that removes it (the first has none).
export function packSheets(schedule) {
	const first = { name: schedule.sheet || schedule.name, index: -1 };
	return [first, ...(schedule.sheets || []).map((sheet, index) => ({ name: sheet.name, index }))];
}

// addSheetProblem says why the view showing cannot be added to a schedule as
// another sheet, or "" when it can: only an Excel file has sheets.
export function addSheetProblem(schedule) {
	if (schedule.request?.format !== "xlsx") return "Only an Excel (.xlsx) schedule can hold more sheets";
	if (packSheets(schedule).length >= maximumPackSheets) return `A scheduled Excel file holds at most ${maximumPackSheets} sheets`;
	return "";
}

// pivotSheetName names a pivot's sheet by its fields: "Region by Month", or
// "Region, Status" with no column field, or "Grand total" with neither.
export function pivotSheetName(rowLabels, columnLabels) {
	const rows = rowLabels.filter(Boolean).join(", ");
	const columns = columnLabels.filter(Boolean).join(", ");
	if (rows && columns) return `${rows} by ${columns}`;
	return rows || (columns ? `By ${columns}` : "Grand total");
}

// packSheetName names the sheet of what is showing as its worksheet tab is
// named, as a workbook's sheets are; a tab still under its starting name
// ("Worksheet 2", "Pivot") says less than the fields, so `fallback` names it.
export function packSheetName(worksheetName, fallback) {
	const name = String(worksheetName || "").trim();
	return !name || /^(worksheet|sheet|pivot)( \d+)?$/i.test(name) ? fallback : name;
}

// uniqueSheetName is a name no sheet of the pack has yet, ignoring case:
// "Region" again becomes "Region (2)".
export function uniqueSheetName(name, schedule) {
	const taken = new Set(packSheets(schedule).map((sheet) => sheet.name.toLowerCase()));
	let candidate = name;
	for (let count = 2; taken.has(candidate.toLowerCase()); count += 1) candidate = `${name} (${count})`;
	return candidate;
}

// scheduleBody is what is sent to save a schedule: its sheet's name is sent
// too, for when more sheets are added to it.
export function scheduleBody({ name, every, weekday, at }, definition, sheet = "") {
	const body = { name: String(name || "").trim(), every, weekday: every === "week" ? Number(weekday) : 0, at, export: definition };
	if (String(sheet).trim()) body.sheet = String(sheet).trim();
	return body;
}

// scheduleFormProblem is what is wrong with the form, before it is sent.
export function scheduleFormProblem({ name, at }) {
	if (!String(name || "").trim()) return "Name the scheduled export.";
	if (!/^\d{2}:\d{2}$/.test(String(at || ""))) return "Choose the time it runs.";
	return "";
}

// pivotFileNote says where a pivot's file differs from the pivot, or what it
// works out on each run: partial periods left out, and ways of showing a value
// that are written as plain values. "" when the file matches the pivot.
export function pivotFileNote({ wholePeriods = false, plain = [], leftOut = "" } = {}) {
	const notes = [];
	if (leftOut) notes.push(leftOut);
	if (wholePeriods) notes.push("Partial periods are left out, worked out again on each run.");
	if (plain.length) notes.push(`${plain.join(" and ")} ${plain.length === 1 ? "is" : "are"} written as plain values; the headings say so.`);
	return notes.join(" ");
}
