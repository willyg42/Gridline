import test from "node:test";
import assert from "node:assert/strict";
import { registerActions } from "./actions.js";
import { pushAction } from "./edit-history.js";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { elements }, edits, cellValues] = await loadBrowserModules(["./state.js", "./elements.js", "./cell-edits.js", "./cell-values.js"]);
const sep = "\u001f";
const key = (id, column) => `${id}${sep}${column}`;

// A page of three rows and two columns (a number and a text), with the cursor on row 1, column 0.
function setUp({ bounds } = {}) {
	const calls = fakeActions({
		globalRowNumber: (row) => 100 + row + 1,
		createQuerySnapshot: () => ({}),
		renderFormattingToolbar: () => {},
	});
	state.availableColumns = [{ key: "net", label: "Net", type: "number" }, { key: "name", label: "Name", type: "text" }];
	state.calculatedColumns = [];
	state.page = {
		columns: [{ key: "net", label: "Net", type: "number" }, { key: "name", label: "Name", type: "text" }],
		rows: [{ net: 10, name: "x" }, { net: 20, name: "y" }, { net: 30, name: "z" }],
		rowIds: ["a", "b", "c"],
	};
	state.pageRowNumbers = [101, 102, 103];
	state.selection = bounds
		? { mode: "cells", anchorRow: bounds.startRow, anchorColumn: bounds.startColumn, focusRow: bounds.endRow, focusColumn: bounds.endColumn }
		: { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
	state.virtualWindow = { start: 0, end: 0 };
	state.virtualColumnWindow = { renderedIndices: [] };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.editUndo = [];
	state.editRedo = [];
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	state.formulaEditing = true;
	elements.formula.value = "";
	return calls;
}

const named = (calls, name) => calls.filter((call) => call[0] === name);
const toasts = (calls) => named(calls, "showToast").map((call) => call[1]);

test("typed text becomes a value by the column's type, and a formula becomes a record", () => {
	setUp();
	const net = state.page.columns[0];
	assert.deepEqual(edits.overlayFromInput("1,250", net), { kind: "value", value: 1250 });
	assert.deepEqual(edits.overlayFromInput("", net), { kind: "value", value: "" });
	assert.equal(edits.overlayFromInput("", net, false), null);
	assert.throws(() => edits.overlayFromInput("abc", net), /Net requires a numeric value/);
	const formula = edits.overlayFromInput("=A101+1", net);
	assert.equal(formula.kind, "formula");
	assert.equal(formula.value.expression, "=A101+1");
	assert.deepEqual(Object.keys(formula.value.bindings), ["A101"]);
	assert.deepEqual(edits.overlayFromInput(undefined, state.page.columns[1]), { kind: "value", value: "" });
});

test("a formula that cannot be used is refused with a reason", () => {
	setUp();
	const net = state.page.columns[0];
	assert.throws(() => edits.overlayFromInput("=SUM(", net), /Complete the function/);
	assert.throws(() => edits.overlayFromInput("=1+", net), /Invalid or unsupported formula: #FORMULA!/);
	assert.throws(() => edits.overlayFromInput("=NOSUCHFUNCTION(1)", net), /Unsupported function NOSUCHFUNCTION/);
});

test("committing the formula bar stores the value, records it, saves and redraws", () => {
	const calls = setUp();
	elements.formula.value = "  42  ";
	edits.commitFormulaInput();
	assert.equal(state.values[key("b", "net")], 42);
	assert.equal(state.formulaEditing, false);
	assert.equal(state.editUndo.length, 1);
	assert.equal(state.editUndo[0].label, "Cell edit");
	assert.deepEqual(state.editUndo[0].changes[0], { key: key("b", "net"), previous: null, next: { kind: "value", value: 42 } });
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
});

test("committing the formula bar edits the cell the cursor is on, kept inside the page", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 99, anchorColumn: 1, focusRow: 99, focusColumn: 1 };
	elements.formula.value = "typed";
	edits.commitFormulaInput();
	assert.equal(state.values[key("c", "name")], "typed");
});

// supply (round 27): F1, Shift+Down twice, 7, Enter put the 7 in F3.
test("typing into a selected range edits the cell it began in, not its far end", () => {
	setUp();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 2, focusColumn: 1 };
	elements.formula.value = "typed";
	edits.commitFormulaInput();
	assert.equal(state.values[key("a", "name")], "typed");
	assert.equal(state.values[key("c", "name")], undefined);
});

