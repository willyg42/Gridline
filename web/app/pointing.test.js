import assert from "node:assert/strict";
import test from "node:test";
import { registerActions } from "./actions.js";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [pointing, { elements }, { state }] = await loadBrowserModules(["./pointing.js", "./elements.js", "./state.js"]);

const toasts = [];
let handlers;

// listener records a control's handlers by type; `on` runs them.
const listener = (name) => ({ addEventListener: (type, handler) => { ((handlers[name] ||= {})[type] ||= []).push(handler); } });
const on = (name, type, event) => { for (const handler of handlers[name][type]) handler(event); return event; };

function setUp(t, text) {
	handlers = {};
	toasts.length = 0;
	const before = { ...elements };
	const saved = Object.fromEntries(["page", "pageRowNumbers", "selection", "formulaEditing", "heldFormula", "worksheets", "activeWorksheetId", "formulas", "values", "pivotResult", "source"].map((key) => [key, state[key]]));
	const { activeElement, addEventListener } = globalThis.document;
	t.after(() => {
		Object.assign(elements, before);
		Object.assign(state, saved);
		Object.assign(globalThis.document, { activeElement, addEventListener });
	});
	const sheet = (id, name, source) => ({ id, name, objects: [{ type: "connectedTable", id: `t-${id}`, name, source }], activeObjectId: `t-${id}` });
	fakeActions({ globalRowNumber: (row) => row + 501, showToast: (message) => toasts.push(message) });
	registerActions({ switchWorksheet: (id) => { state.activeWorksheetId = id; } });
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(message) { toasts.push(message); } };
	elements.grid = { ...listener("grid"), focused: 0, clientWidth: 500, clientHeight: 500, getBoundingClientRect: () => ({ left: 0, top: 0 }), focus() { this.focused += 1; }, setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} } };
	elements.sheetTabs = listener("tabs");
	elements.cellFormulaAssistant = { ...listener("help"), hidden: false, replaceChildren() {}, append() {} };
	elements.calculatedColumnFormula = listener("calculated");
	elements.formula = {
		...listener("formula"), value: text, readOnly: false, selectionStart: text.length, selectionEnd: text.length, classList: { add() {}, remove() {}, toggle() {} },
		focus() {}, setAttribute() {}, removeAttribute() {}, setSelectionRange(from, to) { Object.assign(this, { selectionStart: from, selectionEnd: to }); },
	};
	globalThis.document.activeElement = elements.formula;
	globalThis.document.addEventListener = listener("document").addEventListener;
	Object.assign(state, {
		page: { rows: [{ a: 1, b: 2 }, { a: 3, b: 4 }, { a: 5, b: 6 }], columns: [{ key: "a", label: "A", type: "number" }, { key: "b", label: "B", type: "number" }] },
		pageRowNumbers: [501, 502, 503], selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 },
		formulaEditing: true, heldFormula: null, formulas: {}, values: {}, pivotResult: null, source: "DB.S.T",
		worksheets: [sheet("w1", "Report", "DB.S.T"), sheet("w2", "Q4 plan", "DB.S.U"), sheet("w3", "Empty", "")], activeWorksheetId: "w1",
	});
	pointing.endPointing();
	pointing.registerPointing();
}

// press is an event on a cell, a heading or a tab with this data.
function press(dataset, more = {}) {
	const target = { dataset, isConnected: true, closest: (selector) => (/^td|role="tab"/.test(selector) ? target : null) };
	return { target, button: 0, buttons: 1, clientX: 10, clientY: 10, detail: 1, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopImmediatePropagation() { this.stopped += 1; }, ...more };
}

