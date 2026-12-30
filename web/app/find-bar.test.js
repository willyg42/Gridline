import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state, querySessionClient }, { elements }, find] = await loadBrowserModules(["./state.js", "./elements.js", "./find-bar.js"]);

const field = (value = "") => ({ value, hidden: true, disabled: false, textContent: "", classList: { toggle() {} }, focus() {}, select() {} });

function setUp(query) {
	fakeActions({ globalRowNumber: (row) => row + 1, renderFormattingToolbar: () => {} });
	state.page = {
		columns: [{ key: "name" }, { key: "city" }],
		rows: [{ name: "Ann", city: "Oslo" }, { name: "Bo", city: "Ann Arbor" }, { name: "Cy", city: "Rome" }],
	};
	state.values = {};
	state.formulas = {};
	// Only these rows are loaded, with nothing beyond them.
	state.pageSegments = [{ pageIndex: 1, page: { nextCursor: "" } }];
	state.pageRowNumbers = [1, 2, 3];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	Object.assign(elements, { findWhole: field(), findBar: field(), findInput: field(query), findStatus: field(), findPrevious: field(), findNext: field(), grid: { focus() {} },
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

const settle = () => new Promise((resolve) => setImmediate(resolve));

function withMoreRows(query) {
	setUp(query);
	state.pageSegments = [{ pageIndex: 1, page: { nextCursor: "c2" } }];
	state.pageRowNumbers = [1, 2, 3];
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 };
}

test("past the last loaded match, Enter asks Snowflake, starts again from the top once, then says there are none", async () => {
	withMoreRows("ann");
	const asked = [];
	querySessionClient.findNext = async (query, find) => { asked.push(find); return { found: false, exact: true, row: find.row, rows: 900 }; };
	find.stepFind(1);
	assert.equal(elements.findStatus.textContent, "Searching the whole table in Snowflake…");
	await settle(); await settle();
	assert.deepEqual(asked, [
		{ text: "ann", columns: ["name", "city"], row: 3, direction: "down" },
		{ text: "ann", columns: ["name", "city"], row: 0, direction: "down" },
	]);
	assert.equal(elements.findStatus.textContent, "No matches in the whole table");
});

test("on a table that goes on, the count says which rows it is of and the whole table is one click", async () => {
	withMoreRows("ann");
	find.stepFind(1, true);
	assert.equal(elements.findStatus.textContent, "2 of 2 in rows 1–3");
	assert.equal(elements.findWhole.hidden, false);
	const asked = [];
	querySessionClient.findNext = async (query, find) => { asked.push(find.row); return { found: false, exact: false, row: 100003, rows: 900 }; };
	find.searchBeyond();
	await settle();
	assert.deepEqual(asked, [3]);
	setUp("ann");
	find.stepFind(1, true);
	assert.equal(elements.findWhole.hidden, true, "nothing beyond to search");
});

test("a search that stops at its limit says so, and Enter goes on from there", async () => {
	withMoreRows("zzz");
	const asked = [];
	querySessionClient.findNext = async (query, find) => { asked.push(find.row); return { found: false, exact: false, row: find.row + 100000, rows: 5000000 }; };
	find.stepFind(1);
	await settle();
	assert.equal(elements.findStatus.textContent, "No match in the next 100,000 rows. Enter keeps looking");
	find.stepFind(1);
	await settle();
	assert.deepEqual(asked, [3, 100003]);
});

test("a view that cannot be searched beyond the loaded rows wraps within them", async () => {
	withMoreRows("ann");
	querySessionClient.findNext = async () => null;
	find.stepFind(1);
	await settle();
	assert.deepEqual([state.selection.focusRow, state.selection.focusColumn], [0, 0]);
	assert.equal(elements.findStatus.textContent, "1 of 2 in rows 1–3");
});
