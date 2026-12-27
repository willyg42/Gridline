// Scheduled exports, without the page: how a schedule is described in the
// list and what is sent to save one. The server owns the timing and the runs;
// these only say what it reports.

import { describeFilter, hasFixedDates } from "./filter-model.js";
import { latestPeriodsNote } from "./latest-periods.js";

export const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// clockText shows "07:30" as the reader's locale writes a time of day.
export function clockText(at, locale) {
	const [hour, minute] = String(at || "").split(":").map(Number);
	if (!Number.isInteger(hour) || !Number.isInteger(minute)) return at || "";
	return new Date(2000, 0, 1, hour, minute).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

// lastDayOfMonth is a monthly schedule's day for the month's last day.
export const lastDayOfMonth = -1;

// ordinal is "1st", "2nd", "23rd".
export function ordinal(day) {
	const tens = day % 100;
	const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[day % 10] || "th");
	return `${day}${suffix}`;
}

// cadenceText says when a schedule runs: "Every weekday at 7:30 AM".
export function cadenceText(schedule, locale) {
	const time = clockText(schedule.at, locale);
	if (schedule.every === "weekday") return `Every weekday at ${time}`;
	if (schedule.every === "week") return `Every ${weekdayNames[schedule.weekday] || "week"} at ${time}`;
	if (schedule.every === "month") {
		const day = Number(schedule.monthDay);
		if (day === lastDayOfMonth) return `On the last day of every month at ${time}`;
		// A day some months lack runs on their last day instead.
		const short = day > 28 ? " (or the month's last day)" : "";
		return `On the ${ordinal(day)} of every month${short} at ${time}`;
	}
	return `Every day at ${time}`;
}

