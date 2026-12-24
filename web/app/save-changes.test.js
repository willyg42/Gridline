import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { askToSaveChanges }] = await loadBrowserModules(["./elements.js", "./save-changes.js"]);

function button() {
	const listeners = new Set();
	return { focused: 0, focus() { this.focused += 1; }, addEventListener(_, handler) { listeners.add(handler); }, removeEventListener(_, handler) { listeners.delete(handler); }, click() { for (const handler of [...listeners]) handler(); }, listeners };
}

function setUp() {
	let onClose = null;
	const dialog = {
		open: false,
		showModal() { this.open = true; },
		close() { this.open = false; onClose?.(); },
		addEventListener(type, handler) { if (type === "close") onClose = handler; },
		removeEventListener(type, handler) { if (type === "close" && onClose === handler) onClose = null; },
	};
	Object.assign(elements, { saveChangesDialog: dialog, saveChangesMessage: { textContent: "" }, saveChangesSave: button(), saveChangesDiscard: button(), saveChangesCancel: button() });
	return dialog;
}

test("the question names what replaces the work and resolves to the button chosen", async () => {
	for (const [name, answer] of [["saveChangesSave", "save"], ["saveChangesDiscard", "discard"], ["saveChangesCancel", "cancel"]]) {
		const dialog = setUp();
		const asked = askToSaveChanges("opening plan.gridline");
		assert.equal(dialog.open, true);
		assert.equal(elements.saveChangesSave.focused, 1, "Save is the default button");
		assert.match(elements.saveChangesMessage.textContent, /opening plan\.gridline replaces them/);
		elements[name].click();
		assert.equal(await asked, answer);
		assert.equal(dialog.open, false);
		for (const other of ["saveChangesSave", "saveChangesDiscard", "saveChangesCancel"]) assert.equal(elements[other].listeners.size, 0, "listeners are removed");
	}
});

test("Escape or closing the dialog any other way counts as cancel", async () => {
	const dialog = setUp();
	const asked = askToSaveChanges("the new workbook");
	dialog.close();
	assert.equal(await asked, "cancel");
});
