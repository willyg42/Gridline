// A scheduled export that failed while no one was looking: a run that wrote no
// file, or whose email did not go out, is said above the sheet, by name, with
// a way to Scheduled exports, where the reason is. It stays, after a reload
// too, until that list has been opened, it is dismissed, or a later run of the
// schedule succeeds. The reason is not repeated here: no server's address or
// message is on the page until someone asks for it.
import { scopedFetch } from "./connection-scope.js";
import { elements } from "./elements.js";
import { setLiveText } from "./live-text.js";
import { emailProblem, runProblem } from "./scheduled-exports-model.js";

const path = "/api/v1/export-schedules";
const seenKey = "gridline:schedule-failures-seen";
// Runs happen by the clock, so the list is read again this often while the page is in view.
const checkEvery = 60_000;
const namedAtMost = 3;

// failedRuns are the schedules whose last run failed: { id, run, at, name,
// written }, run naming that run, so the next one's failure is news again.
export function failedRuns(schedules) {
	return (schedules || []).flatMap((schedule) => {
		const noFile = Boolean(runProblem(schedule));
		if (!noFile && !emailProblem(schedule)) return [];
		return [{ id: schedule.id, run: String(schedule.lastRun || ""), at: schedule.lastRun, name: String(schedule.name || "Export"), written: !noFile }];
	});
}

// unseenFailures leaves out the runs already looked at (`seen`, by schedule).
export const unseenFailures = (failures, seen) => failures.filter((failure) => seen[failure.id] !== failure.run);

// failureText says which exports failed and how.
export function failureText(failures, locale) {
	if (!failures.length) return "";
	if (failures.length === 1) {
		const [{ name, written, at }] = failures;
		const moment = new Date(at);
		const when = Number.isNaN(moment.getTime()) ? "" : ` on ${moment.toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
		return written ? `The scheduled export “${name}” was written but not emailed${when}.` : `The scheduled export “${name}” wrote no file${when}.`;
	}
	const named = failures.slice(0, namedAtMost).map(({ name, written }) => `“${name}” (${written ? "not emailed" : "no file written"})`);
	const more = failures.length - named.length;
	if (more) named.push(`${more} more`);
	return `${failures.length} scheduled exports failed: ${named.slice(0, -1).join(", ")} and ${named.at(-1)}.`;
}

let failures = [];
// What was looked at, when the browser keeps nothing.
let remembered = {};

function readSeen() {
	try {
		const kept = JSON.parse(localStorage.getItem(seenKey) || "{}");
		return kept && typeof kept === "object" ? { ...remembered, ...kept } : remembered;
	} catch {
		return remembered;
	}
}

function render() {
	if (!elements.scheduleNotice) return;
	const unseen = unseenFailures(failures, readSeen());
	const text = failureText(unseen);
	// Focus in a notice that goes would be lost.
	const focused = !unseen.length && elements.scheduleNotice.contains?.(document.activeElement);
	elements.scheduleNoticeText.textContent = text;
	elements.scheduleNotice.hidden = !unseen.length;
	// Read out from a region that is always there: one shown with its words is often not.
	setLiveText(elements.scheduleNoticeLive, text && `${text} The reason is in File, Scheduled exports.`);
	if (focused) elements.grid?.focus?.({ preventScroll: true });
}

// lookedAtSchedules marks every failure as seen: the list that says why is open.
export function lookedAtSchedules(schedules) {
	if (schedules) failures = failedRuns(schedules);
	// Only the schedules there are, so what is kept does not grow.
	remembered = Object.fromEntries(failures.map((failure) => [failure.id, failure.run]));
	try {
		localStorage.setItem(seenKey, JSON.stringify(remembered));
	} catch { /* kept for this page only */ }
	render();
}

// checkScheduleFailures reads how the schedules' last runs went.
export async function checkScheduleFailures() {
	try {
		// notice: a hosted server may answer from memory, asked this often.
		const response = await scopedFetch(`${path}?notice=1`);
		if (!response.ok) return;
		failures = failedRuns((await response.json()).schedules);
		render();
	} catch { /* said at the next check */ }
}

let timer = 0;

// registerScheduleNotice watches for failed runs where schedules run on this
// computer. open shows Scheduled exports; schedules is the list as just read.
export function registerScheduleNotice(open, schedules) {
	failures = failedRuns(schedules);
	render();
	if (timer) return;
	elements.scheduleNoticeOpen?.addEventListener("click", open);
	elements.scheduleNoticeDismiss?.addEventListener("click", () => lookedAtSchedules());
	timer = setInterval(() => { if (!document.hidden) checkScheduleFailures(); }, checkEvery);
	timer?.unref?.();
	document.addEventListener?.("visibilitychange", () => { if (!document.hidden) checkScheduleFailures(); });
}