test("committing an unchanged cell records nothing and leaves edit mode", () => {
	const calls = setUp();
	state.values[key("b", "net")] = 20;
	elements.formula.value = "20";
	edits.commitFormulaInput();
	assert.equal(state.editUndo.length, 0);
	assert.equal(state.formulaEditing, false);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.equal(named(calls, "render").length, 0);
});

test("committing something the cell cannot hold says why and puts the cell back", () => {
	const calls = setUp();
	elements.formula.value = "not a number";
	edits.commitFormulaInput();
	assert.deepEqual(toasts(calls), ["Net requires a numeric value"]);
	assert.equal(state.formulaEditing, false, "the formula bar is repainted from the cell");
	assert.equal(state.editUndo.length, 0);
	assert.deepEqual(state.values, {});
	assert.equal(state.formulaEditing, false);
	assert.equal(named(calls, "persistWorkbook").length, 0);
});

test("committing with no rows loaded does nothing", () => {
	const calls = setUp();
	state.page.rows = [];
	elements.formula.value = "1";
	edits.commitFormulaInput();
	assert.equal(calls.length, 0);
	assert.equal(state.formulaEditing, true);
});

test("an edit that changes nothing is not recorded; one that does clears redo and stale results", () => {
	setUp();
	assert.equal(edits.commitEditAction("Same", [{ key: key("a", "net"), previous: null, next: null }]), false);
	assert.equal(state.editUndo.length, 0);
	state.editRedo = [{ label: "old" }];
	state.formulaValueCache.set("x", 1);
	const changed = edits.commitEditAction("Change", [
		{ key: key("a", "net"), previous: null, next: { kind: "value", value: 5 } },
		{ key: key("b", "net"), previous: null, next: null },
	]);
	assert.equal(changed, true);
	assert.equal(state.values[key("a", "net")], 5);
	assert.equal(state.editUndo.length, 1);
	assert.equal(state.editUndo[0].changes.length, 1, "only the real change is kept");
	assert.deepEqual(state.editRedo, []);
	assert.equal(state.formulaValueCache.size, 0);
});

test("an edit replaces whatever the cell held before", () => {
	setUp();
	state.values[key("a", "net")] = 1;
	state.formulas[key("a", "net")] = { expression: "=A101", bindings: {}, ranges: {} };
	edits.commitEditAction("Value", [{ key: key("a", "net"), previous: cellValues.overlayForCell(0, 0), next: { kind: "value", value: 7 } }]);
	assert.equal(state.values[key("a", "net")], 7);
	assert.equal(key("a", "net") in state.formulas, false, "a value replaces a formula");
	const formula = { expression: "=A102", bindings: {}, ranges: {} };
	edits.commitEditAction("Formula", [{ key: key("a", "net"), previous: { kind: "value", value: 7 }, next: { kind: "formula", value: formula } }]);
	assert.equal(state.formulas[key("a", "net")], formula);
	assert.equal(key("a", "net") in state.values, false, "a formula replaces a value");
	edits.commitEditAction("Clear", [{ key: key("a", "net"), previous: { kind: "formula", value: formula }, next: null }]);
	assert.equal(key("a", "net") in state.formulas || key("a", "net") in state.values, false);
});

test("a format edit changes formats and leaves values alone", () => {
	setUp();
	edits.commitEditAction("Format", [{ key: key("a", "net"), previous: null, next: { numberFormat: "currency" } }], "format");
	assert.equal(state.formats[key("a", "net")].numberFormat, "currency");
	assert.deepEqual(state.values, {});
	assert.equal(state.editUndo[0].domain, "format");
});

test("undo puts back the earlier cell and redo reapplies it, each saved and announced", () => {
	const calls = setUp();
	edits.commitEditAction("Cell edit", [{ key: key("a", "net"), previous: null, next: { kind: "value", value: 5 } }]);
	state.formulaValueCache.set("stale", 1);
	edits.undoEdit();
	assert.equal(key("a", "net") in state.values, false);
	assert.equal(state.editUndo.length, 0);
	assert.equal(state.editRedo.length, 1);
	assert.equal(state.formulaValueCache.size, 0);
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
	assert.deepEqual(toasts(calls), ["Cell edit undone in A101"]);
	state.formulaValueCache.set("stale", 1);
	edits.redoEdit();
	assert.equal(state.values[key("a", "net")], 5);
	assert.equal(state.editUndo.length, 1, "a redone edit can be undone again");
	assert.equal(state.editRedo.length, 0);
	assert.equal(state.formulaValueCache.size, 0);
	assert.equal(named(calls, "persistWorkbook").length, 2);
	assert.equal(named(calls, "render").length, 2);
	assert.deepEqual(toasts(calls), ["Cell edit undone in A101", "Cell edit restored in A101"]);
});

