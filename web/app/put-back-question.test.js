import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ askedAboutPuttingBack }, { elements }] = await loadBrowserModules(["./schedule-views.js", "./elements.js"]);

const pack = { name: "Pack", emailTo: ["ana@example.com"] };
const parts = [{ schedule: pack, sheet: null, name: "West" }, { schedule: pack, sheet: 0, name: "Leaders" }];

// Sending restricted values again is the riskier step: asked first, with who
// receives them, and nothing is sent unless it is agreed to.
test("putting a column back asks first, naming every sheet and who receives it", async (t) => {
	const dialog = elements.replaceScheduledDialog;
	const before = { showModal: dialog.showModal, addEventListener: dialog.addEventListener, replace: elements.replaceScheduledList.replaceChildren };
	t.after(() => { Object.assign(dialog, { showModal: before.showModal, addEventListener: before.addEventListener }); elements.replaceScheduledList.replaceChildren = before.replace; });
	let answer = "";
	let closed;
	dialog.removeEventListener = () => {};
	dialog.addEventListener = (name, act) => { if (name === "close") closed = act; };
	dialog.showModal = () => queueMicrotask(() => { dialog.returnValue = answer; dialog.open = false; closed(); });
	let lines = [];
	elements.replaceScheduledList.replaceChildren = (...items) => { lines = items.map((item) => item.textContent); };

	assert.equal(await askedAboutPuttingBack(parts, ["Pay"]), false, "closed or cancelled sends nothing");
	assert.equal(elements.replaceScheduledTitle.textContent, "Send Pay again?");
	assert.deepEqual(lines, ["Pack, emailed to ana@example.com", "Pack (sheet Leaders), emailed to ana@example.com"]);
	assert.equal(elements.replaceScheduledConfirm.textContent, "Send from all 2");
	answer = "change";
	assert.equal(await askedAboutPuttingBack(parts.slice(0, 1), ["Pay"]), true);
	assert.equal(elements.replaceScheduledConfirm.textContent, "Send it again");
});
