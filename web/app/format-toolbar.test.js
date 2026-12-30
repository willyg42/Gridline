import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, toolbar] = await loadBrowserModules(["./state.js", "./elements.js", "./format-toolbar.js"]);
const sep = "\u001f";
const key = (id, column) => `${id}${sep}${column}`;

function setUp(selection = { anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 0 }) {
	const calls = fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({}), renderFormattingToolbar: () => {} });
	state.availableColumns = [];
	state.calculatedColumns = [];
	state.pivotResult = null;
	state.page = {
		columns: [{ key: "net", label: "Net", type: "number" }, { key: "pct", label: "Pct", type: "percent" }, { key: "cur", label: "Cur", type: "currency" }],
		rows: [{ net: 1, pct: 0.5, cur: 3 }, { net: 2, pct: 0.25, cur: 4 }, { net: 3, pct: 0.1, cur: 5 }],
		rowIds: ["a", "b", "c"],
	};
	state.pageRowNumbers = [101, 102, 103];
	state.selection = { mode: "cells", ...selection };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.editUndo = [];
	state.editRedo = [];
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	toasts.length = 0;
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); } };
	elements.numberFormat = { value: "", disabled: false };
	elements.decreaseDecimals = { disabled: false };
	elements.increaseDecimals = { disabled: false };
	elements.clearFormatting = { disabled: false };
	elements.formattingStatus = { textContent: "" };
	elements.alignmentButtons = ["left", "center", "default"].map((alignment) => {
		const item = { dataset: { alignment }, disabled: false, on: null, classList: { toggle(name, on) { item.on = on; }, remove() { item.on = false; } } };
		return item;
	});
	return calls;
}

const named = (calls, name) => calls.filter((call) => call[0] === name);
const toasts = [];

test("with no formatting the toolbar says source defaults and enables its controls", () => {
	setUp();
	elements.numberFormat.disabled = true;
	toolbar.renderFormattingToolbar();
	assert.equal(elements.formattingStatus.textContent, "Source defaults");
	assert.equal(elements.numberFormat.value, "automatic");
	assert.equal(elements.numberFormat.disabled, false);
	assert.equal(elements.clearFormatting.disabled, false);
	assert.equal(elements.alignmentButtons.every((button) => button.disabled === false), true);
	assert.deepEqual(elements.alignmentButtons.map((button) => button.on), [false, false, true], "the default alignment button is the active one");
});

test("a shared format is described and shown on the controls", () => {
	setUp();
	state.formats[key("a", "net")] = { numberFormat: "currency", decimals: 2, alignment: "left" };
	state.formats[key("b", "net")] = { numberFormat: "currency", decimals: 2, alignment: "left" };
	toolbar.renderFormattingToolbar();
	assert.equal(elements.formattingStatus.textContent, "Currency · 2 decimals · left aligned");
	assert.equal(elements.numberFormat.value, "currency");
	assert.deepEqual(elements.alignmentButtons.map((button) => button.on), [true, false, false]);
	assert.deepEqual(elements.alignmentButtons.map((button) => button.ariaPressed), ["true", "false", undefined], "assistive tools hear which alignment is on; the reset button has no pressed state");
});

test("a single decimal is not pluralised and automatic is spelled out", () => {
	setUp();
	state.formats[key("a", "net")] = { decimals: 1 };
	state.formats[key("b", "net")] = { decimals: 1 };
	toolbar.renderFormattingToolbar();
	assert.equal(elements.formattingStatus.textContent, "Automatic · 1 decimal");
});

test("different formats in the range read as mixed", () => {
	setUp();
	state.formats[key("a", "net")] = { numberFormat: "currency" };
	state.formats[key("b", "net")] = { numberFormat: "percent" };
	toolbar.renderFormattingToolbar();
	assert.equal(elements.formattingStatus.textContent, "Mixed formatting");
	assert.equal(elements.numberFormat.value, "mixed");
});

test("the same format with different decimals reads as mixed", () => {
	setUp();
	state.formats[key("a", "net")] = { numberFormat: "currency", decimals: 1 };
	state.formats[key("b", "net")] = { numberFormat: "currency", decimals: 2 };
	toolbar.renderFormattingToolbar();
	assert.equal(elements.formattingStatus.textContent, "Mixed formatting");
});

test("a formatted cell next to an unformatted one is mixed too", () => {
	setUp();
	state.formats[key("a", "net")] = { numberFormat: "currency" };
	toolbar.renderFormattingToolbar();
	assert.equal(elements.formattingStatus.textContent, "Mixed formatting");
});

test("a range over 10,000 cells turns the controls off", () => {
	setUp();
	toolbar.renderFormattingToolbar({ startRow: 0, endRow: 99, startColumn: 0, endColumn: 100 });
	assert.equal(elements.formattingStatus.textContent, "Selection exceeds the 10,000-cell format limit");
	assert.equal(elements.numberFormat.value, "mixed");
	assert.equal(elements.numberFormat.disabled, true);
	assert.equal(elements.clearFormatting.disabled, true);
	assert.equal(elements.decreaseDecimals.disabled, true);
	assert.equal(elements.increaseDecimals.disabled, true);
	assert.equal(elements.alignmentButtons.every((button) => button.disabled && button.on === false), true);
});

