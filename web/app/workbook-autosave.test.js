import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [autosave, { state }, { elements }] = await loadBrowserModules(["./workbook-autosave.js", "./state.js", "./elements.js"]);

test("autosave status names the bound file and reports failures", () => {
	assert.equal(autosave.describeAutosave({ name: "" }), "");
	assert.equal(autosave.describeAutosave({ name: "plan.gridline" }), "Autosaving to plan.gridline");
	assert.equal(autosave.describeAutosave({ name: "plan.gridline", failed: true }), "Could not save plan.gridline");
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

test("a file handed over by the system opens, asking first only when the current workbook could be lost", async () => {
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
	let blank = false;
	try {
		// At launch: the double-clicked file is taken while the page starts.
		waiting = [{ name: "plan.gridline", content: "{}" }];
		await autosave.registerAutosave(async (name, text, options) => { adopted.push({ name, ...options }); return true; }, async () => {}, () => blank);
		assert.deepEqual(adopted, [{ name: "plan.gridline", ask: true }], "an unsaved, non-empty workbook is protected by a question");
		assert.equal(await autosave.openRequestedWorkbook(native), false, "each request is opened once");
		waiting = [{ name: "next.gridline", content: "{}" }];
		blank = true;
		await autosave.openRequestedWorkbook(native, { blank: () => blank });
		assert.deepEqual(adopted.at(-1), { name: "next.gridline", ask: false }, "an empty workbook is replaced without asking");
		blank = false;
		autosave.noteBoundFile("plan.gridline");
		waiting = [{ name: "other.gridline", content: "{}" }];
		await autosave.openRequestedWorkbook(native, { blank: () => blank });
		assert.deepEqual(adopted.at(-1), { name: "other.gridline", ask: false }, "a workbook already saved to its file is replaced without asking");
		assert.equal(await autosave.openRequestedWorkbook({}), false, "a browser has no files to hand over");
	} finally {
		autosave.noteBoundFile("");
		delete globalThis.window.go;
		if (!hadListener) delete globalThis.window.addEventListener;
	}
});