test("undo and redo of a format change touch formats, not values", () => {
	setUp();
	state.values[key("a", "net")] = 3;
	edits.commitEditAction("Format range", [{ key: key("a", "net"), previous: null, next: { numberFormat: "percent" } }], "format");
	edits.undoEdit();
	assert.equal(key("a", "net") in state.formats, false);
	assert.equal(state.values[key("a", "net")], 3);
	edits.redoEdit();
	assert.equal(state.formats[key("a", "net")].numberFormat, "percent");
	assert.equal(state.values[key("a", "net")], 3);
});

// firstrun (round 33): Ctrl+Z on the pivot sheet said only "Nothing to undo" after a filter on the data sheet.
test("undo with nothing to undo here says where the last change was, and offers to undo it there", (t) => {
	const calls = setUp();
	const kept = { worksheets: state.worksheets, activeWorksheetId: state.activeWorksheetId, searchColumns: state.searchColumns, queryBaseline: state.queryBaseline };
	t.after(() => Object.assign(state, kept));
	const sheet = (id, name, editUndo) => ({ id, name, activeObjectId: `${id}-t`, objects: [{ id: `${id}-t`, type: "connectedTable", source: "S", runtime: editUndo ? { editUndo } : null }] });
	const older = [];
	const newer = [];
	pushAction(newer, { label: "Sort" });
	pushAction(older, { label: "Format" });
	pushAction(newer, { label: "Filter", domain: "query", previous: {}, next: {} });
	Object.assign(state, { worksheets: [sheet("a", "Plan", older), sheet("b", "Sales", newer), sheet("c", "Pivot")], activeWorksheetId: "c", editUndo: [], editRedo: [] });
	edits.undoEdit();
	const [, message, action] = named(calls, "showToast").at(-1);
	assert.equal(message, "Nothing to undo on this sheet. The last change was on Sales: Filter");
	assert.equal(action.label, "Undo it");
	const opened = [];
	registerActions({ switchWorksheet: (id) => { opened.push(id); state.editUndo = newer; } });
	action.run();
	assert.deepEqual([opened, newer.map((step) => step.label)], [["b"], ["Sort"]]);
});

test("undo and redo with nothing to do say so and change nothing", () => {
	const calls = setUp();
	edits.undoEdit();
	edits.redoEdit();
	assert.deepEqual(toasts(calls), ["Nothing to undo", "Nothing to redo"]);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	assert.equal(named(calls, "render").length, 0);
});

test("clearing a range blanks every cell in it, saves, and says how many", () => {
	const calls = setUp({ bounds: { startRow: 0, endRow: 1, startColumn: 0, endColumn: 1 } });
	state.values[key("a", "net")] = 1;
	assert.equal(edits.clearSelectionOverlays(), true);
	for (const [id, column] of [["a", "net"], ["a", "name"], ["b", "net"], ["b", "name"]]) assert.deepEqual([id, state.values[key(id, column)]], [id, ""]);
	assert.equal(key("c", "net") in state.values, false);
	assert.equal(state.editUndo.length, 1);
	assert.equal(state.editUndo[0].label, "Clear range");
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
	assert.deepEqual(toasts(calls), ["4 cells cleared"]);
	assert.equal(state.editUndo[0].changes.find((change) => change.key === key("a", "net")).previous.value, 1, "what was there can be restored");
});

test("clearing cells that are already blank says so and records nothing", () => {
	const calls = setUp();
	for (const id of ["a", "b"]) for (const column of ["net", "name"]) state.values[key(id, column)] = "";
	assert.equal(edits.clearSelectionOverlays("Delete"), false);
	assert.deepEqual(toasts(calls), ["The selected cells are already blank"]);
	assert.equal(state.editUndo.length, 0);
	assert.equal(named(calls, "persistWorkbook").length, 0);
});

