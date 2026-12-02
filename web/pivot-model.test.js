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
