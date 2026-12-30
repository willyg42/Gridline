import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [hosting, { elements }, model] = await loadBrowserModules(["./schedule-hosting.js", "./elements.js", "./scheduled-exports-model.js"]);

test("on a server the form says whose access it reads with, and needs someone to email", (t) => {
	t.after(() => hosting.noteHosting({}));
	const server = { configured: true, managed: true, from: "reports@example.com", allowedDomains: ["example.com"] };
	hosting.noteHosting({ schedules: [] });
	assert.equal(hosting.hostedRecipientsProblem([], server), "", "a local run may only write files");
	assert.match(hosting.whereText("Scheduled exports"), /Scheduled exports folder/);
	hosting.noteHosting({ hosted: true, owner: "ANA" });
	assert.equal(elements.scheduledExportsFolder.hidden, true);
	assert.match(hosting.whereText("x"), /as you, ANA/);
	assert.match(hosting.hostedRecipientsProblem([], server), /at least one person/);
	assert.equal(hosting.hostedRecipientsProblem(["Jo <jo@Example.com>", "li@other.test"], server), "", "the server refuses it, and the audit log has that");
	assert.equal(hosting.hostedRecipientsProblem(["Jo <jo@Example.com>"], server), "");
	assert.match(hosting.hostedRecipientsProblem(["jo@example.com"], { unavailable: true }), /not set up here/);
	assert.match(hosting.managedMailText(server), /from reports@example.com\. Only to addresses at example.com/);
});

test("a paused schedule, and one of a server, say so in their line", () => {
	const schedule = { every: "day", at: "07:30", request: { format: "csv" } };
	assert.match(model.scheduleDetail({ ...schedule, paused: true }, String, "en-US"), /paused/);
	const run = { ...schedule, zone: "America/Chicago", lastRun: "2026-12-28T13:30:00Z", lastOutcome: "Written", lastFile: "a.csv", lastRows: 2, lastEmailed: "Emailed to a@example.com, b@example.com" };
	const text = model.scheduleDetail(run, String, "en-US");
	assert.match(text, /America\/Chicago/);
	assert.match(text, /File written, 2 rows/);
	assert.match(text, /add an address under Edit to be told/);
	assert.match(model.scheduleDetail({ ...run, noticeTo: "ana@example.com" }, String, "en-US"), /ana@example\.com is emailed if it has to wait/);
	assert.match(hosting.waitingText([{ noticeTo: "" }]), /only for a schedule that has an address/);
	assert.equal(hosting.waitingText([{ noticeTo: "a@example.com" }]), "You are emailed then.");
	assert.doesNotMatch(model.savedText({ ...run, name: "A" }, "x", "en-US"), /folder/);
});