test("clearing takes as many cells as a copy holds, and no more", () => {
	const calls = setUp({ bounds: { startRow: 0, endRow: 1000, startColumn: 0, endColumn: 99 } });
	state.page.columns = Array.from({ length: 100 }, (_, index) => ({ key: `c${index}`, label: `C${index}`, type: "text" }));
	state.page.rows = Array.from({ length: 1001 }, () => ({}));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	assert.equal(edits.clearSelectionOverlays(), false);
	assert.deepEqual(toasts(calls), ["Clearing is limited to 100,000 cells at a time"]);
	assert.equal(state.editUndo.length, 0);
});

test("clearing with no rows loaded does nothing", () => {
	const calls = setUp();
	state.page.rows = [];
	assert.equal(edits.clearSelectionOverlays(), undefined);
	assert.equal(calls.length, 0);
});

test("the formula bar can be focused for editing, or started with typed text", () => {
	setUp();
	const seen = [];
	elements.formula.focus = () => seen.push("focus");
	elements.formula.select = () => seen.push("select");
	elements.formula.setSelectionRange = (start, end) => seen.push(`range ${start},${end}`);
	state.formulaEditing = false;
	elements.formula.value = "keep";
	edits.focusFormulaBar();
	assert.equal(state.formulaEditing, true);
	assert.equal(elements.formula.value, "keep");
	assert.deepEqual(seen, ["focus", "select"]);
	seen.length = 0;
	state.formulaEditing = false;
	edits.startTypingInCell("=");
	assert.equal(elements.formula.value, "=");
	assert.equal(state.formulaEditing, true);
	assert.deepEqual(seen, ["focus", "range 1,1"]);
	seen.length = 0;
	edits.startTypingInCell("x");
	assert.equal(elements.formula.value, "x", "typed text replaces the cell's contents");
	assert.deepEqual(seen, ["focus", "range 1,1"]);
	seen.length = 0;
	state.page.rows = [];
	state.formulaEditing = false;
	edits.focusFormulaBar();
	edits.startTypingInCell("y");
	assert.deepEqual(seen, []);
	assert.equal(state.formulaEditing, false);
	assert.equal(elements.formula.value, "x");
});

// a11y and supply (round 27): Ctrl+Z passed over colour rules, a deleted
// chart and a renamed table, and undid something older instead.
test("a feature's own steps are undone and redone in order with the cell edits", () => {
	const calls = setUp();
	const restored = [];
	registerActions({ restoreConditionalRules: (rules) => restored.push(["rules", rules]), restoreChartStep: (step) => restored.push(["chart", step]), restoreTableName: (name) => restored.push(["name", name]) });
	const older = { label: "Column layout", domain: "layout", previous: "before", next: "after" };
	const rename = { label: "Rename table", domain: "tableName", previous: "Orders", next: "Sales" };
	const rules = { label: "Add rule", domain: "rules", previous: [], next: [{ id: "r" }] };
	state.editUndo = [older, rename, rules];
	assert.equal(edits.undoAction(rename), false, "a message's Undo is only for the last change");
	edits.undoEdit();
	edits.undoEdit();
	assert.deepEqual(restored, [["rules", []], ["name", "Orders"]]);
	assert.deepEqual(state.editUndo, [older], "the older change is still there");
	edits.redoEdit();
	assert.deepEqual(restored.at(-1), ["name", "Sales"]);
	assert.equal(edits.undoAction(rename), true);
	assert.equal(toasts(calls).at(-1), "Rename table undone");
});

test("Ctrl+Z outside the grid undoes, but a text box keeps it for its typing", () => {
	setUp();
	const restored = [];
	registerActions({ restoreChartStep: (step) => restored.push(step) });
	state.editUndo = [{ label: "Delete chart", domain: "chart", previous: "back", next: "gone" }];
	const press = (name, inText, extra = {}) => { let prevented = false; edits.onUndoKeydown({ key: name, ctrlKey: true, target: { closest: () => (inText ? {} : null) }, preventDefault() { prevented = true; }, ...extra }); return prevented; };
	assert.equal(press("z", true), false);
	assert.deepEqual(restored, []);
	assert.equal(press("z", false), true);
	assert.equal(press("Z", false, { shiftKey: true }), true, "Ctrl+Shift+Z redoes");
	assert.deepEqual(restored, ["back", "gone"]);
	assert.equal(press("b", false), false);
});

