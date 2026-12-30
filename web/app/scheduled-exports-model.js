// Scheduled exports, without the page: how a schedule is described in the
// list and what is sent to save one. The server owns the timing and the runs;
// these only say what it reports.

import { isPeriodField, splitDimension } from "./field-keys.js";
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

// outcomeText is how a run went in plain words: the server's "Written, 2
// sheets" is "File saved, 2 sheets"; a run that failed already says why.
// A server's (`hosted`) is emailed, not saved.
export const outcomeText = (outcome, hosted = false) => String(outcome || "Not known how it went").replace(/^Written/, hosted ? "File written" : "File saved");

// chartsText says whether a schedule's file has a chart, for its row: "with a
// chart" or "no chart", and for a pack how many.
export function chartsText(schedule) {
	const requests = [schedule.request, ...(schedule.sheets || []).map((sheet) => ({ ...sheet.request, format: "xlsx" }))];
	const charts = requests.filter((request) => request?.format === "xlsx" && request.pivotOptions?.chart).length;
	// A report sheet has no chart to speak of.
	if (schedule.request?.report) return "";
	if (!charts) return "no chart";
	if (requests.length === 1) return "with a chart";
	return charts === 1 ? "1 chart" : `${charts} charts`;
}

// queryIdText names the query a run read, for whoever looks it up in
// Snowflake; "" when there was none.
export const queryIdText = (queryId) => (queryId ? `Snowflake query ID: ${queryId}` : "");

// scheduleDetail is the line under a schedule's name: when it runs, when it
// runs next, and how the last run went, or that it is running now.
export function scheduleDetail(schedule, formatNumber, locale, { running = false } = {}) {
	const sheets = packSheets(schedule).length;
	const format = String(schedule.request?.format || "csv").toUpperCase();
	const parts = [`${cadenceText(schedule, locale)}${schedule.zone ? ` (${schedule.zone})` : ""}`, [format, sheets > 1 ? `${sheets} sheets` : "", chartsText(schedule)].filter(Boolean).join(", ")];
	const next = whenText(schedule.next, locale);
	if (schedule.paused) parts.push(schedule.pausedBy ? `paused by ${schedule.pausedBy}, who reviews the audit log${schedule.pauseReason ? ` (“${schedule.pauseReason}”)` : ""}: it does not run until you resume it` : "paused: it does not run until it is resumed");
	else if (next) parts.push(`next ${next}`);
	else if (schedule.leftOut?.whole) parts.push("paused");
	if (running) {
		parts.push("running now: reading the table in Snowflake and writing the file");
		return parts.join(" · ");
	}
	if (schedule.waiting) parts.push(schedule.waiting);
	// A server reads as its owner only so long after they were last there.
	else if (schedule.accessUntil && !schedule.paused) parts.push(`reads as you until ${whenText(schedule.accessUntil, locale)} unless you open Gridline again`);
	if (schedule.notice) parts.push(schedule.notice);
	if (schedule.lastRun) {
		const rows = `${formatNumber(schedule.lastRows || 0)} ${schedule.lastRows === 1 ? "row" : "rows"}`;
		// "cut short at the row limit (5,000 rows)" says it already.
		const counted = schedule.lastFile && !String(schedule.lastOutcome || "").includes(rows) ? `, ${rows}` : "";
		// (The query it read is on the line's tooltip and in its Runs.)
		parts.push(`last run ${whenText(schedule.lastRun, locale)}: ${outcomeText(schedule.lastOutcome, Boolean(schedule.zone))}${counted}`);
		// A file not emailed has its own line (emailProblem), to be noticed.
		// Sent to the people the row names already: "emailed", not them again.
		if (schedule.lastEmailed && !emailProblem(schedule)) parts.push(schedule.lastEmailed === `Emailed to ${(schedule.emailTo || []).join(", ")}` ? "emailed" : schedule.lastEmailed);
	} else {
		parts.push("not run yet");
	}
	// Whom a server's schedule tells when it has to wait, or that nobody is.
	if (schedule.zone) parts.push(schedule.noticeTo ? `${schedule.noticeTo} is emailed if it has to wait` : "add an address under Edit to be told if it has to wait");
	return parts.join(" · ");
}

