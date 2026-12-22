import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, values, trace] = await loadBrowserModules(["./state.js", "./cell-values.js", "./trace.js"]);
const sep = "\u001f";

// Three rows, numbered 101 to 103, of Net (A), Other (B) and Total (C).
function setUp() {
	const rendered = [];
	fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({}), render: () => rendered.push(1) });
	state.availableColumns = [];
	state.calculatedColumns = [];
	state.pivotResult = null;
	state.page = {
		columns: [{ key: "net", label: "Net" }, { key: "other", label: "Other" }, { key: "total", label: "Total" }],
		rows: [{ net: 10, other: 1, total: 0 }, { net: 20, other: 2, total: 0 }, { net: 30, other: 3, total: 0 }],
		rowIds: ["a", "b", "c"],
	};
	state.pageRowNumbers = [101, 102, 103];
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.names = [];
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	return rendered;
}

const put = (row, column, expression) => {
	state.formulas[`${["a", "b", "c"][row]}${sep}${["net", "other", "total"][column]}`] = values.createFormulaRecord(expression);
};

test("precedents are the loaded cells a formula reads directly, not what those cells read", () => {
	setUp();
	put(0, 2, "=A101+B101");
	put(1, 2, "=C101*2+A102");
	assert.deepEqual(trace.precedentsOf(1, 2), { cells: [{ row: 0, column: 2 }, { row: 1, column: 0 }], columns: [], unloaded: false });
	assert.equal(trace.precedentsOf(0, 0), null, "a cell without a formula has none");
});

test("a whole column is one precedent, and a row not loaded is noted", () => {
	setUp();
	put(2, 2, "=SUM(A:A) + B999");
	const reads = trace.precedentsOf(2, 2);
	assert.deepEqual(reads.columns, [0]);
	assert.equal(reads.cells.some((cell) => cell.column === 0), false);
	assert.equal(reads.unloaded, true);
});

test("dependents are the formulas that read a cell, directly or through a whole column", () => {
	setUp();
	put(0, 2, "=A101+B101");
	put(1, 2, "=C101*2");
	put(2, 2, "=SUM(B:B)");
	assert.deepEqual(trace.dependentsOf(0, 0).cells, [{ row: 0, column: 2 }]);
	assert.deepEqual(trace.dependentsOf(0, 1).cells, [{ row: 0, column: 2 }, { row: 2, column: 2 }]);
	assert.deepEqual(trace.dependentsOf(0, 2), { cells: [{ row: 1, column: 2 }], stopped: false });
});

test("a shown trace marks its cells until it is removed", () => {
	const rendered = setUp();
	put(1, 2, "=A101+B102");
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	trace.showTrace("precedents");
	assert.equal(trace.tracing(), true);
	assert.deepEqual(trace.traceClasses(0, 0), ["trace-precedent"]);
	assert.deepEqual(trace.traceClasses(1, 1), ["trace-precedent"]);
	assert.deepEqual(trace.traceClasses(1, 2), ["trace-source"]);
	assert.deepEqual(trace.traceClasses(2, 0), []);
	assert.equal(trace.removeTrace(), true);
	assert.deepEqual(trace.traceClasses(0, 0), []);
	assert.equal(rendered.length, 2);
});

test("an error, a cycle or a pending total does not cut the precedents short", () => {
	setUp();
	state.page.rows[1].other = 0;
	put(2, 2, "=A101/B102+A103");
	assert.deepEqual(trace.precedentsOf(2, 2).cells, [{ row: 0, column: 0 }, { row: 1, column: 1 }, { row: 2, column: 0 }]);
	put(2, 2, "=C103+A101");
	assert.deepEqual(trace.precedentsOf(2, 2).cells, [{ row: 0, column: 0 }], "the cell itself is left out, the rest kept");
});

test("text and names that look like references are not cells or missing rows", () => {
	setUp();
	put(0, 2, '=A101&"XY12"');
	assert.deepEqual(trace.precedentsOf(0, 2), { cells: [{ row: 0, column: 0 }], columns: [], unloaded: false });
	state.names = [{ name: "Rate", reference: "B102" }];
	put(1, 2, "=A102*Rate");
	assert.deepEqual(trace.precedentsOf(1, 2).cells, [{ row: 1, column: 0 }, { row: 1, column: 1 }]);
	put(2, 2, "=LET(x, A103, x*2)");
	assert.deepEqual(trace.precedentsOf(2, 2).cells, [{ row: 2, column: 0 }]);
});

test("a reference pinned to a row follows it after a sort, and so does a shown trace", () => {
	setUp();
	put(0, 2, "=A103");
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 2, focusRow: 0, focusColumn: 2 };
	trace.showTrace("precedents");
	// Sorted: row c is now first and row a last.
	state.page.rows.reverse();
	state.page.rowIds = ["c", "b", "a"];
	assert.deepEqual(trace.precedentsOf(2, 2).cells, [{ row: 0, column: 0 }]);
	assert.deepEqual(trace.traceClasses(0, 0), ["trace-precedent"]);
	assert.deepEqual(trace.traceClasses(2, 2), ["trace-source"]);
	assert.deepEqual(trace.traceClasses(2, 0), []);
});

test("another worksheet or an edit takes a shown trace away", () => {
	setUp();
	put(1, 2, "=A101");
	state.selection = { mode: "cells", anchorRow: 1, anchorColumn: 2, focusRow: 1, focusColumn: 2 };
	trace.showTrace("precedents");
	const own = state.formulas;
	state.formulas = {};
	assert.equal(trace.tracing(), false, "another worksheet's formulas");
	assert.deepEqual(trace.traceClasses(0, 0), []);
	state.formulas = own;
	assert.equal(trace.tracing(), true);
	trace.forgetTrace();
	assert.equal(trace.tracing(), false);
});

test("Ctrl+] over a 2,000-row running total is quick, and stops at its limit", () => {
	setUp();
	const count = 2000;
	state.page.rows = Array.from({ length: count }, (_, index) => ({ net: index, other: 1, total: 0 }));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	state.pageRowNumbers = state.page.rows.map((_, index) => 101 + index);
	for (let index = 1; index < count; index += 1) state.formulas[`r${index}${sep}total`] = values.createFormulaRecord(`=C${100 + index}+B${101 + index}`);
	const started = Date.now();
	const found = trace.dependentsOf(0, 2);
	assert.deepEqual(found, { cells: [{ row: 1, column: 2 }], stopped: false });
	assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
	assert.equal(trace.dependentsOf(0, 2, 10).stopped, true);
});

test("a range running past the loaded rows traces its loaded cells and notes the rest", () => {
	setUp();
	put(0, 2, "=SUM(A101:A9999)");
	assert.deepEqual(trace.precedentsOf(0, 2), { cells: [{ row: 0, column: 0 }, { row: 1, column: 0 }, { row: 2, column: 0 }], columns: [], unloaded: true });
});

test("Ctrl+] over a 2,000-row running total on a table without row keys is quick too", () => {
	setUp();
	const count = 2000;
	state.page.rows = Array.from({ length: count }, (_, index) => ({ net: index, other: 1, total: 0 }));
	delete state.page.rowIds;
	state.pageRowNumbers = state.page.rows.map((_, index) => 101 + index);
	for (let index = 1; index < count; index += 1) {
		state.formulas[values.formulaCellKey(index, 2)] = values.createFormulaRecord(`=C${100 + index}+B${101 + index}`);
	}
	const started = Date.now();
	assert.deepEqual(trace.dependentsOf(0, 2), { cells: [{ row: 1, column: 2 }], stopped: false });
	assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});
