import test from "node:test";
import assert from "node:assert/strict";
import { registerActions } from "./actions.js";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [outside, { state }, { elements }] = await loadBrowserModules(["./outside-cells.js", "./state.js", "./elements.js"]);

const press = (key, more = {}) => ({ key, code: "", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...more });
const on = (tag, classes = []) => ({
	clientX: 10, clientY: 10,
	target: { closest: (selector) => (selector.split(", ").includes(tag) ? { classList: { contains: (name) => classes.includes(name) } } : null) },
});

function pressOutside(t, source = "DEMO.PUBLIC.SALES") {
	const buttons = [];
	const before = elements.toast;
	t.after(() => { elements.toast = before; });
	elements.toast = { textContent: "", classList: { add() {}, remove() {}, contains: () => true } };
	fakeActions();
	globalThis.document.createElement = () => ({ addEventListener(_, run) { this.click = run; } });
	elements.toast.append = (button) => buttons.push(button);
	Object.assign(state, { source, activeWorksheetId: "w1", selection: { active: { row: 3, column: 3 } } });
	outside.noteOutsidePress();
	return buttons;
}

test("a press beside the last column or below the last row is not on a cell", () => {
	const grid = { getBoundingClientRect: () => ({ left: 0, top: 0 }), clientWidth: 500, clientHeight: 300 };
	assert.equal(outside.landsOutside(on("td"), grid), false);
	assert.equal(outside.landsOutside(on("th"), grid), false);
	assert.equal(outside.landsOutside(on("td", ["calculated-add-cell"]), grid), true, "the ruled area after the last column");
	assert.equal(outside.landsOutside(on("div"), grid), true, "below the last row");
	assert.equal(outside.landsOutside(on("button"), grid), false, "a control answers for itself");
	assert.equal(outside.landsOutside({ ...on("div"), clientX: 505 }, grid), false, "a scroll bar");
});

test("typing after a press outside the cells is refused, to the end of the entry", (t) => {
	// firstrun (round 28): =SUM typed there replaced the restaurant picked before.
	const buttons = pressOutside(t);
	const opened = [];
	registerActions({ addCalculatedColumn: (formula) => opened.push(formula), addBlankSheet() {} });
	for (const key of ["=", "S", "Backspace", "Delete", "Enter", "7", "Tab", "Delete", "F2"]) {
		const event = press(key);
		assert.equal(outside.refuseOutside(event), true, key);
		assert.equal(event.prevented, true, key);
	}
	assert.match(elements.toast.textContent, /^No cells here: this is a table from Snowflake/);
	assert.deepEqual(opened, [], "nothing typed is a whole formula");
	const ran = [];
	registerActions({ addCalculatedColumn: () => ran.push("column"), addBlankSheet: () => ran.push("sheet") });
	assert.deepEqual(buttons.slice(-2).map((button) => button.textContent), ["Add calculated column", "Blank sheet"]);
	buttons.slice(-2).forEach((button) => button.click());
	assert.deepEqual(ran, ["column", "sheet"]);
});

test("the keyboard goes on from the selected cell as before", (t) => {
	pressOutside(t);
	assert.equal(outside.refuseOutside(press("c", { ctrlKey: true })), false, "copying changes nothing");
	assert.equal(outside.outsideCells(), true);
	assert.equal(outside.refuseOutside(press("ArrowDown")), false);
	assert.equal(outside.outsideCells(), false);
	assert.equal(outside.refuseOutside(press("5")), false, "typing is the cell's again");
	pressOutside(t);
	assert.equal(outside.refuseOutside(press("Enter")), false, "Enter with nothing typed moves down as usual");
	pressOutside(t);
	state.selection = { active: { row: 9, column: 1 } };
	assert.equal(outside.refuseOutside(press("5")), false, "a cell picked some other way takes what is typed");
});