function whenText(value, locale) {
	const moment = new Date(value);
	if (Number.isNaN(moment.getTime())) return "";
	return moment.toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// scheduleDetail is the line under a schedule's name: when it runs, when it
// runs next, and how the last run went, or that it is running now.
export function scheduleDetail(schedule, formatNumber, locale, { running = false } = {}) {
	const sheets = packSheets(schedule).length;
	const format = String(schedule.request?.format || "csv").toUpperCase();
	const parts = [cadenceText(schedule, locale), sheets > 1 ? `${format}, ${sheets} sheets` : format];
	const next = whenText(schedule.next, locale);
	if (next) parts.push(`next ${next}`);
	if (running) {
		parts.push("running now: reading the table in Snowflake and writing the file");
		return parts.join(" · ");
	}
	if (schedule.waiting) parts.push(schedule.waiting);
	if (schedule.lastRun) {
		const rows = schedule.lastFile ? `, ${formatNumber(schedule.lastRows || 0)} ${schedule.lastRows === 1 ? "row" : "rows"}` : "";
		parts.push(`last run ${whenText(schedule.lastRun, locale)}: ${schedule.lastOutcome || "unknown"}${rows}`);
		// The warehouse query it read, to look it up in the warehouse's history.
		if (schedule.lastQueryId) parts.push(`query ${schedule.lastQueryId}`);
		// A file not emailed has its own line (emailProblem), to be noticed.
		// Sent to the people the row names already: "emailed", not them again.
		if (schedule.lastEmailed && !emailProblem(schedule)) parts.push(schedule.lastEmailed === `Emailed to ${(schedule.emailTo || []).join(", ")}` ? "emailed" : schedule.lastEmailed);
	} else {
		parts.push("not run yet");
	}
	return parts.join(" · ");
}

// ownerText says who made a schedule and when: "Made by ANA on Dec 1, 2026",
// or "Made Dec 1, 2026" on demo data, where no one is signed in.
export function ownerText(schedule, locale) {
	const moment = new Date(schedule?.created);
	const day = Number.isNaN(moment.getTime()) ? "" : moment.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
	const who = String(schedule?.createdBy || "").trim();
	if (who) return day ? `Made by ${who} on ${day}` : `Made by ${who}`;
	return day ? `Made ${day}` : "";
}

// runLines are a schedule's kept runs, newest first, one line each: when,
// how it went, its rows, whether it was a Run now, and whom it emailed.
export function runLines(schedule, formatNumber, locale) {
	return (schedule?.runs || []).map((run) => {
		const parts = [`${whenText(run.at, locale)}: ${run.outcome || "unknown"}`];
		const rows = `${formatNumber(run.rows || 0)} ${run.rows === 1 ? "row" : "rows"}`;
		// "cut short at the row limit (5,000 rows)" says it already.
		if (run.file && !String(run.outcome || "").includes(rows)) parts.push(rows);
		if (run.runNow) parts.push("Run now");
		if (run.emailed) parts.push(run.emailed);
		// The fields that run sent, so a column restricted since shows when it left.
		// A pack says it sheet by sheet, each with the columns it was filtered by.
		const filtered = (names) => (names?.length ? `filtered by ${names.join(", ")}` : "");
		if (run.sheets?.length) {
			for (const sheet of run.sheets) parts.push(`${sheet.name}: ${[(sheet.columns || []).join(", "), filtered(sheet.filteredBy)].filter(Boolean).join("; ")}`);
			return parts.join(" · ");
		}
		if (run.columns?.length) parts.push(`Columns: ${run.columns.join(", ")}`);
		if (run.filteredBy?.length) parts.push(`Filtered by: ${run.filteredBy.join(", ")}`);
		return parts.join(" · ");
	});
}

// emailProblem is why the last run's file was not emailed, or "". A run
// with no rows that was not emailed because the schedule says so is not a
// problem: it is told in the detail like any other result.
export function emailProblem(schedule) {
	const text = String(schedule?.lastEmailed || "");
	return text.startsWith("Not emailed") && !text.endsWith(", as asked") ? text : "";
}

// emailToText names whom a schedule emails, for its row; "" when no one.
export function emailToText(schedule) {
	const to = schedule.emailTo || [];
	if (!to.length) return "";
	const people = to.length <= 3 ? to.join(", ") : `${to.slice(0, 2).join(", ")} and ${to.length - 2} more`;
	return `Emails ${people}${schedule.onlyWithRows ? ", but not when the export has no rows (unless its dates have no data at all)" : ""}${schedule.intro ? `, opening “${schedule.intro.length > 60 ? `${schedule.intro.slice(0, 59)}…` : schedule.intro}”` : ""}`;
}

// parseRecipients splits typed addresses on commas, semicolons or new lines,
// as a mail program takes them. A space does not separate them, so a typo
// such as "dm south@example.com" stays one entry and is named whole.
export function parseRecipients(text) {
	return [...new Set(String(text || "").split(/[,;\r\n]+/).map((part) => part.trim()).filter(Boolean))];
}

const localSymbols = "!#$%&'*+/=?^_`{|}~-";
const dotAtom = (text, symbols) => text.split(".").every((part) => part !== "" && [...part].every((character) => /[A-Za-z0-9]/.test(character) || symbols.includes(character)));

// isAddress checks an address as the server does: "Name <address>" or an
// address alone, whose local part is letters, digits and the symbols an
// address may hold, and whose host is labels of letters, digits and hyphens.
export function isAddress(entry) {
	const named = /^[^<>]*<([^<>]+)>$/.exec(entry);
	const address = named ? named[1].trim() : entry;
	const at = address.lastIndexOf("@");
	if (at <= 0 || at === address.length - 1 || address.length > 254) return false;
	const local = address.slice(0, at);
	const labels = address.slice(at + 1).split(".");
	return local.length <= 64 && dotAtom(local, localSymbols) && labels.every((label) => label.length <= 63 && !label.startsWith("-") && !label.endsWith("-") && dotAtom(label, "-"));
}

// missingEnding says whether an address stops before its ending: me@example.
// It is a slip far more often than a name on a company's own network, so it is
// asked about rather than refused. localhost has none.
export function missingEnding(entry) {
	const host = String(entry).replace(/>\s*$/, "").split("@").at(-1).trim().toLowerCase();
	return isAddress(entry) && !host.includes(".") && host !== "localhost";
}

export const missingEndingText = (entry) => `${entry} has no ending, such as .com, after the @. Check the address.`;

// The addresses without an ending already asked about: sent as they are now.
const askedAbout = new Set();

// endingQuestion asks, once for each address, about those without an ending
// as they are given; doing the same again (`again`) uses them as typed.
export function endingQuestion(list, again) {
	const cut = list.filter((entry) => missingEnding(entry) && !askedAbout.has(entry));
	for (const entry of cut) askedAbout.add(entry);
	return cut.length ? `${missingEndingText(cut[0])} If it is right, ${again} again.` : "";
}

// addressesProblem is what is wrong with the typed addresses themselves,
// naming every one that is not an address, so all can be fixed at once.
export function addressesProblem(list) {
	const bad = list.filter((address) => !isAddress(address));
	if (bad.length === 1) return `${bad[0]} is not an email address.`;
	if (bad.length) return `${bad.slice(0, -1).join(", ")} and ${bad.at(-1)} are not email addresses.`;
	if (list.length > 20) return `A schedule can email at most 20 people; this names ${list.length}.`;
	return "";
}

// recipientsProblem is what is wrong with typed addresses, before they are sent.
export function recipientsProblem(list, mailConfigured) {
	if (!list.length) return "";
	const problem = addressesProblem(list);
	if (problem) return problem;
	if (!mailConfigured) return "Set up email first: choose Email settings below.";
	return "";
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

// pivotSubject names a pivot by its values and fields, for a schedule and the
// subject of its emails: "Net sales by Region and Business date (month)". More
// than two values are counted.
export function pivotSubject(valueLabels, rowLabels, columnLabels) {
	const values = [...new Set(valueLabels.filter(Boolean))];
	const fields = [...rowLabels, ...columnLabels].filter(Boolean);
	const by = fields.length > 1 ? `${fields.slice(0, -1).join(", ")} and ${fields.at(-1)}` : fields[0] || "";
	if (!values.length) return pivotSheetName(rowLabels, columnLabels);
	const what = values.length > 2 ? `${values.length} values` : values.join(" and ");
	return by ? `${what} by ${by}` : what;
}

// ranText is what Run now came to: whom the file was sent to first, since
// that is what was waited for, then the file.
export function ranText(schedule) {
	const sent = /^Emailed to (.+)$/.exec(String(schedule.lastEmailed || ""))?.[1];
	return `${schedule.name}: ${sent ? `Sent to ${sent}. ` : ""}${schedule.lastOutcome}${schedule.lastFile ? ` — ${schedule.lastFile}` : ""}`;
}

// packSheetName names the sheet of what is showing as its worksheet tab is
// named, as a workbook's sheets are, even under its starting name
// ("Worksheet 2", "Pivot"); `fallback` names a tab with no name.
export function packSheetName(worksheetName, fallback) {
	return String(worksheetName || "").trim() || fallback;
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
export function scheduleBody({ name, every, weekday, monthDay, at, emailTo = [], onlyWithRows = false, intro = "" }, definition, sheet = "") {
	const body = { name: String(name || "").trim(), every, weekday: every === "week" ? Number(weekday) : 0, at, export: definition };
	if (every === "month") body.monthDay = Number(monthDay);
	if (String(sheet).trim()) body.sheet = String(sheet).trim();
	if (emailTo.length) body.emailTo = emailTo;
	// Only with people to email: an exceptions report sends nothing on a
	// clean run, but its file is written either way.
	if (emailTo.length && onlyWithRows) body.onlyWithRows = true;
	// The line each message opens with, of the schedule's own.
	if (emailTo.length && String(intro).trim()) body.intro = String(intro).trim();
	return body;
}

// scheduleFormProblem is what is wrong with the form, before it is sent.
export function scheduleFormProblem({ name, at }) {
	if (!String(name || "").trim()) return "Name the scheduled export.";
	if (!/^\d{2}:\d{2}$/.test(String(at || ""))) return "Choose the time it runs.";
	return "";
}

// timingBody is what is sent to change a schedule's name and when it runs.
export function timingBody(form) {
	const { export: _, ...timing } = scheduleBody({ ...form, emailTo: [] }, null);
	return timing;
}

// pivotFileNote says where a pivot's file differs from the pivot, or what it
// works out on each run: partial periods left out, and ways of showing a value
// that are written as plain values. "" when the file matches the pivot.
export function pivotFileNote({ wholePeriods = false, latestPeriods = 0, plain = [], leftOut = "" } = {}) {
	const notes = [];
	if (leftOut) notes.push(leftOut);
	if (wholePeriods) notes.push("Partial periods are left out, worked out again on each run.");
	if (wholePeriods && latestPeriods) notes.push(latestPeriodsNote(latestPeriods));
	if (plain.length) notes.push(`${plain.join(" and ")} ${plain.length === 1 ? "is" : "are"} written as plain values; the headings say so.`);
	return notes.join(" ");
}

// stableText writes a definition with its keys in order, so the same view
// or pivot always reads the same. The file name is left out: a run names its
// file for the schedule, so a renamed tab is no change to what it sends. So is
// the conditional formatting for a file that holds values only, and a chart
// title ending with its periods, which schedules made before that lack.
export function stableText(definition) {
	const write = (value) => {
		if (Array.isArray(value)) return `[${value.map(write).join(",")}]`;
		if (value && typeof value === "object") {
			return `{${Object.keys(value).filter((key) => value[key] !== undefined && key !== "titlePeriods").sort().map((key) => `${JSON.stringify(key)}:${write(value[key])}`).join(",")}}`;
		}
		return JSON.stringify(value ?? null);
	};
	const { fileName, conditionalFormats, ...rest } = definition || {};
	void fileName;
	return write(rest.format === "xlsx" && conditionalFormats ? { ...rest, conditionalFormats } : rest);
}

// definitionFingerprint is a short hash of stableText, as the schedule keeps
// it; "" where the browser has no hashing (the hint is then not shown).
export async function definitionFingerprint(definition, subtle = globalThis.crypto?.subtle) {
	if (!subtle || !definition) return "";
	const digest = await subtle.digest("SHA-256", new TextEncoder().encode(stableText(definition)));
	return [...new Uint8Array(digest)].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// changedParts are the parts of a schedule (itself, sheet null, or an added
// sheet's index) scheduled from the sheet showing whose view or pivot has
// changed since. `showing` is { origin, pivot, fingerprint(format) }; a part
// kept before origins were, or from another sheet, is never flagged, nor is
// a pivot while the sheet shows rows (a pivot not built yet, or one that
// failed) or rows while it shows a pivot: Use this would swap one for the
// other.
export function changedParts(schedule, showing) {
	if (!showing?.origin) return [];
	const kind = (request) => Boolean(request?.pivot);
	const parts = [{ sheet: null, name: schedule.sheet || schedule.name, origin: schedule.origin, fingerprint: schedule.fingerprint, format: schedule.request?.format, pivot: kind(schedule.request) }];
	(schedule.sheets || []).forEach((sheet, index) => parts.push({ sheet: index, name: sheet.name, origin: sheet.origin, fingerprint: sheet.fingerprint, format: "xlsx", pivot: kind(sheet.request) }));
	return parts.filter((part) => {
		if (part.origin !== showing.origin || !part.fingerprint || part.pivot !== Boolean(showing.pivot)) return false;
		const now = showing.fingerprint(part.format);
		return Boolean(now) && now !== part.fingerprint;
	});
}

// holdsShowing says whether a schedule already sends the sheet showing, as
// it is now: one of its parts came from this worksheet and has not changed
// since. Adding it again would only write the same sheet twice.
export function holdsShowing(schedule, showing) {
	if (!showing?.origin) return false;
	const parts = [{ origin: schedule.origin, fingerprint: schedule.fingerprint, format: schedule.request?.format, pivot: Boolean(schedule.request?.pivot) }];
	for (const sheet of schedule.sheets || []) parts.push({ origin: sheet.origin, fingerprint: sheet.fingerprint, format: "xlsx", pivot: Boolean(sheet.request?.pivot) });
	return parts.some((part) => part.origin === showing.origin && part.fingerprint && part.pivot === Boolean(showing.pivot) && part.fingerprint === showing.fingerprint(part.format));
}

// changedText says what a changed part means for the next run, naming what
// differs when `differences` (from viewDifferences) can.
export function changedText(part, schedule, pivot, differences = []) {
	const what = pivot ? "pivot" : "view";
	const where = part.sheet === null ? "" : ` (its sheet ${part.name})`;
	const named = differences.length ? ` (${differences.join("; ")})` : "";
	return `The ${what} on this sheet has changed since ${schedule.name}${where} was scheduled${named}; runs still send it as it was then.`;
}

// viewDifferences names how the view showing (`current`, its export's
// definition) differs from the one a schedule sends (`scheduled`, as the
// server keeps it): "now shows Net sales", "sort". The server drops empty
// lists and blank settings, and a restricted calculated column only marks
// its formula as left out, so those are no difference. Null for a pivot,
// whose settings are too many to name.
export function viewDifferences(scheduled, current, labelOf = (key) => key) {
	const list = (value) => (Array.isArray(value) ? value : []);
	// As the server keeps a setting: without its empty parts.
	const compact = (value) => {
		if (Array.isArray(value)) return value.map(compact);
		if (!value || typeof value !== "object") return value;
		return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, compact(part)]).filter(([, part]) => part !== "" && part !== false && part !== null && part !== undefined && !(Array.isArray(part) && !part.length) && !(typeof part === "object" && !Array.isArray(part) && !Object.keys(part).length)));
	};
	const same = (a, b) => stableText({ value: compact(a) }) === stableText({ value: compact(b) });
	if (!scheduled || !current) return null;
	if (scheduled.pivot || current.pivot) {
		// Only what a run sends counts, not which columns are restricted.
		const sent = ({ notesLeftOut, typedLeftOut, restrictedLeftOut, restrictedColumns, restrictedKept, restrictedCompared, fileName, sheet, ...request }) => (void [notesLeftOut, typedLeftOut, restrictedLeftOut, restrictedColumns, restrictedKept, restrictedCompared, fileName, sheet], request);
		return same(sent(scheduled), sent(current)) ? [] : null;
	}
	const differences = [];
	const before = list(scheduled.columns);
	const after = list(current.columns);
	const added = after.filter((key) => !before.includes(key));
	const removed = before.filter((key) => !after.includes(key));
	const names = (keys) => keys.map(labelOf).join(", ");
	if (added.length) differences.push(`now shows ${names(added)}`);
	if (removed.length) differences.push(`no longer shows ${names(removed)}`);
	if (!added.length && !removed.length && !same(before, after)) differences.push("column order");
	const sortOf = (request) => ({ sort: request.sort || "", direction: request.sort ? request.direction || "asc" : "", thenBy: list(request.thenBy) });
	if (!same(sortOf(scheduled), sortOf(current))) differences.push("sort");
	if (!same(list(scheduled.filters), list(current.filters))) differences.push("filters");
	if ((scheduled.search || "") !== (current.search || "")) differences.push("search");
	const formulas = (request) => list(request.calculatedColumns).map(({ formulaLeftOut, ...column }) => (void formulaLeftOut, column));
	if (!same(formulas(scheduled), formulas(current))) differences.push("calculated columns");
	// Which columns a search reads is kept only when it is not the automatic choice.
	if ((scheduled.search || current.search) && Array.isArray(scheduled.searchColumns) && !same(list(scheduled.searchColumns), list(current.searchColumns))) differences.push("columns searched");
	if (scheduled.format === "xlsx" && !same(list(scheduled.conditionalFormats), list(current.conditionalFormats))) differences.push("conditional formatting");
	return differences;
}

// runProblem says that a schedule's last run wrote no file, to be noticed in
// its row, "" when it did (or has not run).
export function runProblem(schedule) {
	const outcome = String(schedule?.lastOutcome || "");
	return !schedule?.lastFile && /^(Failed|Skipped)/.test(outcome) ? "The last run wrote no file. Run now tries it again." : "";
}

// suggestedScheduleName is a new schedule's name: the sheet's (or the
// view's) name and how often it runs, "Worksheet 1 - Daily", so several
// schedules of one table can be told apart.
const cadenceNames = { day: "Daily", weekday: "Weekdays", week: "Weekly", month: "Monthly" };
export function suggestedScheduleName(base, every) {
	const often = cadenceNames[every] || "";
	const name = String(base || "").trim() || "Export";
	return often ? `${name} - ${often}` : name;
}

// automaticBase is the sheet's part of a schedule's name that still ends in
// how often it runs, as it was suggested ("Region by month - Monthly", or its
// "(2)"), or "" for a name a person gave.
export function automaticBase(name, every) {
	const end = cadenceNames[every] ? ` - ${cadenceNames[every]}` : "";
	const plain = String(name || "").trim().replace(/ \(\d+\)$/, "");
	return end && plain.endsWith(end) ? plain.slice(0, -end.length) : "";
}

// savedText is what the dialog says once a schedule is saved: its name and
// when it next runs, where its files go, and whom they are emailed to.
export function savedText(saved, folderName, locale) {
	const next = whenText(saved.next, locale);
	const emailed = saved.emailTo?.length ? ` Each one is emailed to ${saved.emailTo.join(", ")}${saved.onlyWithRows ? ", except when it has no rows (unless its dates have no data at all)" : ""}.` : "";
	return `Scheduled: ${saved.name}${next ? `, next run ${next}` : ""}. Files are written to the ${folderName} folder while Gridline is running.${emailed}`;
}

const chartKinds = { bar: "bar chart", horizontal_bar: "horizontal bar chart", stacked_bar: "stacked bar chart", line: "line chart", pie: "pie chart", donut: "donut chart", scatter: "scatter chart", kpi: "KPI card", waterfall: "waterfall chart" };

// chartFileNote is what the schedule form says about the pivot's chart: an
// Excel file draws it beside the pivot (and says so when it arrives); a
// chart kind the file cannot draw, or another file type, has no chart.
export function chartFileNote({ format, chart, drawn }) {
	if (!chart) return "";
	const kind = chartKinds[chart.type] || "chart";
	const named = chart.title ? `Its ${kind}, ${chart.title},` : `Its ${kind}`;
	if (format !== "xlsx") return drawn ? `Its ${kind} is drawn only in an Excel file.` : "";
	if (!drawn) return `Its ${kind} is not drawn in the file; bar, line, pie and donut charts are.`;
	// The file switches rows and columns as the screen does, except for a
	// chart with values drawn as lines too, which keeps its rows along the axis.
	const switched = chart.switched && chart.lineMeasures?.length ? " It puts the pivot's rows along the axis: rows and columns are switched only on screen." : "";
	return `${named} is drawn beside the pivot in the file.${switched}`;
}

// columnsNote names the columns a scheduled view writes and the hidden ones
// it leaves out, so it is plain before a schedule sends the file which
// columns leave the workbook. `shown` and `all` are columns ({ key, label });
// a long list names its first few and counts the rest. The restricted ones
// left out are not among the hidden: restrictedLines tells them apart.
export function columnsNote(shown, all, listed = 8, { restricted = new Set() } = {}) {
	const names = (columns) => someNames(columns, listed);
	if (!shown?.length) return "";
	const kept = new Set(shown.map((column) => column.key));
	const left = (all || []).filter((column) => !kept.has(column.key));
	const leftHidden = left.filter((column) => !restricted.has(column.key));
	const parts = [`${shown.length === 1 ? "Column" : `${shown.length} columns`}: ${names(shown)}.`];
	if (leftHidden.length) parts.push(`Left out, as they are hidden: ${names(leftHidden)}.`);
	return parts.join(" ");
}

function someNames(columns, listed) {
	const name = (column) => column.label || column.key;
	return columns.length > listed ? `${columns.slice(0, listed).map(name).join(", ")} and ${columns.length - listed} more` : columns.map(name).join(", ");
}

// restrictedLines are the facts about restricted columns that whoever sends a
// view must not miss, each for a line of its own: those left out, and the
// columns in the file that are built from one (`derived`, { key, label }).
export function restrictedLines(shown, all, listed = 8, { restricted = new Set(), derived = [] } = {}) {
	if (!shown?.length) return [];
	const names = (columns) => someNames(columns, listed);
	const kept = new Set(shown.map((column) => column.key));
	const left = (all || []).filter((column) => !kept.has(column.key) && restricted.has(column.key));
	const parts = [];
	if (left.length) parts.push(`Left out, as ${left.length === 1 ? "it is" : "they are"} restricted: ${names(left)}.`);
	// Named as the sheet shows them: a calculated column's own key is an ID.
	const derivedKeys = new Set((derived || []).map((column) => column.key));
	const sentDerived = shown.filter((column) => derivedKeys.has(column.key));
	if (sentDerived.length) parts.push(`${names(sentDerived)} ${sentDerived.length === 1 ? "is" : "are"} built from a restricted column and ${sentDerived.length === 1 ? "is" : "are"} in the file.`);
	return parts;
}

// pivotRestrictedNote says which of a pivot's fields and values are built
// from a restricted column, as the view's note does for its columns: the file
// carries what they show. `columns` names them; a field may carry a date
// grouping (business_date@month).
export function pivotRestrictedNote(pivot, columns, { restricted = new Set(), derived = [] } = {}) {
	const flagged = new Set([...restricted, ...(derived || []).map((column) => column.key)]);
	if (!flagged.size) return "";
	const byKey = new Map((columns || []).map((column) => [column.key, column]));
	const keys = [...(pivot?.rows || []), ...(pivot?.columns || []), ...(pivot?.measures || []).filter((measure) => !measure.from).flatMap((measure) => [measure.column, measure.denominator])].map((key) => String(key || "").split("@")[0]);
	const used = [...new Set(keys)].filter((key) => flagged.has(key)).map((key) => byKey.get(key)?.label || byKey.get(key)?.name || key);
	if (!used.length) return "";
	const list = used.length === 1 ? used[0] : `${used.slice(0, -1).join(", ")} and ${used.at(-1)}`;
	return `${list} ${used.length === 1 ? "is" : "are"} restricted or built from a restricted column, and the file has what ${used.length === 1 ? "it shows" : "they show"} in this pivot.`;
}

// queryRestrictedNote warns that a view or pivot is filtered, sorted or
// searched by a restricted column, or one built from it: which rows the file
// has, and their order, tell something of its values. The value of such a
// filter is not in the email or the file's record. "" when none is.
export function queryRestrictedNote({ filters = [], sort = "", thenBy = [], search = "", searchColumns = [] }, { restricted = new Set(), derived = [] } = {}, labelOf = (key) => key) {
	const flagged = new Set([...restricted, ...(derived || []).map((column) => column.key)]);
	const names = (keys) => {
		const used = [...new Set(keys)].filter((key) => flagged.has(key)).map(labelOf);
		return used.length > 1 ? `${used.slice(0, -1).join(", ")} and ${used.at(-1)}` : used[0] || "";
	};
	const filtered = names(filters.map((filter) => filter.column));
	const sorted = names([sort, ...thenBy.map((key) => key.column)]);
	const searched = search ? names(searchColumns) : "";
	const how = [filtered && `filtered by ${filtered}`, sorted && `sorted by ${sorted}`, searched && `searched in ${searched}`].filter(Boolean);
	if (!how.length) return "";
	const kept = [filtered && "a filter's value", searched && "the text searched"].filter(Boolean).join(" and ");
	return `The file is ${how.join(" and ")}, restricted or built from a restricted column: which rows it has, and their order, can tell of those values.${kept ? ` The email and Provenance leave out ${kept}.` : ""}`;
}

// restrictedUses are a schedule's lines on the restricted columns it still
// uses, one for each part that does (`schedule.restricted`, from the server).
// `labelOf` names a column of a table.
export function restrictedUses(schedule, labelOf = (key) => key) {
	return (schedule.restricted || []).map((part) => {
		const request = part.sheet ? (schedule.sheets || []).find((sheet) => sheet.name === part.sheet)?.request : schedule.request;
		const source = request?.pivot?.source || request?.source || "";
		const uses = (part.uses || []).map((use) => {
			const from = use.compared ? request?.pivotOptions?.compare?.source || "" : "";
			const how = [use.own && "sent as it is", use.shownAs?.length && `shown as ${use.shownAs.join(", ")}`, use.filtered && "filters its rows", use.sorted && "sorts its rows", use.searched && "searched"].filter(Boolean);
			return `${labelOf(use.column, from || source)}${from ? ` from ${from.split(".").at(-1)}` : ""} (${how.join("; ") || "read by its pivot"})`;
		});
		return `${part.sheet ? `Its sheet ${part.sheet} uses` : "Uses"} restricted columns: ${uses.join(", ")}.`;
	});
}

// fixedDatesNote says, for a schedule whose date filters name fixed dates,
// that every run covers those same dates, and what to use instead. "" when
// its dates move on by themselves or it has no date filter.
// `periods` says the schedule is of a pivot by week, month, quarter or year,
// which can follow where the data ends instead of the calendar.
export function fixedDatesNote(filters, columns, periods = false) {
	const columnOf = (filter) => (columns || []).find((column) => column.key === filter.column);
	const fixed = (filters || []).filter((filter) => hasFixedDates(filter, columnOf(filter)?.type));
	if (!fixed.length) return "";
	return `Every run covers the same dates: ${fixed.map((filter) => describeFilter(filter, columnOf(filter))).join("; ")}. For dates that move on with each run, change the filter to Last N days, weeks or months, or to one such as Last month, before you schedule it.${periods ? " For data that arrives late, take the date filter off and use Leave out partial periods with Keep only the latest 1 whole period in the Pivot panel's Layout: it follows where the data ends." : ""}`;
}

// typedNote says that a scheduled run, which reads Snowflake, leaves out the
// values typed on the sheet.
export function typedNote(count) {
	return count > 0 ? `The ${count === 1 ? "value" : `${count} values`} typed on this sheet ${count === 1 ? "is" : "are"} not in the file: each run reads Snowflake's.` : "";
}

// nameTaken stops a second schedule with an existing one's name: Schedule
// clicked twice would otherwise make two, and their files read alike.
export function nameTaken(name, existing) {
	const wanted = String(name || "").trim().toLowerCase();
	const clash = wanted && existing.find((schedule) => String(schedule.name || "").trim().toLowerCase() === wanted);
	return clash ? `A schedule named ${clash.name} already exists. Give this one another name, or change that one in the list.` : "";
}

// largeViewRows is where a schedule of a view's rows warns that its file is
// too big to open: a spreadsheet holds about a million rows.
export const largeViewRows = 1_000_000;

// viewSizeNote warns, when a view's rows are known (counted, or estimated) to
// run past a spreadsheet's size, that each run writes a file of that size,
// cut at the export limit, and says how to keep it small.
export function viewSizeNote(rows, { estimated = false, formatNumber = String } = {}) {
	if (!(Number(rows) > largeViewRows)) return "";
	return `This view has ${estimated ? "about " : ""}${formatNumber(rows)} rows: every run writes as many as the export limit allows, far more than a spreadsheet opens. Filter the view, or schedule a pivot of it, for a file people can read.`;
}

// recordNote says, of a file type that holds rows only, that where the file
// came from is written beside it; "" for one that holds that itself.
export function recordNote(format) {
	return ["csv", "tsv", "jsonl"].includes(format) ? "A small text file beside it (its name ends in -record.txt) says where it came from: table, filters, time and query. An email attaches both." : "";
}
