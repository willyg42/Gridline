import test from "node:test";
import assert from "node:assert/strict";
import { firstBadNumber, numberBoxProblem, registerNumberBoxes } from "./number-boxes.js";

const box = (validity = {}, rest = {}) => ({
	tagName: "INPUT", type: "number", min: "", max: "", validity, selected: 0, attributes: {}, nextElementSibling: null,
	select() { this.selected++; }, getClientRects: () => [1],
	setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
	after(note) { this.nextElementSibling = note; note.remove = () => { this.nextElementSibling = null; }; },
	...rest,
});

test("a box says what is wrong with what it holds", () => {
	assert.equal(numberBoxProblem(box()), "");
	assert.equal(numberBoxProblem(box({ badInput: true })), "Not a number. Type one such as -2 or 25.");
	assert.equal(numberBoxProblem(box({ badInput: true }, { min: "0" })), "Not a number. Type one such as 25.");
	assert.equal(numberBoxProblem(box({ rangeOverflow: true }, { min: "1", max: "1000" })), "Type a number from 1 to 1,000.");
	assert.equal(numberBoxProblem(box({ rangeUnderflow: true }, { min: "1" })), "Type 1 or more.");
	assert.equal(numberBoxProblem(box({ stepMismatch: true })), "Type a whole number.");
});

test("a button stops at the first shown box holding something else", () => {
	const bad = box({ badInput: true });
	const root = { querySelectorAll: () => [box(), box({ badInput: true }, { getClientRects: () => [] }), box({ badInput: true }, { disabled: true }), bad] };
	assert.equal(firstBadNumber(root), bad);
	assert.equal(firstBadNumber(null), null);
});

test("going into a box selects it, and leaving it wrong says so and keeps its handler out", (t) => {
	const listeners = {};
	const before = globalThis.document;
	t.after(() => { globalThis.document = before; });
	globalThis.document = { activeElement: null, createElement: () => ({ classList: { contains: (name) => name === "number-box-error" }, setAttribute() {} }) };
	registerNumberBoxes({ addEventListener: (type, handler) => { listeners[type] = handler; } });
	const input = box();
	listeners.pointerdown({ target: input });
	listeners.focusin({ target: input });
	listeners.click({ target: input });
	assert.equal(input.selected, 2, "on focus, and again after the click has put the caret");
	globalThis.document.activeElement = input;
	listeners.pointerdown({ target: input });
	listeners.click({ target: input });
	assert.equal(input.selected, 2, "a second click places the caret");

	let stopped = 0;
	const change = () => listeners.change({ target: input, stopImmediatePropagation: () => { stopped++; } });
	input.validity = { badInput: true };
	change();
	assert.equal(stopped, 1);
	assert.match(input.nextElementSibling.textContent, /Not a number/);
	assert.equal(input.attributes["aria-invalid"], "true");
	input.validity = {};
	change();
	assert.equal(stopped, 1);
	assert.equal(input.nextElementSibling, null);
});