// a11y (round 29): undo said "Cell edit undone" with no cell, and the active cell stayed put.
test("undo and redo name the cells they change and make them the selection", () => {
	const calls = setUp();
	const change = (row, column) => ({ key: key(row, column), previous: null, next: { kind: "value", value: 5 } });
	const selected = () => [state.selection.anchorRow, state.selection.anchorColumn, state.selection.focusRow, state.selection.focusColumn];
	edits.commitEditAction("Cell edit", [change("c", "name")]);
	edits.undoEdit();
	assert.equal(toasts(calls).at(-1), "Cell edit undone in B103");
	assert.deepEqual(selected(), [2, 1, 2, 1]);
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	edits.redoEdit();
	assert.equal(toasts(calls).at(-1), "Cell edit restored in B103");
	assert.deepEqual(selected(), [2, 1, 2, 1], "redo goes there too");
	edits.commitEditAction("Clear range", [change("a", "net"), change("a", "name"), change("b", "net"), change("b", "name")]);
	edits.undoEdit();
	assert.equal(toasts(calls).at(-1), "Clear range undone in A101:B102");
	assert.deepEqual(selected(), [0, 0, 1, 1], "the whole block is selected");
	edits.commitEditAction("Fill", [change("a", "net"), change("c", "name")]);
	edits.undoEdit();
	assert.equal(toasts(calls).at(-1), "Fill undone in A101 and 1 more cell");
	edits.commitEditAction("Number format", [{ key: "\u001ecolumn\u001fname", previous: null, next: { align: "right" } }], "format");
	edits.undoEdit();
	assert.equal(toasts(calls).at(-1), "Number format undone in column B");
	assert.equal(state.selection.mode, "columns");
});

test("undo of a row not loaded goes to it, and of one this view does not show says so", async () => {
	const calls = setUp();
	const went = [];
	registerActions({ goToReference: async (place) => { went.push(place); } });
	state.page.rowIds = [];
	const loaded = cellValues.formulaCellKey(0, 0);
	const far = loaded.replace(/position:\d+/, "position:5000");
	edits.commitEditAction("Cell edit", [{ key: far, previous: null, next: { kind: "value", value: 5 } }]);
	edits.undoEdit();
	assert.equal(toasts(calls).at(-1), "Cell edit undone in A5000");
	assert.deepEqual(went, ["A5000"]);
	edits.commitEditAction("Cell edit", [{ key: "gone\u001fnet", previous: null, next: { kind: "value", value: 5 } }]);
	edits.undoEdit();
	assert.equal(toasts(calls).at(-1), "Cell edit undone in a row not shown here");
	assert.equal(went.length, 1);
});

test("typing, undo and redo are logged by cell, without what was typed; a format is not", async (t) => {
	const { changeHooks } = await import("./change-log.js");
	t.after(() => { changeHooks.onChange = null; });
	setUp();
	const heard = [];
	changeHooks.onChange = (change) => heard.push(change);
	elements.formula.value = "987654";
	edits.commitFormulaInput();
	edits.undoEdit();
	edits.redoEdit();
	assert.deepEqual(heard.map((change) => change.action), ["typed", "typed", "typed"]);
	assert.match(heard[0].text, /^Typed a value in A\d+ \(Net\) · not sorted$/);
	assert.match(heard[1].text, /by undo · not sorted$/);
	assert.doesNotMatch(JSON.stringify(heard), /987654/);
});

test("undoing a typed value whose row the new sort does not show names it as it was typed", async (t) => {
	const { changeHooks } = await import("./change-log.js");
	t.after(() => {
		changeHooks.onChange = null;
		state.sort = "";
	});
	setUp();
	const heard = [];
	changeHooks.onChange = (change) => heard.push(change.text);
	state.sort = "net";
	const typedOver = [{ key: `${state.page.rowIds[0]}\u001fnet`, previous: undefined, next: { kind: "value", value: 5 } }];
	edits.commitEditAction("Cell edit", typedOver);
	state.sort = "name";
	state.page.rowIds = ["x", "y", "z"];
	edits.undoEdit();
	assert.match(heard[0], /^Typed a value in A101 \(Net\) · sorted by Net$/);
	assert.match(heard[1], /^Cleared what was typed in A101 \(Net\), by undo · sorted by Net$/);
});

