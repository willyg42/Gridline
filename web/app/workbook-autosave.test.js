import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [autosave, { state }, { elements }] = await loadBrowserModules(["./workbook-autosave.js", "./state.js", "./elements.js"]);

test("autosave status names the bound file and reports failures", () => {
	assert.equal(autosave.describeAutosave({ name: "" }), "");
	assert.equal(autosave.describeAutosave({ name: "plan.gridline" }), "Autosaving to plan.gridline");
	assert.equal(autosave.describeAutosave({ name: "plan.gridline", failed: true }), "Could not save plan.gridline");
	assert.equal(autosave.describeAutosave({ name: "Plan", failed: true, conflict: true }), "Not saved: Plan changed elsewhere");
	assert.equal(autosave.describeSaved({ desktop: false, fileName: "", storeFailed: true, server: true }).text, "", "a server workbook's status replaces the browser label");
});

test("changes write once to the bound file, and nothing is written before a file is bound", async () => {
	const writes = [];
	globalThis.window.go = { desktop: { DesktopFiles: { AutosaveWorkbook: async (text) => { writes.push(text); return "x"; }, CurrentWorkbook: async () => ({ name: "plan.gridline" }), RecentWorkbooks: async () => [] } } };
	Object.assign(state, { activeWorksheetId: "w1", worksheets: [{ id: "w1", name: "Sheet 1", objects: [], activeObjectId: "" }] });
	const scheduled = [];
	const realSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = (callback, delay) => { scheduled.push({ callback, delay }); return scheduled.length; };
	try {
		autosave.scheduleAutosave();
		assert.equal(scheduled.length, 0, "unbound windows never schedule a write");
		autosave.noteBoundFile("plan.gridline");
		autosave.scheduleAutosave();
		autosave.scheduleAutosave();
		assert.equal(scheduled.length, 2);
		assert.equal(scheduled[1].delay, autosave.autosaveDelayMilliseconds);
		await scheduled[1].callback();
		assert.equal(writes.length, 1);
		assert.ok(writes[0].includes("Sheet 1"), "the written text is the workbook");
	} finally {
		globalThis.setTimeout = realSetTimeout;
		autosave.noteBoundFile("");
		delete globalThis.window.go;
	}
});

test("a failed write is shown, and the next success clears it", async () => {
	let fail = true;
	globalThis.window.go = { desktop: { DesktopFiles: { AutosaveWorkbook: async () => { if (fail) throw new Error("disk full"); return "x"; } } } };
	const status = { textContent: "", title: "", hidden: true, classList: { toggle() {} } };
	elements.autosaveState = status;
	const realSetTimeout = globalThis.setTimeout;
	let pending;
	globalThis.setTimeout = (callback) => { pending = callback; return 1; };
	try {
		autosave.noteBoundFile("plan.gridline");
		autosave.scheduleAutosave();
		await pending();
		assert.equal(status.textContent, "Could not save plan.gridline");
		assert.equal(status.title, "disk full");
		fail = false;
		autosave.scheduleAutosave();
		await pending();
		assert.equal(status.textContent, "Autosaving to plan.gridline");
	} finally {
		globalThis.setTimeout = realSetTimeout;
		autosave.noteBoundFile("");
		elements.autosaveState = undefined;
		delete globalThis.window.go;
	}
});

test("closing the window writes pending changes first, then lets it close", async () => {
	const order = [];
	globalThis.window.go = { desktop: { DesktopFiles: { AutosaveWorkbook: async () => { order.push("file"); return "x"; } } } };
	const realSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = () => 1;
	try {
		autosave.noteBoundFile("plan.gridline");
		autosave.scheduleAutosave();
		const native = { ReadyToClose: async () => order.push("close") };
		await autosave.finishBeforeClose(async () => order.push("browser copy"), native);
		assert.deepEqual(order, ["file", "browser copy", "close"]);
	} finally {
		globalThis.setTimeout = realSetTimeout;
		autosave.noteBoundFile("");
		delete globalThis.window.go;
	}
});

