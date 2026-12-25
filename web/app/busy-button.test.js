import { test } from "node:test";
import assert from "node:assert/strict";
import { isBusy, keepFocus, whileBusy } from "./busy-button.js";

test("a busy button ignores clicks until its work ends, and is never disabled", async () => {
	const button = { disabled: false };
	let release;
	let runs = 0;
	const first = whileBusy(button, () => { runs++; return new Promise((resolve) => { release = resolve; }); });
	assert.equal(button.ariaDisabled, "true");
	assert.equal(button.disabled, false);
	assert.equal(isBusy(button), true);
	assert.equal(await whileBusy(button, () => { runs++; }), undefined);
	release("done");
	assert.equal(await first, "done");
	assert.equal(runs, 1);
	assert.equal(button.ariaDisabled, null);
	assert.equal(isBusy(button), false);
});

test("a busy button is free again after its work fails", async () => {
	const button = {};
	await assert.rejects(whileBusy(button, async () => { throw new Error("no"); }));
	assert.equal(isBusy(button), false);
});

test("focus left on the page after the work goes back to the button; focus moved on purpose stays", () => {
	const body = {};
	let focused = 0;
	const button = { isConnected: true, getClientRects: () => [{}], closest: () => null, focus() { focused++; } };
	assert.equal(keepFocus(button, { body, activeElement: body }), true);
	assert.equal(focused, 1);
	assert.equal(keepFocus(button, { body, activeElement: { id: "field" } }), false, "a field the work focused keeps it");
	assert.equal(keepFocus({ ...button, closest: () => ({}) }, { body, activeElement: body }), false, "not into a closed dialog or hidden part");
	assert.equal(keepFocus({ ...button, isConnected: false }, { body, activeElement: null }), false, "nor a button no longer on the page");
});
