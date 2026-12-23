import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [menu, autosave] = await loadBrowserModules(["./file-menu.js", "./workbook-autosave.js"]);

const press = (key, modifiers = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers });

test("the usual file shortcuts map to File menu commands", () => {
	assert.equal(menu.fileShortcut(press("o", { ctrlKey: true })), "open");
	assert.equal(menu.fileShortcut(press("s", { ctrlKey: true })), "save");
	assert.equal(menu.fileShortcut(press("S", { ctrlKey: true, shiftKey: true })), "saveAs");
	assert.equal(menu.fileShortcut(press("p", { ctrlKey: true })), "print");
	assert.equal(menu.fileShortcut(press("P", { ctrlKey: true, shiftKey: true })), "", "Ctrl+Shift+P is the command palette, not print");
	assert.equal(menu.fileShortcut(press("s", { metaKey: true })), "save", "Command works on Apple keyboards");
	assert.equal(menu.fileShortcut(press("s")), "", "a plain s is typing");
	assert.equal(menu.fileShortcut(press("o", { ctrlKey: true, shiftKey: true })), "");
	assert.equal(menu.fileShortcut(press("s", { ctrlKey: true, altKey: true })), "");
	assert.equal(menu.fileShortcut(press("k", { ctrlKey: true })), "", "search keeps its own shortcut");
});

test("shortcut hints use the platform's modifier", () => {
	assert.equal(menu.shortcutLabel("Win32", "S"), "Ctrl+S");
	assert.equal(menu.shortcutLabel("Win32", "Shift S"), "Ctrl+Shift+S");
	assert.equal(menu.shortcutLabel("MacIntel", "S"), "⌘S");
	assert.equal(menu.shortcutLabel("macOS", "Shift S"), "⌘⇧S");
});

test("forgetting the file drops a pending autosave", async () => {
	const writes = [];
	globalThis.window.go = { desktop: { DesktopFiles: { AutosaveWorkbook: async (text) => { writes.push(text); return "x"; } } } };
	const realSetTimeout = globalThis.setTimeout;
	const realClearTimeout = globalThis.clearTimeout;
	const pending = new Map();
	globalThis.setTimeout = (callback) => { pending.set(pending.size + 1, callback); return pending.size; };
	globalThis.clearTimeout = (id) => { pending.delete(id); };
	try {
		autosave.noteBoundFile("plan.gridline");
		autosave.scheduleAutosave();
		assert.equal(pending.size, 1);
		autosave.noteBoundFile("");
		assert.equal(pending.size, 0, "a new workbook never writes to the old file");
		await autosave.flushAutosave();
		assert.equal(writes.length, 0);
	} finally {
		globalThis.setTimeout = realSetTimeout;
		globalThis.clearTimeout = realClearTimeout;
		delete globalThis.window.go;
	}
});
