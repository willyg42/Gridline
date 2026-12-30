import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";
import { dropDependents, dropElsewhere } from "./formula-cache.js";

const block = (top, bottom = top, left = 0, right = left) => ({ top, bottom, left, right });
const at = (row, column) => ({ row, column });

test("an edit drops what read its cells, what read that in turn, and nothing else", () => {
	const cache = new Map([
		["range", { values: [], reads: [block(0, 99)], elsewhere: false }],
		["reads the range", { at: at(0, 5), reads: [block(0, 99)] }],
		["reads another cell", { at: at(1, 5), reads: [block(4, 4, 2)] }],
		["reads the reader", { at: at(2, 5), reads: [block(0, 0, 5)] }],
		["reads the edited cell's row, another column", { at: at(3, 5), reads: [block(50, 50, 1)] }],
	]);
	dropDependents(cache, [at(50, 0)]);
	assert.deepEqual([...cache.keys()], ["reads another cell", "reads the edited cell's row, another column"]);
	dropDependents(cache, [at(1, 5)]);
	assert.deepEqual([...cache.keys()], ["reads the edited cell's row, another column"], "an edited formula is itself worked out again");
	cache.set("a total elsewhere", { at: at(9, 9), reads: [], elsewhere: true });
	dropElsewhere(cache);
	assert.equal(cache.size, 1);
});

const [{ state }, values, { commitEditAction, undoEdit }, { blankSheetPage }, { actions }] = await loadBrowserModules(["./state.js", "./cell-values.js", "./cell-edits.js", "./blank-sheet-model.js", "./actions.js"]);
const key = (reference) => `sheet:${reference.match(/\d+/)[0]}\u001f${reference.match(/[A-Z]+/)[0]}`;

function sheetOf(t, cells) {
	const saved = { ...state };
	Object.assign(state, { source: "gridline:sheet", worksheets: [{ id: "S", name: "S", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "gridline:sheet" }] }], activeWorksheetId: "S", page: blankSheetPage(), values: {}, formulas: {}, formats: {}, notes: {}, names: [], filters: [], calculatedColumns: [], pivotResult: null, search: "", editUndo: [], editRedo: [], formulaValueCache: new Map() });
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	fakeActions({ globalRowNumber: (row) => row + 1, createQuerySnapshot: () => ({ source: state.source, sort: "", filters: [], columns: [], calculatedColumns: [] }), render: () => values.renewFormulaValues() });
	const grow = actions.growBlankSheet;
	actions.growBlankSheet = () => {};
	t.after(() => { actions.growBlankSheet = grow; for (const name of Object.keys(state)) if (!(name in saved)) delete state[name]; Object.assign(state, saved); });
	for (const [reference, value] of Object.entries(cells)) {
		if (String(value).startsWith("=")) state.formulas[key(reference)] = values.createFormulaRecord(value);
		else state.values[key(reference)] = value;
	}
	const read = (reference) => values.getCellValue(Number(reference.match(/\d+/)[0]) - 1, reference.charCodeAt(0) - 65);
	const edit = (reference, value) => {
		const formula = String(value).startsWith("=");
		commitEditAction("Edit", [{ key: key(reference), previous: values.overlayForCell(Number(reference.match(/\d+/)[0]) - 1, reference.charCodeAt(0) - 65), next: formula ? { kind: "formula", value: values.createFormulaRecord(value) } : { kind: "value", value } }]);
		values.renewFormulaValues();
	};
	values.renewFormulaValues();
	return { read, edit };
}

test("an edit works out again only the formulas that depend on it", (t) => {
	const cells = { D1: "=SUM(C1:C200)" };
	for (let row = 1; row <= 200; row += 1) Object.assign(cells, { [`A${row}`]: `k${row}`, [`B${row}`]: row, [`C${row}`]: `=XLOOKUP(A${row},$A$1:$A$200,$B$1:$B$200)` });
	const { read, edit } = sheetOf(t, cells);
	assert.equal(read("D1"), 20100);
	const kept = () => [...state.formulaValueCache].filter(([, entry]) => entry.at).length;
	assert.equal(kept(), 201);
	edit("F9", 5);
	assert.equal(kept(), 201, "nothing reads F9");
	edit("B7", 1007);
	assert.equal(kept(), 0, "every lookup reads the column of results");
	assert.equal(read("D1"), 21100);
	edit("C3", 0);
	assert.equal(kept(), 199, "the total and that cell");
	assert.equal(read("D1"), 21097);
	undoEdit();
	assert.equal(read("D1"), 21100, "and undone");
	edit("D1", "=SUM(C1:C2)");
	assert.equal(read("D1"), 3);
});

test("a cycle is found whichever cell is worked out first, and gone once broken", (t) => {
	const { read, edit } = sheetOf(t, { A1: "=B1+1", B1: "=SUM(C1:C120)", C5: "=A1", D1: "=A1*2" });
	assert.equal(read("D1"), "#CYCLE!");
	for (const cell of ["A1", "B1"]) assert.equal(read(cell), "#CYCLE!", cell);
	edit("C5", 3);
	assert.deepEqual(["A1", "B1", "D1"].map(read), [4, 3, 8]);
});
