import test from "node:test";
import assert from "node:assert/strict";
import { LightCell, lightly, newElement } from "./light-cell.js";

test("a light cell keeps what the page reads from a drawn one", () => {
	const cell = new LightCell("td");
	cell.className = "pivot-value";
	cell.classList.add("negative", "pivot-value");
	cell.classList.toggle("pivot-partial", true);
	cell.classList.remove("negative");
	assert.equal(cell.className, "pivot-value pivot-partial");
	assert.equal(cell.classList.contains("partial"), false, "whole class names only");
	cell.textContent = "$12.00";
	assert.equal(cell.textContent, "$12.00");
	cell.dataset.value = "12";
	assert.equal(cell.dataset.value, "12");
	assert.equal(cell.getAttribute("aria-label"), null);
	cell.setAttribute("aria-label", "West");
	assert.equal(cell.getAttribute("aria-label"), "West");
	cell.style.paddingLeft = "18px";
	cell.addEventListener("click", () => assert.fail("nothing is listened to"));
});

test("what is inside a light cell is found by its tag or class and read as its text", () => {
	const cell = new LightCell("td"), content = new LightCell("div"), button = new LightCell("button"), text = new LightCell("span");
	button.textContent = "▼";
	text.className = "pivot-label-text";
	text.textContent = "West";
	content.append(button, text);
	cell.append(content);
	assert.equal(cell.textContent, "▼West");
	assert.equal(cell.querySelector("button"), button);
	assert.equal(cell.querySelector(".pivot-label-text"), text);
	assert.equal(cell.querySelector(".missing"), null);
	cell.textContent = "—";
	assert.equal(cell.children.length, 0);
	assert.equal(cell.textContent, "—");
});

test("cells are light only while lightly runs, even when it fails", (t) => {
	const before = globalThis.document;
	t.after(() => { globalThis.document = before; });
	globalThis.document = { createElement: (tag) => ({ drawn: tag }) };
	assert.ok(lightly(() => newElement("td")) instanceof LightCell);
	assert.throws(() => lightly(() => { throw new Error("no"); }), /no/);
	assert.deepEqual(newElement("td"), { drawn: "td" });
});
