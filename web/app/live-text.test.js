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

// a11y (round 25): a sheet that loads said its rows from the announcer and
// again from the status bar.
test("a quiet write is not read, and the region is live again for the next change", () => {
	const attributes = { "aria-live": "polite" };
	const element = { textContent: "Select cells to summarize", dataset: {}, getAttribute: (name) => attributes[name], setAttribute: (name, value) => { attributes[name] = value; } };
	setLiveText(element, "Count 1", { quiet: true });
	assert.equal(element.textContent, "Count 1");
	assert.equal(attributes["aria-live"], "off", "the load's summary is not read");
	setLiveText(element, "Count 1");
	assert.equal(attributes["aria-live"], "off", "the same words again do not make it live in the same moment");
	setLiveText(element, "Count 2  ·  Sum 3");
	assert.equal(attributes["aria-live"], "polite", "a selection the person makes is read");
	assert.equal(element.textContent, "Count 2  ·  Sum 3");
});