test("a press writes the cell by its row's number in the whole result, and the grid does not see it", (t) => {
	setUp(t, "=SUM(");
	const pressed = on("grid", "mousedown", press({ row: "1", column: "1" }));
	assert.equal(elements.formula.value, "=SUM(B502");
	assert.deepEqual([pressed.prevented, pressed.stopped], [1, 1], "the bar keeps the keyboard");
	on("grid", "mouseover", press({ row: "2", column: "0" }));
	assert.equal(elements.formula.value, "=SUM(A502:B503", "a drag stretches it");
	on("document", "mouseup", {});
	on("grid", "mouseover", press({ row: "0", column: "0" }));
	assert.equal(elements.formula.value, "=SUM(A502:B503", "let go, the mouse only passes");
	const click = on("grid", "dblclick", press({}));
	assert.equal(click.stopped, 1, "nor does the double-click that follows edit the cell");
	assert.equal(pointing.cycleWithF4(), true);
	assert.equal(elements.formula.value, "=SUM($A$502:$B$503");
});

test("a row's number writes nothing and says why; a button and a scroll bar are left alone", (t) => {
	setUp(t, "=SUM(");
	const row = on("grid", "mousedown", press({ rowHeader: "1" }));
	assert.equal(elements.formula.value, "=SUM(");
	assert.equal(row.prevented, 1);
	assert.match(toasts.at(-1), /can't read a whole row/);
	const button = press({ row: "1", column: "1" });
	button.target.closest = (selector) => (selector.startsWith("button") ? { classList: { contains: () => false } } : null);
	assert.equal(on("grid", "mousedown", button).prevented, 0);
	const bar = press({}, { clientY: 505 });
	bar.target = elements.grid;
	on("grid", "mousedown", bar);
	assert.deepEqual([bar.prevented, bar.stopped, elements.formula.value], [1, 0, "=SUM("], "scrolling keeps the keyboard in the bar");
});

test("a wrong formula stays in the bar when a cell is pressed", (t) => {
	setUp(t, "=A1+B1)");
	const pressed = on("grid", "mousedown", press({ row: "1", column: "1" }));
	assert.equal(pressed.stopped, 1);
	assert.equal(elements.formula.value, "=A1+B1)");
	assert.equal(state.formulaEditing, true);
	assert.match(toasts.at(-1), /Unexpected \)/);
});

test("a formula that is ready is stored before the pressed cell is selected", (t) => {
	setUp(t, "=A1+1");
	const pressed = on("grid", "mousedown", press({ row: "1", column: "1" }));
	assert.equal(pressed.stopped, 0, "the grid then takes the press");
	assert.deepEqual(Object.values(state.formulas).map((formula) => formula.expression), ["=A1+1"]);
});

test("a tab goes to its worksheet with the formula held, and back with it", (t) => {
	setUp(t, "=");
	on("tabs", "mousedown", press({ worksheetId: "w3" }));
	assert.equal(state.activeWorksheetId, "w1", "a worksheet with nothing on it is not gone to");
	assert.match(toasts.at(-1), /still in the formula bar/);
	on("tabs", "mousedown", press({ worksheetId: "w2" }));
	assert.deepEqual([state.activeWorksheetId, state.heldFormula, elements.formula.value], ["w2", { sheetId: "w1" }, "="]);
	on("grid", "mousedown", press({ row: "0", column: "1" }));
	assert.equal(elements.formula.value, "='Q4 plan'!B501");
	assert.equal(pointing.leaveHeldFormula(), true, "the window losing the keyboard");
	assert.equal(state.activeWorksheetId, "w2", "does not end it");
	assert.equal(pointing.returnToFormula(), true);
	assert.deepEqual([state.activeWorksheetId, state.heldFormula, elements.formula.value, state.formulaEditing], ["w1", null, "='Q4 plan'!B501", true]);
	assert.equal(pointing.returnToFormula(), false);
});

test("of two worksheets with one name, only the one a formula reads can be pointed at", (t) => {
	setUp(t, "=");
	state.worksheets[2] = { ...state.worksheets[1], id: "w3" };
	on("tabs", "mousedown", press({ worksheetId: "w3" }));
	assert.equal(state.heldFormula, null);
	assert.match(toasts.at(-1), /Two worksheets are named Q4 plan/);
});
