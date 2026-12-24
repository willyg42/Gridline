import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ boundedSheetExpression, calculatedColumnSpec, calculatedColumnSpecs, rangeKey, sheetRangeProblem, sheetRangesIn }] = await loadBrowserModules(["./calculated-specs.js"]);

const key = (row, letter) => `sheet:${row}\u001f${letter}`;
const quotas = { id: "q", name: "Quotas", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "gridline:sheet", values: { [key(2, "A")]: "Avery", [key(3, "A")]: "Blake", [key(2, "B")]: 120000, [key(3, "B")]: 95000 }, formulas: {} }] };
const data = { id: "d", name: "Data", activeObjectId: "u", objects: [{ id: "u", type: "connectedTable", source: "DEMO.PUBLIC.T", values: {}, formulas: {} }] };

test("the sheet ranges of a formula are found outside text and column names", () => {
	assert.deepEqual(sheetRangesIn(`=XLOOKUP([Rep], Quotas!$A$2:A3, 'Q4 targets'!B2:B3) & "x!A1:A2" & [a!A1:A2]`).map((range) => range.key), ["quotas!A2:A3", "q4 targets!B2:B3"]);
	assert.equal(rangeKey("It's", "$b$2", "c9"), "it's!B2:C9");
});

test("a calculated column sends the values of the blank-sheet ranges it reads", () => {
	const column = { key: "__calculated__q", name: "Quota", expression: "=XLOOKUP([Rep], Quotas!A2:A3, Quotas!B2:B3, 0)", type: "currency", width: 160 };
	assert.deepEqual(calculatedColumnSpec(column, [quotas]), {
		key: "__calculated__q", name: "Quota", expression: column.expression, type: "currency",
		ranges: { "quotas!A2:A3": ["Avery", "Blake"], "quotas!B2:B3": [120000, 95000] },
	});
	const plainColumn = { key: "__calculated__n", name: "N", expression: "=[A]+1", type: "number" };
	assert.deepEqual(calculatedColumnSpecs([plainColumn], [quotas]), [{ key: "__calculated__n", name: "N", expression: "=[A]+1", type: "number" }]);
});

test("a range that cannot be sent says why", () => {
	assert.equal(sheetRangeProblem("=XLOOKUP([Rep], Budget!A1:A2, Budget!B1:B2)", [quotas]), "There is no worksheet named Budget");
	assert.match(sheetRangeProblem("=XLOOKUP([Rep], Data!A1:A2, Data!B1:B2)", [quotas, data]), /shows a table/);
	assert.match(sheetRangeProblem("=XLOOKUP([Rep], Quotas!A1:B600, Quotas!B1:B2)", [quotas]), /more than 1,000 cells/);
	assert.equal(sheetRangeProblem("=XLOOKUP([Rep], Quotas!A2:A3, Quotas!B2:B3)", [quotas]), "");
});

test("whole columns of a blank sheet are sent as the rows in use", () => {
	const column = { key: "__calculated__q", name: "Quota", expression: "=XLOOKUP([Region], Quotas!A:A, Quotas!$B:$B)", type: "currency" };
	assert.equal(boundedSheetExpression(column.expression, [quotas]), "=XLOOKUP([Region], Quotas!A1:A3, Quotas!B1:B3)");
	assert.deepEqual(calculatedColumnSpec(column, [quotas]).ranges, { "quotas!A1:A3": ["", "Avery", "Blake"], "quotas!B1:B3": ["", 120000, 95000] });
	assert.equal(sheetRangeProblem(column.expression, [quotas]), "");
	assert.equal(sheetRangeProblem("=XLOOKUP([Region], Budget!A:A, Budget!B:B)", [quotas]), "There is no worksheet named Budget");
	assert.match(sheetRangeProblem("=XLOOKUP([Region], Data!A:A, Data!B:B)", [quotas, data]), /shows a table/);
	assert.equal(boundedSheetExpression(`="Quotas!A:A" & [Quotas!A:A]`, [quotas]), `="Quotas!A:A" & [Quotas!A:A]`, "text and column names are left alone");
});

test("whole columns read together end at the same row, even with a total below one of them", () => {
	const table = quotas.objects[0];
	const withTotal = { ...quotas, objects: [{ ...table, values: { ...table.values, [key(5, "A")]: "" }, formulas: { [key(5, "A")]: "=SUM(B:B)" } }] };
	const column = { key: "__calculated__q", name: "Quota", expression: "=XLOOKUP([Region], Quotas!A:A, Quotas!B:B, 0)", type: "currency" };
	assert.equal(boundedSheetExpression(column.expression, [withTotal]), "=XLOOKUP([Region], Quotas!A1:A5, Quotas!B1:B5, 0)");
	const ranges = calculatedColumnSpec(column, [withTotal]).ranges;
	assert.equal(ranges["quotas!A1:A5"].length, ranges["quotas!B1:B5"].length, "the keys and results pair row for row");
});
