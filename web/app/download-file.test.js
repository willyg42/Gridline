import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ canSaveNatively, saveDownload, savedName }] = await loadBrowserModules(["./download-file.js"]);

test("a browser (no native bridge) starts an ordinary download", async () => {
	const calls = [];
	const outcome = await saveDownload("/p", "f.csv", { native: null, toast: () => {}, browserDownload: (...args) => calls.push(args) });
	assert.equal(outcome, "started");
	assert.deepEqual(calls, [["/p", "f.csv"]]);
	assert.equal(canSaveNatively(null), false);
});

test("the desktop window saves through its dialog and offers the folder", async () => {
	const toasts = [];
	let revealed = 0;
	const native = { SaveDownload: async (path, name) => `C:\\Exports\\${name}`, ShowExportInFolder: async () => { revealed++; } };
	const outcome = await saveDownload("/p", "f.csv", { native, toast: (...args) => toasts.push(args), browserDownload: () => assert.fail("no link click") });
	assert.equal(outcome, "saved");
	assert.equal(toasts[0][0], "Saved f.csv");
	assert.equal(toasts[0][1].label, "Show in folder");
	toasts[0][1].run();
	assert.equal(revealed, 1);
});

test("closing the dialog saves nothing and says nothing", async () => {
	const toasts = [];
	const outcome = await saveDownload("/p", "f.csv", { native: { SaveDownload: async () => "" }, toast: (...args) => toasts.push(args) });
	assert.equal(outcome, "cancelled");
	assert.equal(toasts.length, 0);
});

test("a failed save is reported", async () => {
	const toasts = [];
	const outcome = await saveDownload("/p", "f.csv", { native: { SaveDownload: async () => { throw new Error("this export link has expired"); } }, toast: (...args) => toasts.push(args) });
	assert.equal(outcome, "failed");
	assert.match(toasts[0][0], /expired/);
});

test("the saved name drops the folder", () => {
	assert.equal(savedName("C:\\a\\b\\f.csv"), "f.csv");
	assert.equal(savedName("/a/b/f.csv"), "f.csv");
});
