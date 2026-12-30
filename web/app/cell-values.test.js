import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, values, { forgetSheetTotals, sheetQuery }, { pageReadAs }] = await loadBrowserModules(["./state.js", "./cell-values.js", "./sheet-totals.js", "./paging.js"]);
const { createCalculatedColumn } = globalThis.GridlineCalculatedColumns;
const sep = "\u001f";

function setUp(options = {}) {
	const { rows, calculated = [] } = options;
	const rowIds = "rowIds" in options ? options.rowIds : ["a", "b", "c"];
	const calls = fakeActions({
		globalRowNumber: (row) => 100 + row + 1,
		createQuerySnapshot: () => ({ sort: "net" }),
	});
	const data = rows || [{ net: 10, other: 1 }, { net: 20, other: 2 }, { net: 30, other: 3 }];
	state.availableColumns = [{ key: "net", label: "Net", type: "number" }, { key: "other", label: "Other", type: "number" }];
	state.calculatedColumns = calculated;
	state.page = {
		columns: [{ key: "net", label: "Net" }, { key: "other", label: "Other" }, ...calculated.map((column) => ({ key: column.key, label: column.name, calculated: true }))],
		rows: data,
		rowIds,
	};
	state.pageRowNumbers = [101, 102, 103];
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	return calls;
}

test("a cell is keyed by its row's identity and its column", () => {
	setUp();
	assert.equal(values.formulaCellKey(1, 0), `b${sep}net`);
	assert.equal(values.formulaCellKey(2, 1), `c${sep}other`);
});

test("a row with no id is identified by its place, tied to the current view", () => {
	setUp({ rowIds: undefined });
	const first = values.rowIdentity(0);
	assert.match(first, /^view:[0-9a-z]+\u001eposition:101$/);
	assert.equal(values.rowIdentity(1).endsWith("position:102"), true);
	setUp({ rowIds: undefined });
	fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({ sort: "other" }) });
	assert.notEqual(values.rowIdentity(0), first, "another view gives another identity");
	setUp({ rowIds: ["offset:7"] });
	assert.match(values.rowIdentity(0), /^view:.*\u001eoffset:7$/, "an offset identity is tied to the view too");
	setUp({ rowIds: ["id-9"] });
	assert.equal(values.rowIdentity(0), "id-9", "a real row id is used as it is");
});

test("a stored value is found, and one saved under an older key is migrated", () => {
	setUp();
	assert.deepEqual(values.valueForCell(0, 0), { found: false, value: undefined });
	state.values[`a${sep}net`] = 5;
	assert.deepEqual(values.valueForCell(0, 0), { found: true, value: 5 });
	assert.deepEqual(values.valueForCell(0, 1), { found: false, value: undefined });
	state.values[`102${sep}net`] = "kept by number";
	assert.deepEqual(values.valueForCell(1, 0), { found: false, value: undefined }, "a row with a key never takes a value kept by row number");
	assert.equal(state.values[`102${sep}net`], "kept by number");
});

test("a note or value on a row with a numeric key stays with that row after a sort", () => {
	// Sorted, the first row shown (101st in the view) is keyed 7; the row keyed
	// 101, which has the note and the typed value, is elsewhere.
	setUp({ rowIds: ["7", "5", "2"] });
	state.notes = { [`101${sep}net`]: "Feb dip ok" };
	state.values[`101${sep}other`] = 99;
	assert.equal(values.noteForCell(0, 0), "", "the row in the 101st place does not take the note of the row keyed 101");
	assert.deepEqual(values.valueForCell(0, 1), { found: false, value: undefined });
	assert.deepEqual(Object.keys(state.notes), [`101${sep}net`], "nothing moved");
	assert.deepEqual(Object.keys(state.values), [`101${sep}other`]);
	state.notes[`5${sep}net`] = "kept";
	assert.equal(values.noteForCell(1, 0), "kept", "the row keyed 5 has its own note");
});

test("a value saved under the row's earlier identity is migrated when rows have no ids", () => {
	setUp({ rowIds: undefined });
	const key = values.formulaCellKey(0, 0);
	state.values[key] = "current";
	assert.deepEqual(values.valueForCell(0, 0), { found: true, value: "current" }, "a value under the current key is found");
	delete state.values[key];
	state.values[`position:101${sep}net`] = "earlier";
	assert.deepEqual(values.valueForCell(0, 0), { found: true, value: "earlier" });
	assert.equal(state.values[key], "earlier");
	assert.equal(`position:101${sep}net` in state.values, false);
	state.values[`101${sep}other`] = "oldest";
	assert.deepEqual(values.valueForCell(0, 1), { found: true, value: "oldest" });
	assert.equal(`101${sep}other` in state.values, false);
});