test("applying a format changes every selected cell, saves, redraws and says how many", () => {
	const calls = setUp();
	assert.equal(toolbar.applySelectionFormat({ numberFormat: "currency" }), true);
	for (const id of ["a", "b"]) assert.equal(state.formats[key(id, "net")].numberFormat, "currency");
	assert.equal(key("c", "net") in state.formats, false);
	assert.equal(state.editUndo.length, 1);
	assert.equal(state.editUndo[0].label, "Format range");
	assert.equal(state.editUndo[0].domain, "format");
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
	assert.deepEqual(toasts, ["2 cells formatted"]);
});

test("a format is merged into what the cell already has", () => {
	setUp();
	state.formats[key("a", "net")] = { alignment: "left" };
	toolbar.applySelectionFormat({ decimals: 3 }, "Increase decimals");
	assert.deepEqual({ ...state.formats[key("a", "net")] }, { alignment: "left", decimals: 3 });
	assert.equal(state.editUndo[0].label, "Increase decimals");
});

test("applying a format that is already there changes nothing", () => {
	const calls = setUp();
	for (const id of ["a", "b"]) state.formats[key(id, "net")] = { alignment: "left" };
	assert.equal(toolbar.applySelectionFormat({ alignment: "left" }), false);
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.deepEqual(toasts, ["Formatting is already applied"]);
});

test("formatting is refused in pivot views and with no rows", () => {
	const calls = setUp();
	state.pivotResult = {};
	assert.equal(toolbar.applySelectionFormat({ alignment: "left" }), false);
	state.pivotResult = null;
	state.formats[key("a", "net")] = { alignment: "left" };
	state.pivotResult = {};
	toolbar.clearSelectionFormatting();
	assert.deepEqual({ ...state.formats[key("a", "net")] }, { alignment: "left" }, "pivot views are left alone");
	state.pivotResult = null;
	state.page.rows = [];
	assert.equal(toolbar.applySelectionFormat({ alignment: "left" }), false);
	toolbar.clearSelectionFormatting();
	assert.deepEqual({ ...state.formats[key("a", "net")] }, { alignment: "left" }, "an empty page is left alone");
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
});

test("a range over 10,000 cells is not formatted or cleared", () => {
	const calls = setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 99, focusColumn: 100 });
	state.page.columns = Array.from({ length: 101 }, (_, index) => ({ key: `c${index}`, label: `C${index}`, type: "text" }));
	state.page.rows = Array.from({ length: 100 }, () => ({}));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	assert.equal(toolbar.applySelectionFormat({ alignment: "left" }), false);
	state.formats[key("r0", "c0")] = { alignment: "left" };
	toolbar.clearSelectionFormatting();
	assert.deepEqual({ ...state.formats[key("r0", "c0")] }, { alignment: "left" }, "clearing a huge range leaves formats alone");
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.deepEqual(toasts, ["Formatting is limited to 10,000 cells at a time", "Formatting is limited to 10,000 cells at a time"]);
});

test("clearing formatting removes it from the range and can be undone", () => {
	const calls = setUp();
	for (const id of ["a", "b", "c"]) state.formats[key(id, "net")] = { numberFormat: "percent" };
	toolbar.clearSelectionFormatting();
	assert.equal(key("a", "net") in state.formats, false);
	assert.equal(key("b", "net") in state.formats, false);
	assert.equal(key("c", "net") in state.formats, true, "cells outside the range keep their format");
	assert.equal(state.editUndo[0].label, "Clear formatting");
	assert.equal(state.editUndo[0].domain, "format");
	assert.deepEqual({ ...state.editUndo[0].changes.find((change) => change.key === key("a", "net")).previous }, { numberFormat: "percent" });
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
	assert.deepEqual(toasts, ["2 cells restored to source defaults"]);
});

test("clearing a range that has no formatting changes nothing", () => {
	const calls = setUp();
	toolbar.clearSelectionFormatting();
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.deepEqual(toasts, ["The selection already uses source defaults"]);
});

test("decimals start from the column type and move one step at a time", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	toolbar.adjustSelectionDecimals(1);
	assert.equal(state.formats[key("a", "net")].decimals, 1, "a plain number starts at 0");
	setUp({ anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 });
	toolbar.adjustSelectionDecimals(1);
	assert.equal(state.formats[key("a", "cur")].decimals, 3, "currency starts at 2");
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	toolbar.adjustSelectionDecimals(-1);
	assert.equal(state.formats[key("a", "pct")].decimals, 0, "percent starts at 1");
	assert.equal(state.editUndo[0].label, "Decrease decimals");
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	toolbar.adjustSelectionDecimals(1);
	assert.equal(state.formats[key("a", "pct")].decimals, 2);
	assert.equal(state.editUndo[0].label, "Increase decimals");
});

