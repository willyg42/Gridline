import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, find] = await loadBrowserModules(["./state.js", "./elements.js", "./find-bar.js"]);

const field = (value = "") => ({ value, hidden: true, disabled: false, textContent: "", classList: { toggle() {} }, focus() {}, select() {} });

function setUp(query) {
	fakeActions({ globalRowNumber: (row) => row + 1, renderFormattingToolbar: () => {} });
	state.page = {
		columns: [{ key: "name" }, { key: "city" }],
		rows: [{ name: "Ann", city: "Oslo" }, { name: "Bo", city: "Ann Arbor" }, { name: "Cy", city: "Rome" }],
	};
	state.values = {};
	state.formulas = {};
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	Object.assign(elements, { findBar: field(), findInput: field(query), findStatus: field(), findPrevious: field(), findNext: field(), grid: { focus() {} },
		body: { querySelector: () => null, querySelectorAll: () => [] }, head: { querySelector: () => null, querySelectorAll: () => [] },
		reference: field(), formula: field(), selectionSummary: field() });
}

test("the bar needs loaded rows, then opens and reports the matches", () => {
	state.page = null;
	elements.findBar = field();
	assert.equal(find.showFindBar(), false);
	setUp("ann");
	assert.equal(find.showFindBar(), true);
	assert.equal(elements.findBar.hidden, false);
	assert.equal(elements.findStatus.textContent, "1 of 2");
});

test("next moves the selection to the following match and wraps", () => {
	setUp("ann");
	find.stepFind(1, true);
	assert.deepEqual([state.selection.focusRow, state.selection.focusColumn], [0, 0]);
	find.stepFind(1);
	assert.deepEqual([state.selection.focusRow, state.selection.focusColumn], [1, 1]);
	assert.equal(elements.findStatus.textContent, "2 of 2");
	find.stepFind(1);
	assert.deepEqual([state.selection.focusRow, state.selection.focusColumn], [0, 0]);
});

test("no match says so and disables the arrows", () => {
	setUp("zzz");
	find.stepFind(1, true);
	assert.equal(elements.findStatus.textContent, "No matches in the loaded rows");
	assert.equal(elements.findNext.disabled, true);
});