test("a format is found, normalized, and migrated from older keys", () => {
	setUp();
	assert.equal(values.formatForCell(0, 0), null);
	state.formats[`a${sep}net`] = { numberFormat: "currency", decimals: 2 };
	assert.equal(values.formatForCell(0, 0).numberFormat, "currency");
	state.formats[`102${sep}net`] = { numberFormat: "percent" };
	assert.equal(values.formatForCell(1, 0), null, "a keyed row never takes a format kept by row number");
	setUp({ rowIds: undefined });
	state.formats[`101${sep}other`] = { numberFormat: "percent" };
	assert.equal(values.formatForCell(0, 1).numberFormat, "percent", "a row with no key takes one kept by its number");
	state.formats[`position:101${sep}net`] = { alignment: "right" };
	assert.equal(values.formatForCell(0, 0).alignment, "right");
	assert.equal(`position:101${sep}net` in state.formats, false);
	assert.equal(values.formatForCell(0, 0).alignment, "right", "and it is found under the new key afterwards");
	state.formats[`b${sep}net`] = { numberFormat: "nonsense" };
	assert.equal(values.formatForCell(1, 0), null, "a format that normalizes to nothing is nothing");
});

test("a formula is found, migrated from older keys, and text is upgraded to a record", () => {
	setUp();
	assert.equal(values.formulaForCell(0, 0), null);
	const record = { expression: "=1", bindings: {}, ranges: {} };
	state.formulas[`a${sep}net`] = record;
	assert.equal(values.formulaForCell(0, 0), record);
	state.formulas[`102${sep}net`] = record;
	assert.equal(values.formulaForCell(1, 0), null, "a keyed row never takes a formula kept by row number");
	delete state.formulas[`102${sep}net`];
	state.formulas[`c${sep}net`] = "=A101";
	const upgraded = values.formulaForCell(2, 0);
	assert.equal(upgraded.expression, "=A101");
	assert.deepEqual(Object.keys(upgraded.bindings), ["A101"]);
	assert.equal(state.formulas[`c${sep}net`], upgraded, "the upgraded record is stored");
	setUp({ rowIds: undefined });
	state.formulas[`position:101${sep}net`] = record;
	assert.equal(values.formulaForCell(0, 0), record);
	assert.equal(`position:101${sep}net` in state.formulas, false);
});

test("a formula wins over a stored value, and a stored value over nothing", () => {
	setUp();
	assert.equal(values.overlayForCell(0, 0), null);
	state.values[`a${sep}net`] = 1;
	assert.deepEqual(values.overlayForCell(0, 0), { kind: "value", value: 1 });
	state.formulas[`a${sep}net`] = { expression: "=2", bindings: {}, ranges: {} };
	assert.equal(values.overlayForCell(0, 0).kind, "formula");
});

test("a cell shows its stored value, then its formula, then its row", () => {
	setUp();
	assert.equal(values.getCellValue(0, 0), 10);
	state.values[`a${sep}net`] = "typed";
	assert.equal(values.getCellValue(0, 0), "typed");
	delete state.values[`a${sep}net`];
	state.formulas[`b${sep}net`] = values.createFormulaRecord("=A101+A103");
	assert.equal(values.getCellValue(1, 0), 40, "a formula reads other cells by their sheet reference");
	state.formulas[`b${sep}other`] = values.createFormulaRecord("=SUM(A101:A103)");
	assert.equal(values.getCellValue(1, 1), 80, "and ranges, which include other formulas (10 + 40 + 30)");
	state.formulas[`a${sep}other`] = values.createFormulaRecord("=ZZ999");
	assert.equal(values.getCellValue(0, 1), "#REF!", "a reference to a cell that is not loaded is an error");
});

