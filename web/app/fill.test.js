import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, fill] = await loadBrowserModules(["./state.js", "./elements.js", "./fill.js"]);
const sep = "\u001f";
const key = (id, column) => `${id}${sep}${column}`;
const toasts = [];

// A page of five rows and three number columns, rows ids r0..r4.
function setUp(selection = { anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 }) {
	const calls = fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({}), renderFormattingToolbar: () => {}, currentSelectionReference: () => "A1" });
	toasts.length = 0;
	elements.toast = { classList: { add() {}, remove() {} }, set textContent(text) { toasts.push(text); } };
	elements.selectionSummary = { textContent: "" };
	state.availableColumns = [];
	state.calculatedColumns = [];
	state.page = {
		columns: [{ key: "a", label: "A", type: "number" }, { key: "b", label: "B", type: "number" }, { key: "c", label: "C", type: "number" }],
		rows: [0, 1, 2, 3, 4].map((index) => ({ a: index * 10, b: index, c: 0 })),
		rowIds: ["r0", "r1", "r2", "r3", "r4"],
	};
	state.pageRowNumbers = [101, 102, 103, 104, 105];
	state.selection = { mode: "cells", ...selection };
	state.virtualWindow = { start: 0, end: 0 };
	state.virtualColumnWindow = { renderedIndices: [] };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.editUndo = [];
	state.editRedo = [];
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	return calls;
}

const named = (calls, name) => calls.filter((call) => call[0] === name);
const bounds = (startRow, endRow, startColumn, endColumn) => ({ startRow, endRow, startColumn, endColumn });

test("filling down copies the first row's value into the rest of the range", () => {
	const calls = setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 1 });
	state.values[key("r0", "a")] = 7;
	state.values[key("r0", "b")] = 9;
	fill.fillSelection("down");
	for (const id of ["r1", "r2"]) {
		assert.equal(state.values[key(id, "a")], 7);
		assert.equal(state.values[key(id, "b")], 9);
	}
	assert.equal(state.editUndo[0].label, "Fill down");
	assert.deepEqual(toasts, ["4 cells filled"]);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 1 });
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
});

test("filling right copies the first column into the rest", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 2 });
	state.values[key("r0", "a")] = 5;
	state.values[key("r1", "a")] = 6;
	fill.fillSelection("right");
	assert.equal(state.values[key("r0", "c")], 5);
	assert.equal(state.values[key("r1", "b")], 6);
	assert.equal(state.editUndo[0].label, "Fill right");
	assert.deepEqual(toasts, ["4 cells filled"]);
});

test("filling needs a range of at least two rows or columns", () => {
	const calls = setUp({ anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 2 });
	fill.fillSelection("down");
	assert.deepEqual(toasts, ["Select at least two rows to fill down"]);
	setUp({ anchorRow: 1, anchorColumn: 1, focusRow: 2, focusColumn: 1 });
	fill.fillSelection("right");
	assert.deepEqual(toasts, ["Select at least two columns to fill right"]);
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
});

test("a formula is filled with its references moved along", () => {
	setUp({ anchorRow: 1, anchorColumn: 0, focusRow: 3, focusColumn: 0 });
	state.formulas[key("r1", "a")] = { expression: "=B102*2", bindings: {}, ranges: {} };
	fill.fillSelection("down");
	assert.equal(state.formulas[key("r2", "a")].expression, "=B103*2");
	assert.equal(state.formulas[key("r3", "a")].expression, "=B104*2");
	setUp({ anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 2 });
	state.formulas[key("r1", "a")] = { expression: "=B102*2", bindings: {}, ranges: {} };
	fill.fillSelection("right");
	assert.equal(state.formulas[key("r1", "b")].expression, "=C102*2");
	assert.equal(state.formulas[key("r1", "c")].expression, "=D102*2");
});

test("numbers that form a series continue it, and everything else repeats", () => {
	setUp();
	const plan = { direction: "down", sourceBounds: bounds(0, 1, 1, 1), fillBounds: bounds(2, 4, 1, 1), selectionBounds: bounds(0, 4, 1, 1) };
	const changes = fill.prepareFillChanges(plan);
	assert.deepEqual(changes.map((change) => change.next.value), [2, 3, 4]);
	assert.deepEqual(changes.map((change) => change.key), ["r2", "r3", "r4"].map((id) => key(id, "b")));
	state.page.rows[0].b = 5;
	const repeat = fill.prepareFillChanges({ ...plan, sourceBounds: bounds(0, 0, 1, 1) });
	assert.deepEqual(repeat.map((change) => change.next.value), [5, 5, 5]);
});

test("a series is worked out for each column separately", () => {
	setUp();
	const changes = fill.prepareFillChanges({ direction: "down", sourceBounds: bounds(0, 1, 0, 1), fillBounds: bounds(2, 2, 0, 1), selectionBounds: bounds(0, 2, 0, 1) });
	assert.deepEqual(changes.map((change) => change.next.value), [20, 2]);
});

test("a series is not guessed when a source cell holds a formula", () => {
	setUp();
	state.formulas[key("r1", "a")] = { expression: "=B102*2", bindings: {}, ranges: {} };
	const changes = fill.prepareFillChanges({ direction: "down", sourceBounds: bounds(0, 1, 0, 0), fillBounds: bounds(2, 2, 0, 0), selectionBounds: bounds(0, 2, 0, 0) });
	assert.equal(changes[0].next.kind, "value");
	assert.equal(changes[0].next.value, 0, "the cell it came from is repeated, not a 0, 2, 4 series");
});