// A calculated column at column 2, worked out by Snowflake.
function withCalculated() {
	setUp();
	const column = { id: "avg", key: "__calculated__avg", name: "Avg", label: "Avg", type: "number", calculated: true, expression: "=[Net]*2" };
	state.calculatedColumns = [column];
	state.page.columns.push(column);
	state.page.rows.forEach((row) => { row[column.key] = row.net * 2; });
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	return column;
}

// steward (round 30): the formula bar showed 34500000000 for a calculated cell.
test("a calculated column's cell has the column's formula, unless something is typed over it", () => {
	withCalculated();
	assert.equal(cellValues.calculatedFormulaForCell(1, 2), "=[Net]*2");
	assert.equal(cellValues.calculatedFormulaForCell(1, 0), "", "a table's own column has none");
	assert.equal(edits.columnFormulaTyped("=[Net]*2", 1, 2), "same");
	assert.equal(edits.columnFormulaTyped("=[Net]*3", 1, 2), "changed");
	assert.equal(edits.columnFormulaTyped("=A101*3", 1, 2), "", "a formula over cells goes over the one cell");
	assert.equal(edits.columnFormulaTyped("7", 1, 2), "");
	state.values[key("b", "__calculated__avg")] = 7;
	assert.equal(cellValues.calculatedFormulaForCell(1, 2), "");
});

test("Enter on a calculated cell's unchanged formula edits nothing; a value goes over the cell", () => {
	withCalculated();
	elements.formula.value = "=[Net]*2";
	assert.equal(edits.commitFormulaInput(), true);
	assert.equal(edits.commitFormulaToSelection(), true);
	assert.deepEqual([state.editUndo.length, state.formulas, state.values], [0, {}, {}]);
	assert.equal(state.formulaEditing, false);
	elements.formula.value = "7";
	edits.commitFormulaInput();
	assert.equal(state.values[key("b", "__calculated__avg")], 7);
});

// a11y (round 30): "E1:E3 is 11" was said though only E1 was filled.
test("a formula entered with a range selected says the one cell it filled", (t) => {
	const { body, gridAnnouncer } = elements;
	t.after(() => { Object.assign(elements, { body, gridAnnouncer }); });
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const enter = (bounds) => {
		setUp({ bounds });
		elements.gridAnnouncer = { textContent: "" };
		elements.body = { querySelector: () => ({ textContent: "11", querySelector: () => null }), querySelectorAll: () => [] };
		elements.formula.value = "=5+6";
		edits.commitFormulaInput();
		t.mock.timers.tick(100);
		return elements.gridAnnouncer.textContent;
	};
	assert.equal(enter({ startRow: 0, startColumn: 0, endRow: 2, endColumn: 0 }), "A101 is 11. Only A101 was filled, not the rest of the selection");
	assert.equal(Object.keys(state.formulas).length, 1);
	assert.equal(enter({ startRow: 0, startColumn: 0, endRow: 0, endColumn: 0 }), "A101 is 11");
});

test("text typed for a cell scrolled out of the loaded rows is never lost, nor put in another cell", async (t) => {
	const { placeSelection } = await import("./selection.js");
	const away = () => {
		const calls = setUp();
		state.selection = placeSelection({ mode: "cells", anchorColumn: 0, focusColumn: 0 }, { anchor: 5, focus: 5 }, state.pageRowNumbers);
		elements.formula.value = "42";
		return calls;
	};
	const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
	t.after(() => registerActions({ goToReference: async () => {} }));

	let calls = away();
	registerActions({ goToReference: async () => false });
	edits.commitFormulaInput();
	await settle();
	assert.deepEqual([elements.formula.value, state.formulaEditing, state.values], ["42", true, {}], "still in the bar, entered nowhere");
	assert.match(calls.find(([name]) => name === "showToast")[1], /still in the formula bar/);

	calls = away();
	registerActions({ goToReference: async () => {
		state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 };
		elements.formula.value = "20";
		return false;
	} });
	edits.commitFormulaInput();
	await settle();
	assert.deepEqual([elements.formula.value, state.values], ["20", {}], "the cell chosen meanwhile keeps its own");
	assert.match(calls.find(([name]) => name === "showToast")[1], /was not entered/);
});
