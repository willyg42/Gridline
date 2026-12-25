import test from "node:test";
import assert from "node:assert/strict";
import {
	activeFunctionName, calculatedFormulaHint, movedSuggestionIndex, selectedSuggestionIndex, shouldShowAssistant,
	suggestionsAnnouncement,
} from "./formula-assistant-model.js";

test("the active function is the last one opened before the caret, in upper case", () => {
	assert.equal(activeFunctionName("=sum("), "SUM");
	assert.equal(activeFunctionName("=IF(A1>1, round("), "ROUND");
	assert.equal(activeFunctionName("=SUM (A1"), "SUM", "a space before the bracket is allowed");
});

test("there is no active function without an opening bracket", () => {
	assert.equal(activeFunctionName("=A1+B1"), undefined);
	assert.equal(activeFunctionName("=IF(LOOKUP([Region], \"T\", \"K\", \"R\") > 1, "), "IF", "a closed call is not the one being written");
	assert.equal(activeFunctionName('=LOOKUP([Region], "DB.S.T(1)", '), "LOOKUP", "brackets inside quotes are text");
	assert.equal(activeFunctionName(""), undefined);
	assert.equal(activeFunctionName(undefined), undefined);
});

test("the highlighted suggestion stays within the list", () => {
	assert.equal(selectedSuggestionIndex(0, 3), 0);
	assert.equal(selectedSuggestionIndex(5, 3), 2);
	assert.equal(selectedSuggestionIndex(1, 3), 1);
});

test("with no suggestions nothing is highlighted", () => {
	assert.equal(selectedSuggestionIndex(2, 0), -1);
	assert.equal(selectedSuggestionIndex(-1, 0), -1);
});

test("suggestions reappearing after an empty render highlight the first one", () => {
	assert.equal(selectedSuggestionIndex(-1, 3), 0);
});

test("arrow keys move the highlight and wrap around", () => {
	assert.equal(movedSuggestionIndex(0, "ArrowDown", 3), 1);
	assert.equal(movedSuggestionIndex(2, "ArrowDown", 3), 0);
	assert.equal(movedSuggestionIndex(0, "ArrowUp", 3), 2);
	assert.equal(movedSuggestionIndex(2, "ArrowUp", 3), 1);
});

test("an arrow key restores the highlight from -1", () => {
	assert.equal(movedSuggestionIndex(-1, "ArrowDown", 1), 0);
	assert.equal(movedSuggestionIndex(-1, "ArrowDown", 3), 0);
});

test("only a focused formula shows the assistant", () => {
	assert.equal(shouldShowAssistant("=SUM(", true), true);
	assert.equal(shouldShowAssistant("=SUM(", false), false);
	assert.equal(shouldShowAssistant("5 + 5", true), false);
	assert.equal(shouldShowAssistant("", true), false);
});

test("a formula that is not ready shows the diagnostic, and only an error is styled as one", () => {
	assert.deepEqual(calculatedFormulaHint({ state: "incomplete", message: "Complete the column reference." }, () => assert.fail("not compiled")), { valid: false, error: false, message: "Complete the column reference." });
	assert.deepEqual(calculatedFormulaHint({ state: "error", message: "Unknown column [x]" }, () => assert.fail("not compiled")), { valid: false, error: true, message: "Unknown column [x]" });
	assert.equal(calculatedFormulaHint({ state: "idle", message: "Enter =" }, () => {}).valid, false);
});

test("a ready formula is valid when it compiles", () => {
	const hint = calculatedFormulaHint({ state: "ready", message: "Ready" }, () => {});
	assert.equal(hint.valid, true);
	assert.equal(hint.error, false);
	assert.match(hint.message, /^Valid full-dataset formula/);
});

test("a ready formula that fails to compile reports the compiler's message as an error", () => {
	const hint = calculatedFormulaHint({ state: "ready", message: "Ready" }, () => { throw new Error("Division by a column is not supported"); });
	assert.deepEqual(hint, { valid: false, error: true, message: "Division by a column is not supported" });
});

test("the suggestion list is announced when it opens or changes, not on every key", () => {
	assert.equal(suggestionsAnnouncement(0, 3), "3 suggestions: Up and Down choose, Tab inserts, Escape closes");
	assert.equal(suggestionsAnnouncement(3, 1), "1 suggestion: Up and Down choose, Tab inserts, Escape closes");
	assert.equal(suggestionsAnnouncement(3, 3), "", "the same list again says nothing");
	assert.equal(suggestionsAnnouncement(3, 0), "", "a closed list says nothing");
});
