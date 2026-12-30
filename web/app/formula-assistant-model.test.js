import test from "node:test";
import assert from "node:assert/strict";
import {
	activeFunctionName, calculatedFormulaHint, movedSuggestionIndex, selectedSuggestionIndex, shouldShowAssistant,
	suggestionsAnnouncement, wholeTableNote } from "./formula-assistant-model.js";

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

// marketing (round 24): the line said "Valid" for TEXT(…, "dd") and Save then refused it.
test("a TEXT format typed in a formula is checked as Save checks it", async () => {
	const { textFormatProblem } = await import("./formula-assistant-model.js");
	const supported = (format) => ["dd", "mmm yyyy", "00"].includes(format.toLowerCase());
	assert.equal(textFormatProblem('=TEXT(EOMONTH([Business date], 0), "dd")', supported), "");
	assert.match(textFormatProblem('=TEXT(EOMONTH([Business date], 0), "q")', supported), /^TEXT does not support the format "q"/);
	assert.match(textFormatProblem('="W" & TEXT(ISOWEEKNUM([Date]), "00") & TEXT([Date], "q")', supported), /"q"/, "each TEXT in the formula");
	assert.equal(textFormatProblem('=TEXT([Date], [Format column])', supported), "", "a format from other values waits for Save");
	assert.equal(textFormatProblem('=TEXT([Name], "a, b") & ")"', supported) !== "", true, "a comma inside the format is part of it");
	assert.equal(textFormatProblem('=CONCAT("TEXT(", [Name])', supported), "", "TEXT( inside a string is not a call");
});

test("a whole-column formula on a filtered sheet says it covers the whole table", () => {
	const filters = [{ column: "region", operator: "equals", value: "West" }];
	assert.equal(wholeTableNote("=[Pay] / WITHIN(SUM([Pay]), [Department])", { filters }), "WITHIN covers every row of each group in the whole table, not only the rows this sheet's filters keep.");
	assert.equal(wholeTableNote("=RANK([Pay WITHIN (x)])", { filters, search: "a" }), "This covers every row of the table, not only the rows this sheet's search and filters keep.");
	assert.equal(wholeTableNote("=WITHIN(SUM([Pay]), [Department])", { filters: [], search: "" }), "", "nothing is left out");
});

test("on another worksheet the list stays off the cells until a name is typed", async () => {
	const { coversPointing } = await import("./formula-assistant-model.js");
	const held = { sheetId: "a" };
	assert.equal(coversPointing("=", held, "b"), true);
	assert.equal(coversPointing("='Worksheet 1'!C14", held, "b"), true);
	assert.equal(coversPointing("=SU", held, "b"), false);
	assert.equal(coversPointing("=", held, "a"), false);
	assert.equal(coversPointing("=", null, "b"), false);
});