test("a formula naming the blank sheet it is on reads it as its own, so it cannot count itself", () => {
	setUp();
	state.activeWorksheetId = "targets";
	state.worksheets = [{ id: "targets", name: "Targets", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "gridline:sheet" }] }];
	state.page.rows = [{ net: 100 }, { net: 200 }, { net: 50 }];
	state.formulas[`c${sep}net`] = values.createFormulaRecord("=SUM(Targets!A101:A103)");
	assert.equal(values.getCellValue(2, 0), "#CYCLE!", "a formula inside the range it reads through its own sheet's name");
	setUp();
	state.activeWorksheetId = "targets";
	state.worksheets = [{ id: "targets", name: "Targets", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "gridline:sheet" }] }];
	state.page.rows = [{ net: 100 }, { net: 200 }, { net: 50 }];
	state.formulas[`c${sep}other`] = values.createFormulaRecord("=SUM('Targets'!A101:A103)");
	assert.equal(values.getCellValue(2, 1), 350, "a range beside it is read as usual");
	state.worksheets = [];
	state.activeWorksheetId = "";
});

test("a formula result is remembered until the cache is cleared", () => {
	setUp();
	state.formulas[`b${sep}net`] = values.createFormulaRecord("=A101+A103");
	assert.equal(values.getCellValue(1, 0), 40);
	state.page.rows[0].net = 1000;
	assert.equal(values.getCellValue(1, 0), 40, "the remembered result is used");
	assert.equal(state.formulaValueCache.get(`b${sep}net`).value, 40);
	state.formulaValueCache.clear();
	assert.equal(values.getCellValue(1, 0), 1030);
});

test("a formula that depends on itself shows a cycle error", () => {
	setUp();
	state.formulas[`a${sep}net`] = values.createFormulaRecord("=A101+1");
	assert.equal(values.getCellValue(0, 0), "#CYCLE!");
	setUp();
	state.formulas[`a${sep}net`] = values.createFormulaRecord("=A102");
	state.formulas[`b${sep}net`] = values.createFormulaRecord("=A101");
	assert.equal(values.getCellValue(0, 0), "#CYCLE!");
});

test("a formula record binds each reference and range to the rows it names", () => {
	setUp();
	const record = values.createFormulaRecord("=A101+SUM(A102:B103)");
	assert.deepEqual(record.bindings.A101, { rowId: "a", columnKey: "net" });
	assert.deepEqual(record.bindings.A102, { rowId: "b", columnKey: "net" });
	assert.deepEqual(record.bindings.B103, { rowId: "c", columnKey: "other" });
	assert.deepEqual(record.ranges["A102:B103"], [
		{ rowId: "b", columnKey: "net" }, { rowId: "b", columnKey: "other" }, { rowId: "c", columnKey: "net" }, { rowId: "c", columnKey: "other" },
	]);
	assert.equal(record.expression, "=A101+SUM(A102:B103)");
	assert.deepEqual(values.createFormulaRecord("A101").bindings.A101, { rowId: "a", columnKey: "net" }, "the leading equals is optional");
	const reversed = values.createFormulaRecord("=SUM(B103:A102)");
	assert.equal(reversed.ranges["B103:A102"].length, 4, "a range counts from either corner");
	assert.deepEqual(values.createFormulaRecord("=A999").bindings, {}, "a cell that is not loaded has no binding");
	assert.deepEqual(values.createFormulaRecord('="abc').ranges, {}, "text that cannot be read still gives a record");
	assert.equal(values.createFormulaRecord('="abc').expression, '="abc');
});

