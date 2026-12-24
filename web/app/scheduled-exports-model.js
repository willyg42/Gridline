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
	const parts = [cadenceText(schedule, locale), String(schedule.request?.format || "csv").toUpperCase()];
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
	return schedule.connection ? `${what}, on ${schedule.connection}` : what;
}

// scheduleBody is what is sent to save a schedule.
export function scheduleBody({ name, every, weekday, at }, definition) {
	return { name: String(name || "").trim(), every, weekday: every === "week" ? Number(weekday) : 0, at, export: definition };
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
