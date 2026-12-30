import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";

// A fetch that answers like a server keeping workbooks, recording each call.
function workbookServer({ revision = 1, workbooks = true } = {}) {
	const server = { revision, calls: [], respond: null };
	globalThis.fetch = async (path, options = {}) => {
		server.calls.push({ path, method: options.method || "GET", body: options.body });
		const reply = server.respond?.(path, options) || defaultReply(server, path, options, workbooks);
		return { ok: reply.status < 300, status: reply.status, json: async () => reply.body };
	};
	return server;
}

function defaultReply(server, path, options, workbooks) {
	if (path === "/api/v1/connection") return { status: 200, body: { connection: {}, workbooks } };
	if (options.method === "PUT") {
		const base = JSON.parse(options.body).baseRevision;
		if (base !== server.revision) return { status: 409, body: { error: "changed", workbook: { revision: server.revision, updatedBy: "BEN", updatedAt: "2026-12-08T15:04:00Z" } } };
		server.revision += 1;
		return { status: 200, body: { id: "w1", name: "Plan", revision: server.revision } };
	}
	return { status: 200, body: { id: "w1", name: "Plan", revision: server.revision, content: {} } };
}

function memoryStorage(entries = {}) {
	const values = new Map(Object.entries(entries));
	return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key), values };
}

const [serverWorkbooks, autosave, { state, workbookStorageKey }, { elements }] = await loadBrowserModules(["./server-workbooks.js", "./workbook-autosave.js", "./state.js", "./elements.js"]);
const bindingKey = `${workbookStorageKey}:server`;
globalThis.addEventListener = () => {};

function freshWorkbook() {
	Object.assign(state, { activeWorksheetId: "s1", worksheets: [{ id: "s1", name: "Sheet 1", objects: [], activeObjectId: "", cells: {} }] });
}

test("a window bound to a server workbook resumes it and saves there, one save at a time", async () => {
	fakeActions();
	freshWorkbook();
	const server = workbookServer({ revision: 3 });
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 3 }) });
	autosave.noteWrittenToFile();
	await serverWorkbooks.registerServerWorkbookEvents();
	assert.equal(elements.openServerWorkbook.hidden, false, "the server items show when the server keeps workbooks");
	assert.equal(autosave.serverBound(), true);
	assert.equal(autosave.describeAutosave({ name: "Plan" }), "Autosaving to Plan");
	// Two saves started together run in turn, each from the revision the last made.
	const [first, second] = await Promise.all([autosave.saveToServerNow(), autosave.saveToServerNow()]);
	assert.equal(first && second, true);
	const puts = server.calls.filter((call) => call.method === "PUT").map((call) => JSON.parse(call.body));
	assert.deepEqual(puts.map((body) => [body.baseRevision, body.kind]), [[3, "save"], [4, "save"]]);
	assert.equal(JSON.parse(globalThis.localStorage.getItem(bindingKey)).revision, 5, "the new revision is remembered for the next load");
	assert.equal(autosave.hasUnsavedWork(), false, "a bound window never asks before replacing; pending changes are saved first");
	// Someone else saves: this window's next save conflicts, shows the bar and stops.
	server.revision = 8;
	assert.equal(await autosave.saveToServerNow(), false);
	assert.equal(elements.serverConflictBar.hidden, false);
	assert.match(elements.serverConflictText.textContent, /^BEN saved this workbook at /);
	const putsBefore = server.calls.filter((call) => call.method === "PUT").length;
	autosave.scheduleAutosave();
	assert.equal(await autosave.saveToServerNow(), false, "no save is tried while in conflict");
	assert.equal(server.calls.filter((call) => call.method === "PUT").length, putsBefore);
	autosave.noteWrittenToFile("not this workbook");
	assert.equal(autosave.hasUnsavedWork(), true, "in conflict, replacing the workbook asks first");
	autosave.noteServerTarget(null);
});

test("a workbook deleted elsewhere unbinds the window and keeps the browser copy", async () => {
	fakeActions();
	freshWorkbook();
	const server = workbookServer();
	server.respond = (path) => (path.startsWith("/api/v1/workbooks/") ? { status: 404, body: { error: "workbook not found" } } : null);
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 1 }) });
	const calls = fakeActions();
	await serverWorkbooks.registerServerWorkbookEvents();
	assert.equal(autosave.serverBound(), false);
	assert.equal(globalThis.localStorage.getItem(bindingKey), null);
	assert.deepEqual(calls.find(([name]) => name === "showToast"), ["showToast", "Plan is no longer among your workbooks on the server. This copy is kept in this browser."]);
});

test("unsaved changes made before a reload are saved when the page loads", async () => {
	fakeActions();
	freshWorkbook();
	workbookServer({ revision: 2 });
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 2 }) });
	autosave.noteWrittenToFile("an older workbook");
	const scheduled = [];
	const realSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = (callback, delay) => { scheduled.push({ callback, delay }); return scheduled.length; };
	try {
		await serverWorkbooks.registerServerWorkbookEvents();
	} finally {
		globalThis.setTimeout = realSetTimeout;
	}
	assert.equal(scheduled.length, 1, "an autosave is scheduled for the changes");
	assert.equal(scheduled[0].delay, autosave.autosaveDelayMilliseconds);
	autosave.noteServerTarget(null);
});

