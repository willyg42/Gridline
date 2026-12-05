const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregateKey, buildPivotMatrix } = require("./pivot-model.js");

test("builds a row hierarchy and bounded pivot matrix with totals", () => {
	const measures = [{ function: "count", column: "" }, { function: "sum", column: "sales" }];
	const countKey = aggregateKey(measures[0]);
	const sumKey = aggregateKey(measures[1]);
	const result = {
		leaf: { rows: [
			{ region: "Central", market: "A", status: "Open", [countKey]: 2, [sumKey]: 20 },
			{ region: "Central", market: "A", status: "Closed", [countKey]: 1, [sumKey]: 8 },
		] },
		rowTotals: { rows: [{ region: "Central", market: "A", [countKey]: 3, [sumKey]: 28 }] },
		columnTotals: { rows: [{ status: "Open", [countKey]: 2, [sumKey]: 20 }, { status: "Closed", [countKey]: 1, [sumKey]: 8 }] },
		grandTotal: { rows: [{ [countKey]: 3, [sumKey]: 28 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["region", "market"], columns: ["status"], measures });
	assert.equal(matrix.rows[0].label, "Central");
	assert.equal(matrix.rows[0].children[0].label, "A");
	assert.equal(matrix.columns.length, 2);
	const rowKey = matrix.rows[0].children[0].key;
	assert.equal(matrix.cells.get(`${rowKey}\u001f${matrix.columns[0].key}`)[sumKey], 20);
	assert.equal(matrix.rowTotals.get(rowKey)[countKey], 3);
	assert.equal(matrix.grandTotal[sumKey], 28);
});

test("preserves server-ranked row totals and column totals when no leaf cells match", () => {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const result = {
		leaf: { rows: [] },
		rowTotals: { rows: [{ region: "West", [key]: 30 }, { region: "Central", [key]: 20 }] },
		columnTotals: { rows: [{ status: "Open", [key]: 50 }] },
		grandTotal: { rows: [{ [key]: 50 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["region"], columns: ["status"], measures: [measure] });
	assert.deepEqual(matrix.rows.map((row) => row.label), ["West", "Central"]);
	assert.equal(matrix.columns[0].label, "Open");
});

test("a pivot with only rows has one column of totals, and one with only columns has one row of totals", () => {
	const measure = { function: "count", column: "" };
	const key = "__aggregate__count__rows";
	const rowsOnly = buildPivotMatrix({
		leaf: { rows: [{ region: "East", [key]: 5 }, { region: "West", [key]: 7 }] },
		rowTotals: { rows: [{ region: "East", [key]: 5 }, { region: "West", [key]: 7 }] },
		columnTotals: { rows: [{ [key]: 12 }] }, grandTotal: { rows: [{ [key]: 12 }] },
	}, { rows: ["region"], columns: [], measures: [measure] });
	assert.deepEqual(rowsOnly.rows.map((row) => row.label), ["East", "West"]);
	assert.equal(rowsOnly.columns.length, 1);
	assert.equal(rowsOnly.columns[0].label, "Total");
	assert.equal(rowsOnly.grandTotal[key], 12);
	const columnsOnly = buildPivotMatrix({
		leaf: { rows: [{ status: "Strong", [key]: 7 }, { status: "Watch", [key]: 3 }] },
		rowTotals: { rows: [{ [key]: 10 }] },
		columnTotals: { rows: [{ status: "Strong", [key]: 7 }, { status: "Watch", [key]: 3 }] }, grandTotal: { rows: [{ [key]: 10 }] },
	}, { rows: [], columns: ["status"], measures: [measure] });
	assert.equal(columnsOnly.rows.length, 1);
	assert.equal(columnsOnly.rows[0].label, "Total");
	assert.deepEqual(columnsOnly.columns.map((column) => column.label), ["Strong", "Watch"]);
	assert.equal(columnsOnly.cells.get(`[]\u001f["Strong"]`)[key], 7);
	assert.equal(columnsOnly.rowTotals.get("[]")[key], 10);
});

test("outer rows roll up their children, except averages and truncated results", () => {
	const measures = [{ function: "sum", column: "sales" }, { function: "max", column: "sales" }, { function: "average", column: "sales" }, { function: "count", column: "" }];
	const [sum, max, average, count] = measures.map(aggregateKey);
	const rowTotals = { rows: [
		{ region: "East", market: "A", [sum]: 10, [max]: 6, [average]: 5, [count]: 2 },
		{ region: "East", market: "B", [sum]: 30, [max]: 20, [average]: 15, [count]: 2 },
		{ region: "West", market: "C", [sum]: 7, [max]: 7, [average]: 7, [count]: 1 },
	] };
	const result = { leaf: { rows: [], truncated: false }, rowTotals, columnTotals: { rows: [] }, grandTotal: { rows: [] } };
	const matrix = buildPivotMatrix(result, { rows: ["region", "market"], columns: [], measures });
	const east = matrix.rows[0];
	assert.deepEqual(matrix.parentTotals.get(east.key), { [sum]: 40, [max]: 20, [count]: 4 }, "no average, which cannot be rebuilt");
	assert.equal(matrix.parentTotals.get(matrix.rows[1].key)[sum], 7);
	assert.equal(matrix.parentTotals.has(east.children[0].key), false, "leaf rows use their own totals");
	const cut = buildPivotMatrix({ ...result, leaf: { rows: [], truncated: true } }, { rows: ["region", "market"], columns: [], measures });
	assert.equal(cut.parentTotals.size, 0, "a cut-short result would add up wrong");
});

test("a value can be shown as a share of the grand, row or column total", () => {
	const { showAsFraction } = require("./pivot-model.js");
	const totals = { grand: 200, row: 50, column: 100 };
	assert.equal(showAsFraction("percentOfGrand", 20, totals), 0.1);
	assert.equal(showAsFraction("percentOfRow", 25, totals), 0.5);
	assert.equal(showAsFraction("percentOfColumn", 25, totals), 0.25);
	assert.equal(showAsFraction("percentOfRow", 5, { ...totals, row: 0 }), null, "no share of a zero total");
	assert.equal(showAsFraction("percentOfGrand", 5, {}), null, "no share without a total");
	assert.equal(showAsFraction("normal", 5, totals), null);
});

test("rows sort by label at every level, with Blank last, or keep the server order", () => {
	const { sortRowNodes } = require("./pivot-model.js");
	const node = (label, children = []) => ({ key: label, label, children });
	const tree = [node("b", [node("y"), node("x")]), node("Blank"), node("a"), node("10"), node("9")];
	assert.deepEqual(sortRowNodes(tree, "asc").map((n) => n.label), ["9", "10", "a", "b", "Blank"]);
	assert.deepEqual(sortRowNodes(tree, "desc").map((n) => n.label), ["b", "a", "10", "9", "Blank"]);
	assert.deepEqual(sortRowNodes(tree, "asc").find((n) => n.label === "b").children.map((n) => n.label), ["x", "y"]);
	assert.equal(sortRowNodes(tree, ""), tree);
	assert.equal(tree[0].label, "b", "the input is left alone");
});
