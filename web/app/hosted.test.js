import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [hosted, steps, { state }, { elements }] = await loadBrowserModules(["./hosted.js", "./restriction-steps.js", "./state.js", "./elements.js"]);

const answer = (status, body = {}) => async () => ({ ok: status < 300, status, json: async () => body });

test("a restriction is lifted only once the server has logged it", async (t) => {
	const fetched = globalThis.fetch;
	t.after(() => { globalThis.fetch = fetched; });
	globalThis.fetch = answer(200, { person: "ANA", audit: true });
	await hosted.loadHosted();
	assert.equal(elements.hostedPerson.hidden, false);
	assert.equal(elements.openLogFolder.hidden, true, "the log is on the server");
	globalThis.fetch = answer(204);
	assert.equal(await hosted.mayLift("T", "pay"), true);
	globalThis.fetch = answer(503, { error: "not logged" });
	assert.equal(await hosted.mayLift("T", "pay"), false);
	globalThis.fetch = async () => { throw new Error("offline"); };
	assert.equal(await hosted.mayLift("T", "pay"), false);
	// A local run has no shared log, and lifts at once.
	globalThis.fetch = answer(200, {});
	await hosted.loadHosted();
	assert.equal(hosted.mayLift("T", "pay"), null);
	assert.equal(elements.hostedPerson.hidden, true);
	assert.equal(elements.openLogFolder.hidden, false);
});

test("an undo that could not be logged leaves the restriction, and can be tried again", async (t) => {
	const before = { ...state };
	t.after(() => { Object.assign(state, before); steps.restrictionHooks.mayLift = null; });
	fakeActions();
	const restriction = { source: "T", key: "pay", label: "Pay" };
	const step = { label: "Restrict Pay", domain: "restriction", previous: { restriction, on: false }, next: { restriction, on: true } };
	Object.assign(state, { editUndo: [], editRedo: [step], columnLayout: { order: ["pay"], hidden: ["pay"], pinned: [], restricted: ["pay"] } });
	const asked = [];
	steps.restrictionHooks.mayLift = async (...from) => { asked.push(from); return false; };
	await steps.restoreRestriction(step.previous);
	assert.deepEqual(asked, [["T", "pay", "undo"]]);
	assert.deepEqual([state.editUndo, state.editRedo, state.columnLayout.restricted], [[step], [], ["pay"]]);
});

test("a restriction is reported with the workbook it is in", async (t) => {
	const before = globalThis.fetch;
	t.after(async () => {
		globalThis.fetch = answer(200, {});
		await hosted.loadHosted();
		globalThis.fetch = before;
		hosted.noteWorkbook("");
	});
	globalThis.fetch = answer(200, { person: "ANA", audit: true });
	await hosted.loadHosted();
	const sent = [];
	globalThis.fetch = async (url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, status: 204, json: async () => ({}) }; };
	hosted.noteWorkbook("w1");
	await hosted.mayLift("T", "pay");
	hosted.noteWorkbook(undefined);
	await hosted.mayLift("T", "pay");
	assert.deepEqual(sent.map((body) => body.workbook), ["w1", ""]);
});
