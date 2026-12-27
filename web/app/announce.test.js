import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { announce, announceFirst, cancelAnnouncement }] = await loadBrowserModules(["./elements.js", "./announce.js"]);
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

test("a sheet's name leads the rows it loads, which would otherwise replace it", async () => {
	elements.gridAnnouncer = { textContent: "" };
	announceFirst("Orders, sheet 2 of 3");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "Orders, sheet 2 of 3");
	announce("Rows 1–21 · Page 1");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "Orders, sheet 2 of 3. Rows 1–21 · Page 1");
	announce("Sorted by Region");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "Sorted by Region", "said once, not before every message");
});

test("words no longer true are taken back, said or not, and never another message", async () => {
	elements.gridAnnouncer = { textContent: "" };
	announce("3 suggestions");
	cancelAnnouncement("3 suggestions");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "", "never said");
	announce("3 suggestions");
	announce("Now at B3");
	cancelAnnouncement("3 suggestions");
	await later();
	assert.equal(elements.gridAnnouncer.textContent, "Now at B3");
});