test("bindings and references are found again from the loaded rows", () => {
	setUp();
	assert.deepEqual(values.localFormulaCoordinates("B102"), { row: 1, column: 1 });
	assert.throws(() => values.localFormulaCoordinates("A999"), /#REF!/);
	assert.throws(() => values.localFormulaCoordinates("C101"), /#REF!/);
	assert.deepEqual(values.coordinatesForBinding({ rowId: "c", columnKey: "other" }), { row: 2, column: 1 });
});

const doubled = () => createCalculatedColumn({ id: "d", name: "Doubled", expression: "=[Net]*2", type: "number" });

test("a calculated column is worked out from its row, unless the warehouse supplied it", () => {
	setUp({ calculated: [doubled()] });
	assert.equal(values.getCellValue(1, 2), 40);
	assert.equal(state.formulaValueCache.get(`b${sep}__calculated__d`).value, 40, "the result is remembered");
	state.page.rows[2].__calculated__d = "from the warehouse";
	assert.equal(values.getCellValue(2, 2), "from the warehouse");
	state.values[`a${sep}__calculated__d`] = "typed";
	assert.equal(values.getCellValue(0, 2), "typed", "a typed value still wins");
});

test("a compiled calculated expression is kept for the next row", () => {
	setUp({ calculated: [doubled()] });
	values.getCellValue(0, 2);
	assert.equal(state.calculatedColumnCache.size, 1);
	values.getCellValue(1, 2);
	assert.equal(state.calculatedColumnCache.size, 1, "one entry serves every row");
});

test("a calculated column can use another, and errors pass through to the dependent", () => {
	const first = doubled();
	const second = createCalculatedColumn({ id: "q", name: "Quadrupled", expression: "=[Doubled]*2", type: "number" });
	setUp({ calculated: [first, second] });
	state.availableColumns.push({ key: first.key, label: "Doubled", type: "number" });
	assert.equal(values.getCellValue(0, 3), 40);
	const broken = createCalculatedColumn({ id: "z", name: "Ratio", expression: "=[Net]/0", type: "number" });
	const after = createCalculatedColumn({ id: "w", name: "After", expression: "=[Ratio]+1", type: "number" });
	setUp({ calculated: [broken, after] });
	state.availableColumns.push({ key: broken.key, label: "Ratio", type: "number" });
	const own = values.getCellValue(0, 2);
	assert.equal(typeof own === "string" && own.startsWith("#"), true, `a division error shows as an error: ${own}`);
	assert.equal(values.getCellValue(0, 3), own, "and the dependent shows the same error");
});

test("a calculated column that was removed shows a reference error, and a bad one a formula error", () => {
	setUp({ calculated: [doubled()] });
	state.page.columns.push({ key: "__calculated__gone", calculated: true });
	assert.equal(values.getCellValue(0, 3), "#REF!");
	const bad = { ...doubled(), id: "bad", key: "__calculated__bad", compiledExpression: undefined, references: undefined, expression: "=NOPE(" };
	setUp({ calculated: [bad] });
	assert.equal(values.getCellValue(0, 2), "#FORMULA!");
});

test("calculated columns that depend on each other in a loop show a cycle error", () => {
	const x = createCalculatedColumn({ id: "x", name: "X", expression: "=[Y]", type: "number" });
	const y = createCalculatedColumn({ id: "y", name: "Y", expression: "=[X]", type: "number" });
	setUp({ calculated: [x, y] });
	state.availableColumns.push({ key: x.key, label: "X", type: "number" }, { key: y.key, label: "Y", type: "number" });
	assert.equal(values.getCellValue(0, 2), "#CYCLE!");
	const a = { ...doubled(), id: "a", key: "__calculated__a", name: "A", expression: "=[B]" };
	const b = { ...doubled(), id: "b", key: "__calculated__b", name: "B", expression: "=[A]" };
	a.compiledExpression = "__calculated__b";
	a.references = { "[B]": { columnKey: "__calculated__b" } };
	b.compiledExpression = "__calculated__a";
	b.references = { "[A]": { columnKey: "__calculated__a" } };
	setUp({ calculated: [a, b] });
	const result = values.getCellValue(0, 2);
	assert.equal(typeof result === "string" && result.startsWith("#"), true, `a loop is an error: ${result}`);
});

test("on a table without row keys, showing, hiding or moving columns keeps a cell's edits, and older keys are moved over", async () => {
	const { queryScopeHash } = await import("./paging.js");
	setUp({ rowIds: ["offset:7", "offset:8", "offset:9"] });
	const snapshot = (columns) => fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({ sort: "net", columns, filters: [] }) });
	snapshot(["net", "other"]);
	const before = values.rowIdentity(0);
	snapshot(["net"]);
	assert.equal(values.rowIdentity(0), before, "hiding a column keeps the row's identity");
	snapshot(["other", "net"]);
	assert.equal(values.rowIdentity(0), before, "and so does moving one");
	fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({ sort: "other", columns: ["net"], filters: [] }) });
	assert.notEqual(values.rowIdentity(0), before, "sorting by another column is another view");
	// A value saved when the view also counted the columns shown is found and moved.
	snapshot(["net", "other"]);
	const older = `view:${queryScopeHash({ sort: "net", columns: ["net", "other"], filters: [] })}\u001eoffset:8${sep}other`;
	state.values[older] = 42;
	assert.deepEqual(values.valueForCell(1, 1), { found: true, value: 42 });
	assert.equal(older in state.values, false);
	assert.equal(values.formulaCellKey(1, 1) in state.values, true);
});