test("decimals never go below 0 or above 15, and follow an explicit format", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	state.formats[key("a", "net")] = { decimals: 15 };
	toolbar.adjustSelectionDecimals(1);
	assert.equal(state.formats[key("a", "net")].decimals, 15);
	state.formats[key("a", "net")] = { decimals: 0 };
	toolbar.adjustSelectionDecimals(-1);
	assert.equal(state.formats[key("a", "net")].decimals, 0);
	state.formats[key("a", "net")] = { numberFormat: "currency" };
	toolbar.adjustSelectionDecimals(1);
	assert.equal(state.formats[key("a", "net")].decimals, 3, "an explicit currency format counts as currency");
});

test("a whole column's format covers every row, loaded or not, and undoes in one step", async () => {
	const { formatForCell, columnFormatKey } = await import("./cell-values.js");
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 0 });
	state.selection.mode = "columns";
	state.formats[key("a", "net")] = { alignment: "left" };
	assert.equal(toolbar.applySelectionFormat({ numberFormat: "custom", code: '#,##0_);(#,##0);"–"_)' }, "Accounting format"), true);
	assert.deepEqual(state.formats[columnFormatKey("net")], { numberFormat: "custom", code: '#,##0_);(#,##0);"–"_)' });
	assert.equal(key("b", "net") in state.formats, false, "cells without formats of their own take the column's");
	assert.deepEqual(state.formats[key("a", "net")], { numberFormat: "custom", code: '#,##0_);(#,##0);"–"_)', alignment: "left" }, "a cell's own format takes the column's change too");
	assert.equal(formatForCell(1, 0).numberFormat, "custom");
	assert.deepEqual(toasts, ["Column formatted"]);
	assert.equal(state.editUndo.length, 1);
	// One cell's alignment records only its own format; the column's number format still shows.
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	assert.equal(toolbar.applySelectionFormat({ alignment: "center" }), true);
	assert.deepEqual(state.formats[key("b", "net")], { alignment: "center" });
	assert.deepEqual(formatForCell(1, 0), { numberFormat: "custom", code: '#,##0_);(#,##0);"–"_)', alignment: "center" });
	// Clearing the whole column takes the column's format and its cells' away.
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 0 };
	toolbar.clearSelectionFormatting();
	assert.deepEqual(Object.keys(state.formats), []);
	assert.equal(toasts.at(-1), "Column restored to source defaults");
});

test("the toolbar describes a whole column by the column's format", async () => {
	const { columnFormatKey } = await import("./cell-values.js");
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 2, focusColumn: 1 });
	state.selection.mode = "columns";
	state.formats[columnFormatKey("pct")] = { numberFormat: "percent", decimals: 2 };
	toolbar.renderFormattingToolbar();
	assert.equal(elements.numberFormat.value, "percent");
	assert.equal(elements.formattingStatus.textContent, "Percent · 2 decimals");
});

test("on Automatic each step adds or takes one place from what the cell shows", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	state.page.columns[0].calculated = true;
	state.page.rows[0].net = 0.62706551;
	toolbar.adjustSelectionDecimals(-1);
	assert.equal(state.formats[key("a", "net")].decimals, 1, "0.63 becomes 0.6");
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	state.page.columns[0].calculated = true;
	state.page.rows[0].net = 0.62706551;
	toolbar.adjustSelectionDecimals(1);
	assert.equal(state.formats[key("a", "net")].decimals, 3, "0.63 becomes 0.627");
});

test("digits cut off by a narrow column do not count as shown", (t) => {
	const before = globalThis.getComputedStyle;
	const { createRange } = document;
	t.after(() => {
		globalThis.getComputedStyle = before;
		document.createRange = createRange;
	});
	globalThis.getComputedStyle = () => ({ paddingLeft: "8px", paddingRight: "8px" });
	let measured = null;
	document.createRange = () => ({ selectNodeContents: (cell) => { measured = cell; }, getBoundingClientRect: () => ({ width: measured.textWidth }) });
	const cell = (clientWidth, textWidth) => ({ clientWidth, textWidth, scrollWidth: Math.max(clientWidth, textWidth + 8) });
	assert.equal(toolbar.textInView("$0.63", { ...cell(156, 40), scrollWidth: 157 }), "$0.63", "the fill handle past the edge cuts nothing");
	assert.equal(toolbar.textInView("0.73730407523511", cell(200, 128)), "0.73730407523511", "it fits");
	assert.equal(toolbar.textInView("0.73730407523511", cell(116, 128)), "0.737304075", "less what is past the edge and the dots");
	assert.equal(toolbar.textInView("123456789.25", cell(40, 102)), "123456789.25", "the point itself is out of sight");
	assert.equal(toolbar.textInView("0.5", null), "0.5");
});
