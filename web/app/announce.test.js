import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { announce }] = await loadBrowserModules(["./elements.js", "./announce.js"]);
const later = () => new Promise((resolve) => setTimeout(resolve, 90));

test("a message is cleared first and then set, so the same words are read again", async () => {
	elements.gridAnnouncer = { textContent: "Now at B3" };
	announce("Now at B3");
	assert.equal(elements.gridAnnouncer.textContent, "", "cleared at once");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "Now at B3");
});

test("only the last of several quick messages is read", async () => {
	elements.gridAnnouncer = { textContent: "" };
	announce("Sorting");
	announce("Rows 1–33");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "Rows 1–33");
	announce("");
	assert.equal(elements.gridAnnouncer.textContent, "Rows 1–33", "nothing to say changes nothing");
});