test("filling right works out each row's series separately", () => {
	setUp();
	state.page.rows[0] = { a: 1, b: 2, c: 0 };
	state.page.rows[1] = { a: 10, b: 20, c: 0 };
	const changes = fill.prepareFillChanges({ direction: "right", sourceBounds: bounds(0, 1, 0, 1), fillBounds: bounds(0, 1, 2, 2), selectionBounds: bounds(0, 1, 0, 2) });
	assert.deepEqual(changes.map((change) => change.next.value), [3, 30]);
});

test("a formula filled right moves along by its distance from the source", () => {
	setUp();
	state.formulas[key("r0", "a")] = { expression: "=A101", bindings: {}, ranges: {} };
	const changes = fill.prepareFillChanges({ direction: "right", sourceBounds: bounds(0, 0, 0, 0), fillBounds: bounds(0, 0, 1, 2), selectionBounds: bounds(0, 0, 0, 2) });
	assert.deepEqual(changes.map((change) => change.next.value.expression), ["=B101", "=C101"]);
});

test("filling right continues a row series", () => {
	setUp();
	state.page.rows[0] = { a: 1, b: 2, c: 0 };
	const changes = fill.prepareFillChanges({ direction: "right", sourceBounds: bounds(0, 0, 0, 1), fillBounds: bounds(0, 0, 2, 2), selectionBounds: bounds(0, 0, 0, 2) });
	assert.deepEqual(changes.map((change) => change.next.value), [3]);
});

test("filling more than 10,000 cells is refused", () => {
	setUp();
	assert.throws(() => fill.prepareFillChanges({ direction: "down", sourceBounds: bounds(0, 0, 0, 0), fillBounds: bounds(0, 100, 0, 100), selectionBounds: bounds(0, 100, 0, 100) }), /10,000 cells/);
});

test("a fill that is too big tells the user and puts the selection back", () => {
	const calls = setUp();
	elements.selectionSummary.textContent = "stale";
	const result = fill.applyFillPlan({ direction: "down", sourceBounds: bounds(0, 0, 0, 0), fillBounds: bounds(0, 100, 0, 100), selectionBounds: bounds(0, 100, 0, 100) });
	assert.equal(result, false);
	assert.deepEqual(toasts, ["Range edits are limited to 10,000 cells at a time"]);
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.notEqual(elements.selectionSummary.textContent, "stale", "the selection is painted again");
});

test("a fill that changes nothing says so", () => {
	const calls = setUp();
	elements.selectionSummary.textContent = "stale";
	for (const id of ["r1", "r2"]) state.values[key(id, "c")] = 0;
	state.page.rows[0].c = 0;
	const result = fill.applyFillPlan({ direction: "down", sourceBounds: bounds(0, 0, 2, 2), fillBounds: bounds(1, 2, 2, 2), selectionBounds: bounds(0, 2, 2, 2) });
	assert.equal(result, false);
	assert.deepEqual(toasts, ["Fill made no changes"]);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.notEqual(elements.selectionSummary.textContent, "stale", "the selection is painted again");
});

test("a plan applied with a label records it and returns true", () => {
	setUp();
	state.values[key("r0", "a")] = 1;
	const plan = { direction: "down", sourceBounds: bounds(0, 0, 0, 0), fillBounds: bounds(1, 2, 0, 0), selectionBounds: bounds(0, 2, 0, 0) };
	state.selection = { mode: "cells", anchorRow: 4, anchorColumn: 2, focusRow: 4, focusColumn: 2 };
	assert.equal(fill.applyFillPlan(plan, "Drag fill"), true);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 2, focusColumn: 0 }, "the filled range is selected");
	assert.equal(state.editUndo[0].label, "Drag fill");
	assert.equal(state.values[key("r2", "a")], 1);
});

test("the range reference names a single cell or a span", () => {
	setUp();
	assert.equal(fill.currentRangeReference(bounds(0, 0, 1, 1)), "B101");
	assert.equal(fill.currentRangeReference(bounds(0, 2, 0, 1)), "A101:B103");
});

test("the drag preview marks the cells to be filled and describes them", () => {
	setUp();
	const make = (row, column) => { const classes = new Set(); return { dataset: { row: String(row), column: String(column) }, classes, classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) } }; };
	const cells = [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1]].map(([row, column]) => make(row, column));
	elements.body = { querySelectorAll: () => cells };
	globalThis.document.querySelectorAll = () => cells.filter((cell) => cell.classes.has("fill-preview"));
	const plan = { direction: "down", sourceBounds: bounds(0, 0, 0, 0), fillBounds: bounds(1, 2, 0, 0), selectionBounds: bounds(0, 2, 0, 0) };
	fill.renderFillPreview(plan);
	assert.deepEqual(cells.map((cell) => cell.classes.has("fill-preview")), [false, true, true, false, false]);
	assert.equal(elements.selectionSummary.textContent, "Fill A101:A103  ·  2 new cells");
	// Previewing a different plan clears the old marks first.
	fill.renderFillPreview({ ...plan, fillBounds: bounds(3, 3, 0, 0) });
	assert.deepEqual(cells.map((cell) => cell.classes.has("fill-preview")), [false, false, false, true, false]);
	assert.equal(elements.selectionSummary.textContent, "Fill A101:A103  ·  1 new cells");
});

test("with no plan the preview is cleared and the normal summary returns", () => {
	setUp();
	const cell = { classes: new Set(["fill-preview"]), classList: { remove(name) { cell.classes.delete(name); } } };
	globalThis.document.querySelectorAll = () => [cell];
	state.page.rows = [{ a: 4, b: 0, c: 0 }];
	state.page.rowIds = ["r0"];
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	fill.renderFillPreview(null);
	assert.equal(cell.classes.has("fill-preview"), false);
	assert.equal(elements.selectionSummary.textContent, "Count 1  ·  Sum 4  ·  Average 4  ·  Min 4  ·  Max 4");
});