test("a blank sheet's end is said without the table's choices", (t) => {
	const buttons = pressOutside(t, "gridline:sheet");
	assert.equal(outside.refuseOutside(press("5")), true);
	assert.equal(elements.toast.textContent, "The sheet's cells end here. Select a cell to type in it.");
	assert.equal(buttons.length, 0);
	outside.leaveOutside();
});

test("the presses that change cells are told from the ones that move or copy", () => {
	const changes = (key, more) => outside.changesCells(press(key, more));
	assert.deepEqual([changes("a"), changes(" "), changes("d", { ctrlKey: true }), changes("Backspace"), changes("€", { ctrlKey: true, altKey: true })], [true, true, true, true, true]);
	assert.deepEqual([changes("ArrowUp"), changes("a", { ctrlKey: true }), changes("z", { ctrlKey: true }), changes(" ", { shiftKey: true }), changes("F2", { shiftKey: true }), changes("Escape")], [false, false, false, false, false, false]);
});

// firstrun (round 29): =SUM(E:E) typed beside the data did nothing.
test("a formula typed beside the data is offered as a calculated column, and Enter opens it", (t) => {
	const opened = [];
	const buttons = pressOutside(t);
	registerActions({ addCalculatedColumn: (formula) => opened.push(formula), addBlankSheet() {} });
	const was = { worksheetName: state.worksheetName, page: state.page };
	t.after(() => Object.assign(state, was));
	Object.assign(state, { worksheetName: "Worksheet 1", page: { rows: [], columns: ["A", "B", "C", "D", "Net sales"].map((label) => ({ key: label, label, type: "currency" })) } });
	for (const key of "=SUM(E:Ex") outside.refuseOutside(press(key));
	outside.refuseOutside(press("Backspace"));
	outside.refuseOutside(press(")"));
	assert.equal(buttons.at(-2).textContent, "Add column with =SUM(E:E)");
	assert.match(elements.toast.textContent, /A total of a whole column belongs on a blank sheet: choose Blank sheet.*Enter adds it as a calculated column/);
	buttons.at(-2).click();
	assert.equal(outside.refuseOutside(press("Enter")), true);
	assert.deepEqual(opened, ["=SUM(E:E)", "=SUM(E:E)"]);
	assert.equal(outside.outsideCells(), false, "the panel has the keyboard now");
	const plain = pressOutside(t);
	registerActions({ addCalculatedColumn: (formula) => opened.push(formula), addBlankSheet() {} });
	for (const key of ["a", "b", "Enter"]) outside.refuseOutside(press(key));
	assert.equal(plain.at(-2).textContent, "Add calculated column");
	assert.equal(opened.length, 2, "words are not a formula");
});

// firstrun (round 35): choosing Blank sheet dropped the formula typed.
test("Blank sheet takes the formula typed beside the data along, reading this worksheet", (t) => {
	const before = { name: state.worksheetName, page: state.page };
	t.after(() => Object.assign(state, { worksheetName: before.name, page: before.page }));
	Object.assign(state, { worksheetName: "Worksheet 1", page: { rows: [], columns: ["A", "B", "C", "D", "Net sales"].map((label) => ({ key: label, label, type: "currency" })) } });
	const asked = [];
	const buttons = pressOutside(t);
	registerActions({ addBlankSheet: (...args) => asked.push(args) });
	const type = (text) => { for (const key of text) outside.refuseOutside(press(key)); };
	type("=SUM(E:E)");
	buttons.at(-1).click();
	type("*2");
	buttons.at(-1).click();
	outside.refuseOutside(press("Delete"));
	type("=SUM(");
	buttons.at(-1).click();
	assert.deepEqual(asked, [["=SUM('Worksheet 1'!E:E)"], ["=SUM('Worksheet 1'!E:E)*2"], []], "one still being written opens an empty sheet");
	outside.leaveOutside();
	pressOutside(t);
	type("=[Net sales]*2");
	assert.match(elements.toast.textContent, /Press Enter to add it as a calculated column, worked out for every row/);
	outside.leaveOutside();
});
