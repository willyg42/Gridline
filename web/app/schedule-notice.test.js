import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [notice, { elements }] = await loadBrowserModules(["./schedule-notice.js", "./elements.js"]);

const run = (id, name, extra = {}) => ({ id, name, lastRun: "2026-12-27T11:11:00Z", lastOutcome: "Written", lastFile: "a.xlsx", ...extra });
const unsent = { lastEmailed: "Not emailed: the mail server could not be reached (mail.example.com:25); check File › Scheduled exports › Email settings" };

test("a run that failed or was not emailed is a failure; one that was asked not to email is not", () => {
	const failures = notice.failedRuns([
		run("a", "Fine", { lastEmailed: "Emailed to ana@example.com" }),
		run("b", "Unsent", unsent),
		run("c", "Clean week", { lastEmailed: "Not emailed: no rows this time, as asked" }),
		run("d", "Broken", { lastOutcome: "Failed: the table is gone", lastFile: "" }),
		{ id: "e", name: "New" },
	]);
	assert.deepEqual(failures.map(({ id, written }) => [id, written]), [["b", true], ["d", false]]);
});

test("the notice names the schedules and never repeats the reason", () => {
	const text = notice.failureText(notice.failedRuns([run("b", "Region by week", unsent)]), "en-US");
	assert.match(text, /^The scheduled export “Region by week” was written but not emailed on Dec 27, .+\.$/);
	assert.doesNotMatch(text, /mail\.example\.com|server/);
	assert.match(notice.failureText(notice.failedRuns([run("d", "Broken", { lastOutcome: "Failed: x", lastFile: "" })]), "en-US"), /“Broken” wrote no file on /);
	const many = notice.failedRuns(["A", "B", "C", "D", "E"].map((name) => run(name, name, unsent)));
	assert.equal(notice.failureText(many), "5 scheduled exports failed: “A” (not emailed), “B” (not emailed), “C” (not emailed) and 2 more.");
	assert.equal(notice.failureText([]), "");
});

test("a failure stays until it is looked at; the next run's is news again, and a success ends it", async (t) => {
	const kept = globalThis.fetch;
	t.after(() => { globalThis.fetch = kept; });
	let schedules = [run("b", "Unsent", unsent)];
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ schedules }) });
	await notice.checkScheduleFailures();
	assert.equal(elements.scheduleNotice.hidden, false);
	assert.match(elements.scheduleNoticeText.textContent, /“Unsent” was written but not emailed/);
	assert.match(elements.scheduleNoticeLive.textContent, /“Unsent”.*The reason is in File, Scheduled exports\./, "read out");

	notice.lookedAtSchedules(schedules);
	assert.equal(elements.scheduleNotice.hidden, true);
	await notice.checkScheduleFailures();
	assert.equal(elements.scheduleNotice.hidden, true, "looked at stays looked at");
	assert.equal(elements.scheduleNoticeLive.textContent, "");

	schedules = [run("b", "Unsent", { ...unsent, lastRun: "2026-12-28T11:11:00Z" })];
	await notice.checkScheduleFailures();
	assert.equal(elements.scheduleNotice.hidden, false, "the next run failed too");
	schedules = [run("b", "Unsent", { lastEmailed: "Emailed to ana@example.com", lastRun: "2026-12-29T11:11:00Z" })];
	await notice.checkScheduleFailures();
	assert.equal(elements.scheduleNotice.hidden, true, "a later run went out");
});