test("an autosave with nothing changed since the last save sends nothing", async () => {
	fakeActions();
	freshWorkbook();
	const server = workbookServer({ revision: 2 });
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 2 }) });
	autosave.noteWrittenToFile();
	await serverWorkbooks.registerServerWorkbookEvents();
	const realSetTimeout = globalThis.setTimeout;
	const scheduled = [];
	globalThis.setTimeout = (callback) => { scheduled.push(callback); return scheduled.length; };
	try {
		autosave.scheduleAutosave();
		await scheduled.at(-1)();
		assert.equal(server.calls.filter((call) => call.method === "PUT").length, 0, "refreshing a table is not a change");
		state.worksheets[0].name = "Renamed";
		autosave.scheduleAutosave();
		await scheduled.at(-1)();
		assert.equal(server.calls.filter((call) => call.method === "PUT").length, 1);
	} finally {
		globalThis.setTimeout = realSetTimeout;
		autosave.noteServerTarget(null);
	}
});

test("a workbook shared with you is view only: nothing is saved and the bar says so", async () => {
	fakeActions();
	freshWorkbook();
	const server = workbookServer({ revision: 4 });
	server.respond = (path, options) => (path === "/api/v1/workbooks/w1" && !options.method
		? { status: 200, body: { id: "w1", name: "Plan", revision: 4, role: "viewer", owner: "ANA", content: {} } } : null);
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 4, role: "viewer", owner: "ANA" }) });
	autosave.noteWrittenToFile("an older workbook");
	const scheduled = [];
	const realSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = (callback) => { scheduled.push(callback); return scheduled.length; };
	try {
		await serverWorkbooks.registerServerWorkbookEvents();
		autosave.scheduleAutosave();
	} finally {
		globalThis.setTimeout = realSetTimeout;
	}
	assert.equal(scheduled.length, 0, "a viewer's changes are never autosaved");
	assert.equal(autosave.serverReadOnly(), true);
	assert.equal(await autosave.saveToServerNow(), false);
	assert.equal(server.calls.filter((call) => call.method === "PUT").length, 0);
	assert.equal(elements.serverConflictBar.hidden, false);
	assert.match(elements.serverConflictText.textContent, /^View only: ANA shared this workbook with you/);
	assert.equal(elements.serverConflictReload.hidden, true);
	assert.equal(elements.shareServerWorkbook.hidden, true, "only the owner shares");
	assert.equal(elements.serverHistoryButton.hidden, false, "viewers see the history too");
	assert.equal(autosave.hasUnsavedWork(), false, "exploring a shared workbook is not work to save");
	autosave.noteServerTarget(null);
});

test("the owner of a bound workbook can share it", async () => {
	fakeActions();
	freshWorkbook();
	workbookServer({ revision: 1 });
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 1 }) });
	autosave.noteWrittenToFile();
	await serverWorkbooks.registerServerWorkbookEvents();
	assert.equal(elements.shareServerWorkbook.hidden, false);
	assert.equal(elements.serverHistoryButton.hidden, false);
	assert.equal(elements.serverConflictBar.hidden, true);
	autosave.noteServerTarget(null);
});

test("without server workbooks the items stay hidden and an old binding is dropped", async () => {
	fakeActions();
	freshWorkbook();
	workbookServer({ workbooks: false });
	elements.openServerWorkbook.hidden = true;
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 1 }) });
	await serverWorkbooks.registerServerWorkbookEvents();
	assert.equal(elements.openServerWorkbook.hidden, true);
	assert.equal(autosave.serverBound(), false);
	assert.equal(globalThis.localStorage.getItem(bindingKey), null);
});

test("a page left open while somebody else signs in keeps its workbook's place on the server", async (t) => {
	fakeActions();
	freshWorkbook();
	const { browserScope } = await import("./globals.js");
	browserScope.person = "ANA";
	t.after(() => { browserScope.person = ""; autosave.noteServerTarget(null); });
	const server = workbookServer({ revision: 1 });
	globalThis.localStorage = memoryStorage({ [bindingKey]: JSON.stringify({ id: "w1", name: "Plan", revision: 1 }) });
	autosave.noteWrittenToFile();
	await serverWorkbooks.registerServerWorkbookEvents();
	server.respond = (path) => (path.startsWith("/api/v1/workbooks/") ? { status: 404, body: {} } : path === "/api/v1/connection" ? { status: 200, body: { person: "BEN" } } : null);
	assert.equal(await autosave.saveToServerNow(), false);
	assert.match(autosave.autosaveProblem(), /BEN is signed in now/);
	assert.equal(JSON.parse(globalThis.localStorage.getItem(bindingKey)).id, "w1");
});