test("the window closes even when the last save fails", async () => {
	let closed = false;
	await assert.rejects(autosave.finishBeforeClose(async () => { throw new Error("disk full"); }, { ReadyToClose: async () => { closed = true; } }));
	assert.equal(closed, true);
});

test("work counts as unsaved only when it is in no file and not empty, across restarts", () => {
	const stored = new Map();
	const hadStorage = "localStorage" in globalThis;
	const realStorage = globalThis.localStorage;
	globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)) };
	Object.assign(state, { activeWorksheetId: "w1", worksheets: [{ id: "w1", name: "Sheet 1", objects: [], activeObjectId: "" }] });
	try {
		assert.equal(autosave.hasUnsavedWork(() => true), false, "an empty workbook has nothing to lose");
		assert.equal(autosave.hasUnsavedWork(), true, "a workbook never written to a file");
		autosave.noteWrittenToFile();
		assert.equal(autosave.hasUnsavedWork(), false, "the same workbook was written to a file, even in an earlier session");
		state.activeWorksheetId = "w2";
		assert.equal(autosave.hasUnsavedWork(), false, "switching worksheets is not a change");
		const table = { type: "connectedTable", id: "t1", name: "Orders", source: "DB.S.T", lastRefreshedAt: "2026-01-01T00:00:00Z", lastQueryId: "q1", lastElapsedMS: 5 };
		state.worksheets[0].objects = [table];
		autosave.noteWrittenToFile();
		Object.assign(table, { lastRefreshedAt: "2026-01-02T00:00:00Z", lastQueryId: "q2", lastElapsedMS: 9 });
		assert.equal(autosave.hasUnsavedWork(), false, "a table refreshing as it loads is not a change");
		state.worksheets[0].name = "Renamed";
		assert.equal(autosave.hasUnsavedWork(), true, "a change since the last write");
		globalThis.window.go = { desktop: { DesktopFiles: {} } };
		autosave.noteBoundFile("plan.gridline");
		assert.equal(autosave.hasUnsavedWork(), false, "a window autosaving to a file writes its changes there first");
		globalThis.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
		autosave.noteBoundFile("");
		autosave.noteWrittenToFile();
		assert.equal(autosave.hasUnsavedWork(), true, "without storage, asking is the safe answer");
	} finally {
		autosave.noteBoundFile("");
		delete globalThis.window.go;
		if (hadStorage) globalThis.localStorage = realStorage;
		else delete globalThis.localStorage;
	}
});

test("a file handed over by the system opens once, at launch and from a second launch", async () => {
	const adopted = [];
	let waiting = [];
	let current = {};
	const native = {
		CurrentWorkbook: async () => current,
		RecentWorkbooks: async () => [],
		TakeRequestedWorkbook: async () => waiting.shift() || {},
	};
	globalThis.window.go = { desktop: { DesktopFiles: native } };
	const hadListener = "addEventListener" in globalThis.window;
	globalThis.window.addEventListener ??= () => {};
	try {
		// At launch: the double-clicked file is taken while the page starts.
		waiting = [{ name: "plan.gridline", content: "{}" }];
		await autosave.registerAutosave(async (name) => { adopted.push(name); return true; }, async () => {});
		assert.deepEqual(adopted, ["plan.gridline"]);
		assert.equal(await autosave.openRequestedWorkbook(native), false, "each request is opened once");
		waiting = [{ name: "next.gridline", content: "{}" }];
		assert.equal(await autosave.openRequestedWorkbook(native), true);
		assert.deepEqual(adopted, ["plan.gridline", "next.gridline"], "a second launch hands its file over too");
		assert.equal(await autosave.openRequestedWorkbook({}), false, "a browser has no files to hand over");
	} finally {
		autosave.noteBoundFile("");
		delete globalThis.window.go;
		if (!hadListener) delete globalThis.window.addEventListener;
	}
});
