import test from "node:test";
import assert from "node:assert/strict";
import { nextClose, onClosed } from "./dialog-close.js";

// A dialog whose close event can be delivered late, as the browser does.
function fakeDialog() {
	const target = new EventTarget();
	target.open = false;
	target.showModal = () => { target.open = true; };
	target.close = () => { target.open = false; };
	target.deliverClose = () => target.dispatchEvent(new Event("close"));
	return target;
}

test("a late close event from an earlier opening is not the new opening closing", async () => {
	const dialog = fakeDialog();
	const closes = [];
	onClosed(dialog, () => closes.push("closed"));
	dialog.showModal();
	dialog.close();
	dialog.showModal(); // opened again before the first close event arrived
	dialog.deliverClose();
	assert.deepEqual(closes, [], "skipped while open again");
	dialog.close();
	dialog.deliverClose();
	assert.deepEqual(closes, ["closed"]);
});

test("a question waits for its own close, not an earlier one's", async () => {
	const dialog = fakeDialog();
	dialog.showModal();
	dialog.close(); // the first question, cancelled; its event still to come
	const second = nextClose(dialog);
	dialog.showModal();
	let answered = false;
	second.then(() => { answered = true; });
	dialog.deliverClose();
	await Promise.resolve();
	assert.equal(answered, false, "the late event does not answer the second question");
	dialog.close();
	dialog.deliverClose();
	await second;
	assert.equal(answered, true);
	dialog.deliverClose();
	assert.equal(answered, true, "and it stops listening once answered");
});
