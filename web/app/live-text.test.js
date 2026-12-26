import test from "node:test";
import assert from "node:assert/strict";
import { setLiveText } from "./live-text.js";

// a11y (round 24): the status bar was rewritten with the same words on each arrow key.
test("a live region is written only when its words change", () => {
	let writes = 0;
	let text = "";
	const element = { get textContent() { return text; }, set textContent(value) { writes += 1; text = value; } };
	setLiveText(element, "Count 1");
	setLiveText(element, "Count 1");
	assert.equal(writes, 1, "the same words are not written again");
	setLiveText(element, "Count 2");
	assert.equal(text, "Count 2");
	assert.equal(writes, 2);
	setLiveText(null, "x");
});
