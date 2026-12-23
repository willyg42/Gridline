import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ printBlockedReason }, { elements }] = await loadBrowserModules(["./print.js", "./elements.js"]);

const page = ({ modal = false, active = null } = {}) => ({ querySelector: (selector) => (selector === "dialog:modal" && modal ? {} : null), activeElement: active });
const field = (tagName, { inGrid = false, editable = false } = {}) => ({ tagName, isContentEditable: editable, closest: (selector) => (selector === "#gridWrap" && inGrid ? {} : null) });

test("Ctrl+P opens Print unless another dialog is open or a cell is being typed into", () => {
	assert.equal(printBlockedReason(page()), "");
	assert.equal(printBlockedReason(page({ modal: true })), "dialog", "not over the command palette or another dialog");
	assert.equal(printBlockedReason(page({ active: field("INPUT", { inGrid: true }) })), "editing", "not while a cell's edit is not yet in the grid");
	assert.equal(printBlockedReason(page({ active: elements.formula })), "", "the formula bar only counts while typing in it");
	assert.equal(printBlockedReason(page({ active: field("DIV", { inGrid: true }) })), "", "a selected cell is not an edit");
	assert.equal(printBlockedReason(page({ active: field("INPUT") })), "", "the search box and other fields outside the grid do not stop printing");
	assert.equal(printBlockedReason(page({ active: field("DIV", { inGrid: true, editable: true }) })), "editing");
});