// pausedAlikeLines say which paused schedules another would repeat, who paused
// each and why.
export function pausedAlikeLines(paused) {
	const short = (source) => String(source).split(".").at(-1);
	return paused.map(({ name, pausedBy, pauseReason, sources, to }) => `${name} sent ${sources.map(short).join(", ")} to ${to.join(", ")} until ${pausedBy}, who reviews the audit log, paused it${pauseReason ? `, giving this reason: “${pauseReason}”` : " and gave no reason"}.`);
}

// resumeQuestion asks the owner of a schedule a reviewer paused, with the
// reviewer's reason, whether it is to run again.
export function resumeQuestion(schedule) {
	const why = schedule.pauseReason ? `, giving this reason: “${schedule.pauseReason}”` : " and gave no reason";
	return `${schedule.pausedBy}, who reviews the audit log, paused this schedule${why}. Resume it? The audit log records that you did.`;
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
// how it went, its rows, whether it was a Run now, whom it emailed and the
// query it read.
export function runLines(schedule, formatNumber, locale) {
	return (schedule?.runs || []).map((run) => {
		const parts = [`${whenText(run.at, locale)}: ${outcomeText(run.outcome, Boolean(schedule.zone))}`];
		const rows = `${formatNumber(run.rows || 0)} ${run.rows === 1 ? "row" : "rows"}`;
		// "cut short at the row limit (5,000 rows)" says it already.
		if (run.file && !String(run.outcome || "").includes(rows)) parts.push(rows);
		if (run.runNow) parts.push("Run now");
		if (run.emailed) parts.push(run.emailed);
		if (run.queryId) parts.push(queryIdText(run.queryId));
		// The fields that run sent, so a column restricted since shows when it left.
		// A pack says it sheet by sheet, each with the columns it was filtered by.
		const filtered = (names) => (names?.length ? `filtered by ${names.join(", ")}` : "");
		if (run.sheets?.length) {
			for (const sheet of run.sheets) parts.push(`${sheet.name}: ${[(sheet.columns || []).join(", "), filtered(sheet.filteredBy), sheet.kept ? `rows kept: ${sheet.kept}` : ""].filter(Boolean).join("; ")}`);
			return parts.join(" · ");
		}
		if (run.columns?.length) parts.push(`Columns: ${run.columns.join(", ")}`);
		if (run.filteredBy?.length) parts.push(`Filtered by: ${run.filteredBy.join(", ")}`);
		if (run.kept) parts.push(`Rows kept: ${run.kept}`);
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
	return `Emails ${people}${schedule.onlyWithRows ? ", but skips a run with no rows" : ""}${schedule.intro ? `, opening “${schedule.intro.length > 60 ? `${schedule.intro.slice(0, 59)}…` : schedule.intro}”` : ""}`;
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
	if (!mailConfigured) return setUpEmailFirst;
	return "";
}

export const setUpEmailFirst = "Set up email first: choose Email settings.";

// namesText lists schedules by name, the first few of a long list.
export function namesText(names) {
	const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
	return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown.join("");
}

// sourceText names what a schedule exports.
export function sourceText(schedule) {
	const request = schedule.request || {};
	const source = String(request.pivot?.source || request.source || "").split(".").at(-1);
	const read = [...new Set((request.report?.tables || []).map((table) => String(table.source).split(".").at(-1)))];
	const what = request.report ? `Report sheet reading ${read.join(" and ")}` : request.pivot ? `Pivot of ${source}` : source;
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

// cutAtWord is a name of at most `most` characters, ended at a whole word and
// not at one that joins ("by", "and"): "Net sales by Region".
export function cutAtWord(text, most) {
	if (text.length <= most) return text;
	const cut = text.slice(0, most + 1);
	const words = (cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : text.slice(0, most)).replace(/ \([^)]*$/, "");
	return words.replace(/(?:,| by| and|\s)+$/, "");
}

// shortPivotSubject is a pivot's subject of at most `most` characters. Fields
// that do not fit are left out whole: half of one names another field.
export function shortPivotSubject(valueLabels, rowLabels, columnLabels, most) {
	const whole = pivotSubject(valueLabels, rowLabels, columnLabels);
	if (whole.length <= most) return whole;
	const fields = [...rowLabels, ...columnLabels].filter(Boolean);
	for (let count = fields.length - 1; count > 0; count -= 1) {
		const text = pivotSubject(valueLabels, fields.slice(0, count), []);
		if (text.length <= most) return text;
	}
	const bare = pivotSubject(valueLabels, [], []);
	if (bare.length <= most) return bare;
	// Values are cut between, not inside: "25th percentile of Net sales and 1 more".
	const values = [...new Set(valueLabels.filter(Boolean))];
	const first = values.length > 1 ? `${values[0]} and ${values.length - 1} more` : "";
	return first && first.length <= most ? first : cutAtWord(bare, most);
}

const periodWords = [["day", "daily"], ["week", "weekly"], ["month", "monthly"], ["quarter", "quarterly"], ["year", "yearly"], [/^fp/, "by fiscal period"], [/^fq/, "by fiscal quarter"], [/^fy/, "by fiscal year"]];

// midSentence is a field's label as it reads inside a name: "Region" as
// "region", but "SKU" and "McKinney store" as they are.
const midSentence = (label) => label.replace(/^\p{Lu}(?=\p{Ll}*(?: |$))/u, (letter) => letter.toLowerCase());

// readableSubject names a pivot as a person would, in at most `most`
// characters: "Net sales by region, monthly". The one date it runs across by
// period gives how often, by its shortest period; anything else is named.
export function readableSubject(valueLabels, keys, labelOf, most) {
	const dates = keys.filter(isPeriodField);
	const one = new Set(dates.map((key) => splitDimension(key).column)).size === 1;
	const often = one ? periodWords.find(([bucket]) => dates.some((key) => (bucket instanceof RegExp ? bucket.test(splitDimension(key).bucket) : bucket === splitDimension(key).bucket)))?.[1] : "";
	const fields = keys.filter((key) => !often || !dates.includes(key)).map((key) => midSentence(labelOf(key)));
	const ending = often ? `${fields.length ? "," : often.startsWith("by ") ? "" : ","} ${often}` : "";
	return `${shortPivotSubject(valueLabels, fields, [], most - ending.length)}${ending}`;
}

// ranText is what Run now came to: whom the file was sent to first, since
// that is what was waited for, then the file.
export function ranText(schedule) {
	const sent = /^Emailed to (.+)$/.exec(String(schedule.lastEmailed || ""))?.[1];
	return `${schedule.name}: ${sent ? `Sent to ${sent}. ` : ""}${outcomeText(schedule.lastOutcome, Boolean(schedule.zone))}${schedule.lastFile ? ` — ${schedule.lastFile}` : ""}`;
}

// packSheetName names the sheet of what is showing as its worksheet tab is
// named, as a workbook's sheets are, even under its starting name
// ("Worksheet 2", "Pivot"); `fallback` names a tab with no name.
export function packSheetName(worksheetName, fallback) {
	return String(worksheetName || "").trim() || fallback;
}

// addedSheetName names a sheet added to a pack: by the saved view it is of
// when its tab's name says nothing (as made, "Worksheet 2") or is taken. The
// first sheet, with no schedule yet, is named the same way.
export function addedSheetName(name, view, schedule) {
	const generic = /^Worksheet(?: \(?\d+\)?)?$/i.test(name);
	return view && (generic || (schedule && uniqueSheetName(name, schedule) !== name)) ? view : name;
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

// skipNote says when Skip the email when there are no rows sends one all the same.
export const skipNote = "Skip the email when there are no rows: the file is still written, and an email is still sent, with a warning, when the table has no data at all for the dates asked for, as the data is then most likely late.";

// scheduleFacts is what the form says a schedule sends: `facts`, a few short
// lines starting with whether there is a chart, and `more`, for whoever opens
// "More about this file". What a file lacks that the sheet shows is a fact,
// never folded away. `plain` names the values written as plain values.
export function scheduleFacts({ pivot = false, format = "csv", chart = null, chartWritten = false, wholePeriods = false, latestPeriods = 0, hideBelow = 0, hideOf = "", other = false, asShown = false, leftOut = "", everyRow = "", plain = [], columns = "", size = "", typed = "", colours = "", notes = "", emails = false }) {
	const excel = format === "xlsx";
	const what = !pivot
		? "Every row of this view, with its filters, search, sort and columns."
		: excel || asShown ? `This pivot laid out as it is shown${leftOut ? ", but for the values named below" : ""}, with its filters, totals and order.`
			: `Every cell of this pivot, with its filters, one line per row and column, without total lines${other ? ", but not its Other row: only an Excel file has that" : ""}.`;
	const periods = !pivot || !wholePeriods ? "Each run reads the table as it is then."
		: latestPeriods ? latestPeriodsNote(latestPeriods) : "Partial periods are left out, worked out again on each run.";
	// The file switches rows and columns as the screen does, except for a
	// chart with values drawn as lines too, which keeps its rows along the axis.
	const switched = pivot && excel && chartWritten && chart?.switched && chart.lineMeasures?.length ? "The chart in the file puts the pivot's rows along the axis: rows and columns are switched only on screen." : "";
	return {
		facts: [pivot ? chartFact({ format, chart, written: chartWritten }) : "No chart: a chart goes with a pivot.", what, periods, hideBelow ? `Groups of fewer than ${hideBelow} ${hideOf ? `different values of ${hideOf}` : "rows"} are hidden, worked out again on each run.` : "", columns, leftOut, everyRow, size, typed].filter(Boolean),
		more: [
			switched,
			recordNote(format),
			plain.length ? `${plain.join(" and ")} ${plain.length === 1 ? "is" : "are"} written as plain values; the headings say so.` : "",
			colours,
			notes.trim(),
			emails ? skipNote : "",
			"For several sheets in one file, schedule it as Excel, then show each other view or pivot and choose Add this view on the schedule.",
		].filter(Boolean),
	};
}

// stableText writes a definition with its keys in order, so the same view
// or pivot always reads the same. The file name is left out: a run names its
// file for the schedule, so a renamed tab is no change to what it sends. So is
// the conditional formatting for a file that holds values only. A pivot is
// written as the server keeps it (sentPivot), so one read back from the
// workbook, without the settings that say nothing, reads as it did. Why a compared table is not in the file is left out too,
// which schedules made before that lack.
export function stableText(definition) {
	const write = (value) => {
		if (Array.isArray(value)) return `[${value.map(write).join(",")}]`;
		if (value && typeof value === "object") {
			return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${write(value[key])}`).join(",")}}`;
		}
		return JSON.stringify(value ?? null);
	};
	if (definition?.pivot) return write(asKept(sentPivot(definition)));
	const { fileName, conditionalFormats, comparedLeftOut, ...rest } = definition || {};
	void [fileName, comparedLeftOut];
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
// other. `showing.sends(request, format)` says that a request is what the sheet
// shows, whatever its fingerprint: an earlier version made it another way.
export function changedParts(schedule, showing) {
	if (!showing?.origin) return [];
	const kind = (request) => Boolean(request?.pivot);
	// A part made from a saved view is compared with that view (schedule-views.js),
	// and one held back sends nothing.
	const settled = (part) => Boolean(part.view || part.leftOut?.whole);
	const parts = settled(schedule) ? [] : [{ sheet: null, name: schedule.sheet || schedule.name, origin: schedule.origin, fingerprint: schedule.fingerprint, format: schedule.request?.format, pivot: kind(schedule.request), request: schedule.request }];
	(schedule.sheets || []).forEach((sheet, index) => settled(sheet) || parts.push({ sheet: index, name: sheet.name, origin: sheet.origin, fingerprint: sheet.fingerprint, format: "xlsx", pivot: kind(sheet.request), request: sheet.request }));
	return parts.filter((part) => {
		if (part.origin !== showing.origin || !part.fingerprint || part.pivot !== Boolean(showing.pivot)) return false;
		const now = showing.fingerprint(part.format);
		return Boolean(now) && now !== part.fingerprint && !showing.sends?.(part.request, part.format);
	}).map(({ request, ...part }) => (void request, part));
}

// holdsShowing says whether a schedule already sends the sheet showing, as
// it is now: one of its parts came from this worksheet and has not changed
// since. Adding it again would only write the same sheet twice.
export function holdsShowing(schedule, showing) {
	if (!showing?.origin) return false;
	const parts = [{ origin: schedule.leftOut?.whole ? "" : schedule.origin, fingerprint: schedule.fingerprint, format: schedule.request?.format, pivot: Boolean(schedule.request?.pivot), request: schedule.request }];
	for (const sheet of schedule.sheets || []) if (!sheet.leftOut?.whole) parts.push({ origin: sheet.origin, fingerprint: sheet.fingerprint, format: "xlsx", pivot: Boolean(sheet.request?.pivot), request: sheet.request });
	return parts.some((part) => part.origin === showing.origin && part.fingerprint && part.pivot === Boolean(showing.pivot) && (part.fingerprint === showing.fingerprint(part.format) || Boolean(showing.sends?.(part.request, part.format))));
}

// reportDifferences names what differs between two report sheets: their
// cells, and the columns their formulas' letters stand for. What a restriction
// notes on a table by itself is no change of the person's.
function reportDifferences(scheduled, current) {
	if (!scheduled || !current) return null;
	const cells = (report) => JSON.stringify((report.cells || []).map((cell) => [cell.cell, cell.text ?? null, cell.number ?? null, cell.formula || "", cell.code || "", Boolean(cell.bold), cell.cutRows || 0, cell.span || null]));
	const tables = (report) => JSON.stringify((report.tables || []).map((table) => [table.sheet, table.source, [...(table.columns || [])].filter((key) => !(table.restricted || []).includes(key))]).sort());
	const calculated = (report) => JSON.stringify((report.tables || []).map((table) => [table.sheet, (table.calculatedColumns || []).map((column) => [column.key, column.expression, column.ranges || null])]).sort());
	const hiding = (report) => JSON.stringify((report.tables || []).map((table) => [table.sheet, Boolean(table.hidesSmallGroups)]).sort());
	const pivots = (report) => JSON.stringify((report.pivots || []).map((pivot) => [pivot.sheet, pivot.spec.source, pivot.spec.rows, pivot.spec.columns, pivot.spec.measures, pivot.spec.filters || [], pivot.spec.pivotFilters || [], pivot.cells]).sort());
	return [cells(scheduled) !== cells(current) && "its cells", pivots(scheduled) !== pivots(current) && "a pivot it reads", tables(scheduled) !== tables(current) && "the columns its formulas read", calculated(scheduled) !== calculated(current) && "a calculated column", hiding(scheduled) !== hiding(current) && "which small groups it hides"].filter(Boolean);
}

// changedText says what a changed part means for the next run, naming what
// differs when `differences` (from viewDifferences) can.
export function changedText(part, schedule, pivot, differences = []) {
	const what = schedule.request?.report ? "report" : pivot ? "pivot" : "view";
	const where = part.sheet === null ? "" : ` (its sheet ${part.name})`;
	const named = differences.length ? ` (${differences.join("; ")})` : "";
	return `The ${what} on this sheet has changed since ${schedule.name}${where} was scheduled${named}; runs still send it as it was then.`;
}

const listOf = (value) => (Array.isArray(value) ? value : []);

// asKept is a setting as the server keeps it, and as the workbook does: without
// its empty parts, or a 0 that means none. Decimals, a chart's target and the
// bounds of its axes may well be 0.
const zeroMeans = new Set(["decimals", "target", "axisMin", "axisMax", "rightMin", "rightMax"]);
export function asKept(value) {
	if (Array.isArray(value)) return value.map(asKept);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, asKept(part)]).filter(([key, part]) => part !== "" && part !== false && part !== null && part !== undefined && !(part === 0 && !zeroMeans.has(key)) && !(typeof part === "object" && !Object.keys(part).length)));
}
// Parts are compared as one object, so a part the server dropped and an empty
// one are the same whether it is asked for alone or among others.
const parts = (value) => (Array.isArray(value) ? { ...value } : { value });
const same = (a, b) => stableText(asKept(parts(a))) === stableText(asKept(parts(b)));
const formulasOf = (request) => listOf(request.calculatedColumns).map(({ formulaLeftOut, ...column }) => (void formulaLeftOut, column));

// viewDifferences names how the view or pivot showing (`current`, its
// export's definition) differs from the one a schedule sends (`scheduled`, as
// the server keeps it): "now shows Net sales", "sort", "its chart was
// removed". The server drops empty lists and blank settings, and a restricted
// calculated column only marks its formula as left out, so those are no
// difference. Null when they differ in a way that has no name here.
export function viewDifferences(scheduled, current, labelOf = (key) => key) {
	if (!scheduled || !current) return null;
	if (scheduled.report || current.report) return reportDifferences(scheduled.report, current.report);
	if (scheduled.pivot || current.pivot) return pivotDifferences(scheduled, current);
	const differences = [];
	const before = listOf(scheduled.columns);
	const after = listOf(current.columns);
	const added = after.filter((key) => !before.includes(key));
	const removed = before.filter((key) => !after.includes(key));
	const names = (keys) => keys.map(labelOf).join(", ");
	if (added.length) differences.push(`now shows ${names(added)}`);
	if (removed.length) differences.push(`no longer shows ${names(removed)}`);
	if (!added.length && !removed.length && !same(before, after)) differences.push("column order");
	const sortOf = (request) => ({ sort: request.sort || "", direction: request.sort ? request.direction || "asc" : "", thenBy: listOf(request.thenBy), orders: listOf(request.sortOrders) });
	if (!same(sortOf(scheduled), sortOf(current))) differences.push("sort");
	if (!same(listOf(scheduled.filters), listOf(current.filters))) differences.push("filters");
	if ((scheduled.search || "") !== (current.search || "")) differences.push("search");
	if (Boolean(scheduled.unique) !== Boolean(current.unique)) differences.push("unique rows");
	// One that only one of them has is either named above, or neither shown nor used.
	const both = (one, other) => { const keys = new Set(formulasOf(other).map((column) => column.key)); return formulasOf(one).filter((column) => keys.has(column.key)); };
	if (!same(both(scheduled, current), both(current, scheduled))) differences.push("calculated columns");
	// Which columns a search reads is kept only when it is not the automatic choice.
	if ((scheduled.search || current.search) && Array.isArray(scheduled.searchColumns) && !same(listOf(scheduled.searchColumns), listOf(current.searchColumns))) differences.push("columns searched");
	if (scheduled.format === "xlsx" && !same(listOf(scheduled.conditionalFormats), listOf(current.conditionalFormats))) differences.push("conditional formatting");
	return differences;
}

// measureSent is a value as the server keeps it. How it is shown (% of row
// total, its name) is in the pivot options instead.
const measureSent = ({ column, function: summary, format, decimals, when, denominator, timeRule, timeColumn }) => ({ column, function: summary, format, decimals: decimals === "" || decimals === null || !Number.isFinite(Number(decimals)) ? null : Number(decimals), when, denominator, timeRule, timeColumn });
// Which columns a search reads says nothing without a search: a restriction
// lifted leaves them named one by one.
const specSent = ({ searchColumns, ...spec }) => ({ ...spec, ...(spec.search ? { searchColumns } : {}), measures: listOf(spec.measures).map(measureSent), calculatedColumns: formulasOf(spec) });
// chartSent is a chart without what is worked out for it each time it is drawn:
// the title it gives itself, and which colour of the palette each series has.
const chartSent = ({ title, titlePeriods, seriesColors, ...chart }) => ({ ...chart, ...(titlePeriods ? { titlePeriods } : { title }), seriesColors: listOf(seriesColors).filter((series) => series?.color) });

// sentPivot is the part of a pivot's definition that its runs send: not the
// view fields the server fills in beside it, nor which columns are restricted.
function sentPivot({ format, measureNames, conditionalFormats, pivot, pivotOptions }) {
	const { compare, chart } = pivotOptions || {};
	return { format, measureNames, ...(format === "xlsx" ? { conditionalFormats } : {}), pivot: pivot && specSent(pivot), pivotOptions: { ...pivotOptions, compare: compare && specSent(compare), chart: chart && chartSent(chart) } };
}

// layoutNames are a pivot's layout switches, as a change to one is named.
const layoutNames = { hideSubtotals: "its subtotals", subtotalsAt: "where its subtotals are", hideGrandTotalRow: "its grand total row", hideGrandTotalColumn: "its Total column", flat: "whether its rows are one list" };
// plainSetting is a setting with no name of its own here, in plain words.
const plainSetting = (key) => `its ${key.replace(/([A-Z])/g, " $1").toLowerCase()}`;

// pivotDifferences is viewDifferences for a pivot. Settings that follow from
// others (a chart's automatic title from the fields, a sort's place among the
// values) are named only when those others are the same, so one change is not
// told as three.
function pivotDifferences(scheduled, current) {
	if (!scheduled.pivot || !current.pivot) return null;
	// A chart scheduled before its title could end with its periods says only the title.
	const [charted, charts] = [scheduled, current].map((request) => request.pivotOptions?.chart);
	const titled = Boolean(charted?.titlePeriods) !== Boolean(charts?.titlePeriods) && charted?.title === charts?.title;
	const plainTitle = (request) => (titled && request.pivotOptions?.chart ? { ...request, pivotOptions: { ...request.pivotOptions, chart: { ...request.pivotOptions.chart, titlePeriods: false } } } : request);
	const [before, after] = [scheduled, current].map((request) => asKept(sentPivot(plainTitle(request))));
	if (same(before, after)) return [];
	const differ = (pick) => !same(pick(before), pick(after));
	const options = (request) => request.pivotOptions || {};
	const layout = (request) => options(request).layout || {};
	const differences = [];
	const rows = differ(({ pivot }) => pivot.rows);
	const columns = differ(({ pivot }) => pivot.columns);
	if (rows) differences.push("its row fields");
	if (columns) differences.push("its column fields");
	const values = differ((request) => [request.pivot.measures, request.measureNames, rows || columns ? null : options(request).values]);
	if (values) differences.push("its values");
	const filters = differ(({ pivot }) => [listOf(pivot.filters), listOf(pivot.pivotFilters)]);
	if (filters) differences.push("its filters");
	const search = differ(({ pivot }) => [pivot.search || "", before.pivot.search || after.pivot.search ? listOf(pivot.searchColumns) : []]);
	if (search) differences.push("its search");
	const formulas = differ(({ pivot }) => pivot.calculatedColumns);
	if (formulas) differences.push("its calculated columns");
	if (differ((request) => [options(request).wholePeriods, options(request).latestPeriods])) differences.push("which periods it keeps");
	if (differ(({ pivot }) => [pivot.hideSmall?.below, pivot.hideSmall?.of || ""])) differences.push("which small groups it hides");
	const kept = (request) => {
		const { limit, operator, threshold, field } = layout(request).order || {};
		const { limit: most, operator: test, value, field: within } = request.pivot.rowRule || {};
		return [limit, operator, threshold, field, layout(request).other, most, test, value, within];
	};
	const fieldsSame = !rows && !columns && !values;
	const ranked = fieldsSame && differ(kept);
	if (ranked) differences.push("its Top N or value filter");
	else if (fieldsSame && differ((request) => [layout(request).order, layout(request).labelOrder, request.pivot.rowRule])) differences.push("its sort");
	for (const key of new Set([before, after].flatMap((request) => Object.keys(layout(request))))) {
		if (!["order", "labelOrder", "other"].includes(key) && differ((request) => [layout(request)[key]])) differences.push(layoutNames[key] || plainSetting(key));
	}
	// The compared table hides small groups as the pivot does: named once, above.
	const [compared, compares] = [options(before).compare, options(after).compare].map((table) => table && { ...table, hideSmall: undefined });
	// Still compared on screen, with a field that table lacks: it was not removed.
	const unmatched = !compares && current.comparedLeftOut;
	if (Boolean(compared) !== Boolean(compares)) differences.push(compares ? "a compared table was added" : unmatched ? `values from ${unmatched.table} are no longer in the file (${unmatched.reason})` : "its compared table was removed");
	else if (compared?.source !== compares?.source || (fieldsSame && !filters && !search && !formulas && !same(compared, compares))) differences.push("its compared table");
	if (Boolean(charted) !== Boolean(charts)) differences.push(charts ? "a chart was added" : "its chart was removed");
	else if (fieldsSame && differ((request) => [options(request).chart])) differences.push("its chart was changed");
	if (!values && differ((request) => [request.conditionalFormats])) differences.push("its conditional formatting");
	if (differ(({ pivot }) => [pivot.source])) differences.push("the table it reads");
	if (differ(({ pivot }) => [pivot.limit])) differences.push("its cell limit");
	// A setting added since is named by its own word, never passed over.
	const known = new Set(["source", "limit", "rows", "columns", "measures", "filters", "pivotFilters", "search", "searchColumns", "calculatedColumns", "rowRule", "hideSmall", "values", "wholePeriods", "latestPeriods", "layout", "compare", "chart"]);
	for (const pick of [({ pivot }) => pivot, options]) {
		for (const key of new Set([before, after].flatMap((request) => Object.keys(pick(request))))) {
			if (!known.has(key) && differ((request) => [pick(request)[key]])) differences.push(plainSetting(key));
		}
	}
	return differences.length ? differences : null;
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
const groupedBy = { daily: "day", weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" };
export function suggestedScheduleName(base, every) {
	const often = cadenceNames[every] || "";
	// A title that ends in how its date is grouped ("by region, monthly") would
	// read against how often it runs ("monthly - Weekly").
	const name = String(base || "").trim().replace(/, (daily|weekly|monthly|quarterly|yearly)$/i, (_, grouped) => `, by ${groupedBy[grouped.toLowerCase()]}`) || "Export";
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
	const emailed = saved.emailTo?.length ? ` Each one is emailed to ${saved.emailTo.join(", ")}${saved.onlyWithRows ? ", except when there are no rows" : ""}.` : "";
	if (saved.zone) return `Scheduled: ${saved.name}${next ? `, next run ${next}` : ""}. The server runs it as you, with your computer off.${emailed}`;
	return `Scheduled: ${saved.name}${next ? `, next run ${next}` : ""}. Files go to the ${folderName} folder.${emailed}`;
}

const chartKinds = { bar: "bar chart", horizontal_bar: "horizontal bar chart", stacked_bar: "stacked bar chart", line: "line chart", pie: "pie chart", donut: "donut chart", scatter: "scatter chart", kpi: "KPI card", waterfall: "waterfall chart" };

// chartFact says whether a scheduled pivot's file has its chart, and why not
// when it has none: only an Excel file draws one, and not of every kind.
// `written` says the file draws this one.
export function chartFact({ format, chart, written }) {
	if (format !== "xlsx") return "No chart: only an Excel file has one.";
	if (!chart) return "No chart: this pivot has none.";
	const kind = chartKinds[chart.type] || "chart";
	if (written) return `With its chart: ${kind}${chart.title ? `, ${chart.title}` : ""}.`;
	if (chart.type === "scatter" || chart.type === "kpi" || chart.type === "waterfall") return `No chart: a ${kind} stays on screen. Bar, line, pie and donut charts are sent.`;
	return `No chart: the file does not have the value its ${kind} plots.`;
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

// hiddenBuiltLine says which of the columns in the file are worked out from
// hidden ones (`builtFrom(column)` names those each reads): hiding a column
// does not take what is made from it out.
export function hiddenBuiltLine(shown, builtFrom) {
	const built = (shown || []).map((column) => ({ column, from: builtFrom(column) })).filter(({ from }) => from.length);
	if (!built.length) return "";
	const from = [...new Set(built.flatMap((each) => each.from))];
	const names = someNames(built.map((each) => each.column), 8);
	return `${names} ${built.length === 1 ? "is" : "are"} built from ${from.length === 1 ? "a hidden column" : "hidden columns"} (${from.join(", ")}) and ${built.length === 1 ? "is" : "are"} in the file.`;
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
	return (schedule.restricted || []).filter((part) => part.uses?.length).map((part) => {
		const request = part.sheet ? (schedule.sheets || []).find((sheet) => sheet.name === part.sheet)?.request : schedule.request;
		const source = request?.pivot?.source || request?.source || "";
		const uses = (part.uses || []).map((use) => {
			const from = use.compared ? request?.pivotOptions?.compare?.source || "" : "";
			const how = [use.own && "sent as it is", use.shownAs?.length && `shown as ${use.shownAs.join(", ")}`, use.filtered && "filters its rows", use.sorted && "sorts its rows", use.searched && "searched", use.matched && "matches the two tables"].filter(Boolean);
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
	return `Every run covers the same dates: ${fixed.map((filter) => describeFilter(filter, columnOf(filter))).join("; ")}. For dates that move on with each run, change the filter to Last N days, weeks or months, or to one such as Last calendar month, before you schedule it.${periods ? " For data that arrives late, take the date filter off and use Leave out partial periods with Keep only the latest 1 whole period in the Pivot panel's Layout: it follows where the data ends." : ""}`;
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
