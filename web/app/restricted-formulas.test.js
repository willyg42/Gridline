import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ formulasReading, formulasReadingText }, values, { state }, guard, { elements }, { errorHint }, { forgetSheetCells }] = await loadBrowserModules(["./restricted-formulas.js", "./cell-values.js", "./state.js", "./scan-guard.js", "./elements.js", "./error-hints.js", "./sheet-cells.js"]);
const sep = "\u001f";
const source = "DB.S.PAY";

function workbook(t, restricted = []) {
	const kept = { ...state };
	t.after(() => { forgetSheetCells(); Object.assign(state, kept); });
	const columns = [{ key: "name", label: "Name", type: "text" }, { key: "pay", label: "Pay", type: "currency" }];
	const shown = columns.filter((column) => !restricted.includes(column.key));
	const layout = { order: ["name", "pay"], hidden: [...restricted], ...(restricted.length ? { restricted } : {}) };
	const report = { id: "r", name: "Report", activeObjectId: "rt", objects: [{ id: "rt", type: "connectedTable", source: "gridline:sheet", values: {}, formulas: {
		[`sheet:10${sep}B`]: { expression: "=SUM('People'!B:B)", sheetColumns: { people: { B: "pay" } } },
		[`sheet:2${sep}B`]: "=People!B3",
		[`sheet:3${sep}C`]: { expression: "=People!A3" },
	} }] };
	const people = { id: "p", name: "People", activeObjectId: "pt", objects: [{ id: "pt", type: "connectedTable", source, columnLayout: layout, view: {}, values: {}, formulas: {} }] };
	Object.assign(state, {
		worksheets: [people, report], activeWorksheetId: "p", source, columnLayout: layout, availableColumns: columns, calculatedColumns: [], names: [], pivotResult: null,
		page: { columns: shown, rows: [{ name: "Ann", pay: 1 }], rowIds: ["k1"] }, pageRowNumbers: [1], pageSegments: [], values: {}, formulaValueCache: new Map(),
		formulas: { [`k1${sep}name`]: { expression: "=B1*2", columns: { B: "pay" } }, [`view:x\u001eoffset:4${sep}name`]: { expression: "=B5", columns: { B: "pay" } } },
	});
}

// steward (round 33): cells on other sheets turned to #REF! without a word.
test("the formulas that read a column are listed by sheet, with their cells", (t) => {
	workbook(t);
	const found = formulasReading(source, "pay");
	assert.deepEqual(found, [{ sheet: "People", cells: ["A5"], other: 1 }, { sheet: "Report", cells: ["B2", "B10"], other: 0 }]);
	assert.equal(formulasReadingText(found)[1], "2 formulas on Report (B2, B10) read it and become #REF! until the restriction is lifted and the column shown again.");
	assert.match(formulasReadingText([{ sheet: "Report", cells: ["A1", "A2", "A3", "A4", "A5", "A6"], other: 2 }])[0], /^8 formulas on Report \(A1, A2, A3, A4, A5 and 3 more\)/);
	assert.deepEqual(formulasReading("DB.S.OTHER", "pay"), [], "another table's column of the same name");
});

// steward (round 34): a formula over a copy of pay kept its figure, unsaid.
test("a formula that reads a column built from the restricted one is named, and says so", (t) => {
	workbook(t, ["pay"]);
	const twice = { key: "copy", name: "Pay copy", calculated: true, dependencies: ["pay"] };
	Object.assign(state, { calculatedColumns: [twice], page: { ...state.page, columns: [state.page.columns[0], { key: "copy", label: "Pay copy", type: "number" }] } });
	const formula = { expression: "=SUM(B:B)", columns: { B: "copy" } };
	state.formulas = { [`k1${sep}name`]: formula };
	assert.deepEqual(formulasReadingText(formulasReading(source, "copy"), "Pay copy")[0], "1 formula on People reads Pay copy, built from it, and keeps showing what it does now.");
	assert.equal(values.restrictedUseNote(formula), "Reads Pay copy, built from Pay, restricted");
	assert.equal(values.restrictedUseNote({ expression: "=A1", columns: { A: "name" } }), "");
	delete state.columnLayout.restricted;
	assert.equal(values.restrictedUseNote(formula), "");
});

test("a formula that points at a restricted column says so, and how it comes back", (t) => {
	workbook(t, ["pay"]);
	assert.deepEqual(formulasReading(source, "pay"), [], "it is #REF! already");
	const formula = { expression: "=B1*2", columns: { B: "pay" }, missing: true };
	assert.equal(errorHint("#REF!", null, values.errorReason("#REF!", formula)), "#REF!: this formula points at Pay (written B), which is restricted. Lift the restriction in the Columns panel of a sheet of that table and show the column again, and the formula comes back as it was.");
	delete state.columnLayout.restricted;
	assert.match(errorHint("#REF!", null, values.errorReason("#REF!", formula)), /which is hidden\. Show the column again/);
});

test("a question that opens by itself waits until the cell being typed is finished", async (t) => {
	const { showModal } = elements.scanDialog;
	const active = document.activeElement;
	const editing = state.formulaEditing;
	t.after(() => { elements.scanDialog.showModal = showModal; document.activeElement = active; state.formulaEditing = editing; });
	elements.scanDialogConfirm.focus ||= () => {};
	let opened = 0;
	elements.scanDialog.showModal = () => { opened += 1; };
	document.activeElement = elements.formula;
	state.formulaEditing = true;
	guard.askWhenIdle({ title: "Read the whole table?", text: "", confirm: "Continue", what: "x" });
	await new Promise((resolve) => { setTimeout(resolve, 150); });
	assert.equal(opened, 0, "not while a formula is being typed");
	state.formulaEditing = false;
	await new Promise((resolve) => { setTimeout(resolve, 150); });
	assert.equal(opened, 1, "and then it is asked");
});
