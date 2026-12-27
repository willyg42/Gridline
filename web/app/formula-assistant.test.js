import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ handleFormulaAssistantKey, overrideDiagnostic, renderFormulaAssistant }] = await loadBrowserModules(["./formula-assistant.js"]);

// marketing (round 26): the panel said "Ready to validate" in green while the
// line under it said the TEXT format was refused.
test("a problem found after the typing check replaces the panel's ready line", () => {
	const line = { className: "formula-diagnostic ready", textContent: "Ready to validate in Snowflake across the full dataset." };
	const panel = { querySelector: (selector) => (selector === ".formula-diagnostic" ? line : null) };
	overrideDiagnostic(panel, { state: "error", message: 'TEXT does not support the format "q"' });
	assert.deepEqual(line, { className: "formula-diagnostic error", textContent: 'TEXT does not support the format "q"' });
	assert.doesNotThrow(() => overrideDiagnostic({ querySelector: () => null }, { state: "error", message: "x" }), "a closed panel has no line");
});

// a11y (round 29): Enter took the first suggestion though the hint said only Tab does.
test("Tab takes the suggestion shown; Enter takes one picked with the arrows and otherwise commits", (t) => {
	const kept = globalThis.document;
	const node = () => ({ style: {}, append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {}, querySelector: () => node() });
	const input = { id: "f", value: "", selectionStart: 0, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name] ?? null; }, removeAttribute(name) { delete this.attributes[name]; }, setSelectionRange(start) { this.selectionStart = start; }, focus() {} };
	t.after(() => { globalThis.document = kept; });
	globalThis.document = { activeElement: input, createElement: node, querySelector: () => null };
	const panel = { hidden: true, replaceChildren() {}, append() {} };
	const type = (text) => {
		input.value = text;
		input.selectionStart = text.length;
		renderFormulaAssistant(input, panel, "cell");
	};
	const press = (key) => handleFormulaAssistantKey({ key, preventDefault() {} }, input);
	type("=1/FL");
	assert.equal(press("Enter"), false, "Enter is left to commit what was typed");
	assert.equal(input.value, "=1/FL");
	assert.equal(press("Tab"), true);
	assert.match(input.value, /^=1\/FLOOR/);
	type("=SU");
	press("ArrowDown");
	press("ArrowUp");
	assert.equal(press("Enter"), true, "picked with the arrows");
	assert.match(input.value, /^=SUM\w*\(/);
	type("=SU");
	press("ArrowDown");
	type("=SUM");
	assert.equal(press("Enter"), false, "typing on makes the list an offer again");
});