test("the notes list finds a note's cell, or says why it cannot", () => {
	setUp();
	state.notes = { [`b${sep}net`]: { text: "Check", owner: "Sam", status: "open" }, [`a${sep}other`]: "Plain" };
	assert.equal(values.noteForCell(1, 0), "Check", "the text, whatever the shape");
	assert.deepEqual(values.storedNoteForCell(1, 0), { text: "Check", owner: "Sam", status: "open" });
	assert.equal(values.storedNoteForCell(2, 0), null);
	assert.deepEqual(values.noteLocation(`b${sep}net`), { row: 1, column: 0 }, "a loaded row");
	assert.deepEqual(values.noteLocation(`b${sep}gone`), { reason: "Its column is not shown" });
	assert.deepEqual(values.noteLocation(`zz${sep}net`), { reason: "Its row is not loaded" });
	assert.equal(values.noteColumnLabel(`a${sep}other`), "Other");
	setUp({ rowIds: undefined });
	const view = values.rowIdentity(0).split("\u001e")[0];
	assert.deepEqual(values.noteLocation(`${view}\u001eposition:5000${sep}other`), { globalRow: 5000, column: 1 }, "a row of this view that is not loaded");
	assert.deepEqual(values.noteLocation(`${view}\u001eoffset:4999${sep}other`), { globalRow: 5000, column: 1 }, "offsets count from zero");
	assert.deepEqual(values.noteLocation(`view:other\u001eposition:5${sep}net`), { reason: "Written with another sort, filter or search" });
});

test("a formula's total says which typed values are in it", () => {
	setUp();
	state.values = { [`a${sep}net`]: 15 };
	const at = (row, expression) => {
		const formula = values.createFormulaRecord(expression);
		state.formulas = { [`${"abc"[row]}${sep}other`]: formula };
		state.formulaValueCache.clear();
		return [values.getCellValue(row, 1), values.typedTotalNote(formula)];
	};
	assert.deepEqual(at(2, "=SUM(A101:A102)"), [35, "Includes 1 typed value"]);
	assert.deepEqual(at(2, "=SUM(A102:A103)"), [50, ""], "the typed cell is not in this range");
	assert.deepEqual(at(2, "=A101*2"), [30, ""], "a single cell is no total");
});

test("a formula totalling another sheet's column says which typed values are not in it", (t) => {
	setUp();
	const table = { id: "t2", type: "connectedTable", source: "DB.S.SALES", columnLayout: { order: ["region", "net"], hidden: [] }, view: {}, values: { [`x${sep}net`]: 5, [`y${sep}net`]: 6, [`x${sep}region`]: "West" }, formulas: { [`z${sep}net`]: { expression: "=1" } } };
	const before = { worksheets: state.worksheets, activeWorksheetId: state.activeWorksheetId };
	t.after(() => {
		forgetSheetTotals();
		Object.assign(state, before);
	});
	Object.assign(state, { activeWorksheetId: "s1", worksheets: [{ id: "s1", name: "Report", objects: [] }, { id: "s2", name: "Worksheet 1", activeObjectId: "t2", objects: [table] }] });
	// Its first page, held, says that more rows follow.
	table.runtime = { page: { columns: [{ key: "region" }, { key: "net" }] }, values: table.values, formulas: table.formulas };
	table.runtime.pageSegments = [{ pageIndex: 1, page: { columns: [], rows: [{}], rowIds: ["x"], nextCursor: "more", readAs: pageReadAs(sheetQuery(table, state.worksheets), table) } }];
	const noteOf = (expression) => {
		const formula = values.createFormulaRecord(expression);
		state.formulas = { [`a${sep}other`]: formula };
		state.formulaValueCache.clear();
		values.getCellValue(0, 1);
		return values.typedTotalNote(formula);
	};
	assert.equal(noteOf("=SUM('Worksheet 1'!B:B)"), "Snowflake values: 3 typed values on Worksheet 1 not included");
	assert.equal(noteOf("=SUMIFS('Worksheet 1'!B:B,'Worksheet 1'!A:A,\"West\")"), "Snowflake values: 4 typed values on Worksheet 1 not included", "in the columns its conditions read too");
	table.runtime.values = {};
	table.runtime.formulas = {};
	assert.equal(noteOf("=SUM('Worksheet 1'!B:B)"), "");
});
