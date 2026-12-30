import test from "node:test";
import assert from "node:assert/strict";
import { answeredFrom, firstReferencedColumn, inheritedNumberFormat, inheritedPivotFormat, inheritedSheetColumnFormat } from "./formula-format.js";

const columns = [{ type: "text" }, { type: "date" }, { type: "text" }, { type: "text" }, { type: "currency" }, { type: "number" }, { type: "percent" }];

test("the first column a formula refers to", () => {
	assert.equal(firstReferencedColumn("=SUM(E:E)"), 4);
	assert.equal(firstReferencedColumn("=AVERAGE($G$2:$G$40)"), 6);
	assert.equal(firstReferencedColumn("=E2*1.1"), 4);
	assert.equal(firstReferencedColumn('=CONCAT("E2", F2)'), 5, "quoted text is not a reference");
	assert.equal(firstReferencedColumn("=Budget!B2-E2"), 4, "another sheet's cells are not this sheet's columns");
	assert.equal(firstReferencedColumn("=LOG10(100)"), -1, "a function name is not a reference");
	assert.equal(firstReferencedColumn("=1+2"), -1);
});

test("a sum of currency reads as currency, and a count as a number", () => {
	assert.equal(inheritedNumberFormat("=SUM(E:E)", columns), "currency");
	assert.equal(inheritedNumberFormat("=AVERAGE(G2:G40)", columns), "percent");
	assert.equal(inheritedNumberFormat("=MAX(E2:E9)-MIN(E2:E9)", columns), "currency");
	assert.equal(inheritedNumberFormat("=COUNT(E:E)", columns), "", "a count is a plain number");
	assert.deepEqual(["=RANK.EQ(E2, E2:E9)", "=RANK(E2, E2:E9)", "=PERCENTRANK.INC(E2:E9, E2)"].map((formula) => inheritedNumberFormat(formula, columns)), ["", "", ""], "a rank is a plain number, not money");
	assert.equal(inheritedNumberFormat("=countif(E:E, \">100\")", columns), "");
	assert.equal(inheritedNumberFormat("=SUM(F:F)", columns), "", "a number column keeps the cell's own look");
	assert.equal(inheritedNumberFormat("=A2", columns), "");
	assert.equal(inheritedNumberFormat("E2", columns), "", "not a formula");
});

test("a formula reading a pivot takes the format the pivot shows that value with", () => {
	const money = { numberFormat: "currency" };
	const share = { numberFormat: "percent", decimals: 1 };
	const pivots = { pivot: { formats: [[null, null], [null, money], [null, share]], byName: { "sum of net sales": money } }, "q4 pivot": { formats: [[null, null], [null, share]], byName: {} } };
	const lookups = { formatAt: (data, row, column) => data.formats[row - 1]?.[column] || null, valueFormat: (data, name) => data.byName[name.toLowerCase()] || null };
	const read = (expression) => inheritedPivotFormat(expression, (name) => pivots[name.toLowerCase()] || null, lookups);
	assert.deepEqual(read("=Pivot!B2"), money);
	assert.deepEqual(read("=Pivot!$B$3*2"), share);
	assert.deepEqual(read("='Q4 pivot'!B2"), share);
	assert.deepEqual(read('=GETPIVOTDATA("Sum of Net sales", Pivot!A1, "Region", A2)'), money);
	assert.deepEqual(read('=GETPIVOTDATA("Count of Rows", Pivot!A1)'), {}, "a value shown as a plain number takes no other column's format");
	assert.equal(read("=COUNT(Pivot!B2:B9)"), null, "a count is a plain number");
	assert.equal(read("=Other!B2"), null, "a sheet that is not a pivot leaves the format alone");
	assert.equal(read('="Pivot!B2"'), null, "text is not a reference");
});

test("a formula over another sheet's money column reads as money", () => {
	const sheets = { "Worksheet 1": [{ type: "text" }, { type: "date" }, { type: "text" }, { type: "number" }, { type: "currency" }, { type: "percent" }], Targets: null };
	const columnsFor = (name) => sheets[name] ?? null;
	assert.equal(inheritedSheetColumnFormat("=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, A1)", columnsFor), "currency", "the sum range comes first");
	assert.equal(inheritedSheetColumnFormat("=AVERAGEIFS('Worksheet 1'!F2:F90, 'Worksheet 1'!C2:C90, \"Central\")", columnsFor), "percent");
	assert.equal(inheritedSheetColumnFormat("=COUNTIFS('Worksheet 1'!E:E, \">0\")", columnsFor), "", "a count is a plain number");
	assert.equal(inheritedSheetColumnFormat("=SUMIFS('Worksheet 1'!D:D, 'Worksheet 1'!C:C, A1)", columnsFor), "", "a plain number column");
	assert.equal(inheritedSheetColumnFormat("=SUM(Targets!C:C)", columnsFor), "", "a sheet not yet drawn");
	assert.equal(inheritedSheetColumnFormat("=SUM(E:E)", columnsFor), "", "this sheet's columns are read elsewhere");
	assert.equal(inheritedSheetColumnFormat("=\"'Worksheet 1'!E:E\"", columnsFor), "", "text is not a reference");
	assert.equal(inheritedSheetColumnFormat("='Worksheet 1'!E3", columnsFor), "currency", "one cell of it too");
	assert.equal(inheritedSheetColumnFormat("='Worksheet 1'!$F$3*2", columnsFor), "percent");
});

test("a lookup reads as the cells it answers with, not those it searches", async () => {
	const { answeredFrom } = await import("./formula-format.js");
	assert.equal(answeredFrom("=XLOOKUP(E2, 'Q4, all'!D:D, 'Q4, all'!E:E, \"a, b\")"), "='Q4, all'!E:E");
	assert.equal(answeredFrom("=IFERROR(xlookup(A1,D:D,G:G),0)"), "=G:G");
	assert.equal(answeredFrom("=VLOOKUP(A1, 'Worksheet 1'!$C$2:$G$90, 3, FALSE)"), "='Worksheet 1'!E$2:E$90");
	assert.equal(answeredFrom("=VLOOKUP(A1,C:G,B1)"), "", "which column is not known");
	assert.equal(answeredFrom("=SUM(E:E)"), "=SUM(E:E)");
	assert.equal(inheritedNumberFormat(answeredFrom("=XLOOKUP(E2,E:E,F:F)"), columns), "", "looked up by money, answered with a count");
	assert.equal(inheritedNumberFormat(answeredFrom("=VLOOKUP(\"West\",C:G,5)"), columns), "percent");
});

test("a formula's first single-cell reference on this sheet", async () => {
	const { firstReferencedCell } = await import("./formula-format.js");
	assert.deepEqual(firstReferencedCell("=B2-C2"), { column: 1, row: 2 });
	assert.deepEqual(firstReferencedCell("=$C$12*1.1"), { column: 2, row: 12 });
	assert.deepEqual(firstReferencedCell("=Pivot!B2-D4"), { column: 3, row: 4 }, "another sheet's cell is not this sheet's");
	assert.equal(firstReferencedCell("=SUM(B2:B9)"), null, "a range is read as its column");
	assert.equal(firstReferencedCell("=B:B"), null);
	assert.equal(firstReferencedCell("=COUNT(B2)"), null, "a count is a plain number");
	assert.equal(firstReferencedCell('="B2"&C3')?.row, 3, "quoted text is not a reference");
	assert.equal(firstReferencedCell("=1+2"), null);
});

test("money over money is a ratio; over a number or a count it stays money", async () => {
	const { isMoneyFormat, isScaledCountFormat } = await import("./formula-format.js");
	assert.equal(isMoneyFormat({ numberFormat: "currency" }), true);
	assert.equal(isMoneyFormat({ numberFormat: "custom", code: '"$"#,##0.0,,"M"' }), true, "money in millions");
	assert.equal(isMoneyFormat({ numberFormat: "custom", code: '#,##0.0,,"M"' }), false, "a count in millions");
	assert.equal(isScaledCountFormat({ numberFormat: "custom", code: '#,##0.0,,"M"' }), true);
	assert.equal(isScaledCountFormat({ numberFormat: "custom", code: "#,##0.0" }), false, "a thousands separator is not a scale");
	assert.equal(isMoneyFormat({ numberFormat: "number" }), false);
});

test("a total of cells starts from its range's first cell", async () => {
	const { firstReferencedRangeStart } = await import("./formula-format.js");
	assert.deepEqual(firstReferencedRangeStart("=SUM(A1:A9)"), { column: 0, row: 1 });
	assert.deepEqual(firstReferencedRangeStart("=AVERAGE($B$2:$B$40)"), { column: 1, row: 2 });
	assert.equal(firstReferencedRangeStart("=COUNT(A1:A9)"), null, "a count is a plain number");
	assert.equal(firstReferencedRangeStart("=SUM(E:E)"), null, "a whole column reads as its column");
	assert.equal(firstReferencedRangeStart("=B2+SUM(A1:A9)"), null, "it starts with a single cell");
	assert.equal(firstReferencedRangeStart("=SUM(Targets!C2:C9)"), null, "another sheet's range is not this sheet's");
});

test("one XLOOKUP returning several columns is one formula a column", async () => {
	const { oneColumnEach } = await import("./formula-format.js");
	assert.deepEqual(oneColumnEach("=XLOOKUP(A2, 'Worksheet 1'!A:A, 'Worksheet 1'!C:E, \"a,b\")"), ["C", "D", "E"].map((letter) => `=XLOOKUP(A2, 'Worksheet 1'!A:A, 'Worksheet 1'!${letter}:${letter}, "a,b")`));
	assert.deepEqual(oneColumnEach("=XLOOKUP(A2, A$1:A$9, $B$1:$C$9)"), ["=XLOOKUP(A2, A$1:A$9, $B$1:$B$9)", "=XLOOKUP(A2, A$1:A$9, $C$1:$C$9)"]);
	for (const other of ["=XLOOKUP(A2, A:A, B:B)", "=SUM(XLOOKUP(A2, A:A, B:C))", "=XLOOKUP(A2, A:A, B:C)+1", "=1"]) assert.equal(oneColumnEach(other), null, other);
});

test("a SUMPRODUCT takes its format from what it adds up, not from its conditions", async () => {
	const { answeredFrom, inheritedSheetColumnFormat } = await import("./formula-format.js");
	const columns = () => [{ type: "text" }, { type: "currency" }];
	for (const formula of ['=SUMPRODUCT((Orders!A:A="West")*Orders!B:B)', '=SUMPRODUCT(--(Orders!A:A="West"), Orders!B:B)']) assert.equal(inheritedSheetColumnFormat(answeredFrom(formula), columns), "currency", formula);
	assert.equal(inheritedSheetColumnFormat(answeredFrom('=SUMPRODUCT(--(Orders!A:A="West"))'), columns), "");
});

test("SUMIF and AVERAGEIF read as the range they add up", () => {
	assert.equal(answeredFrom("=SUMIF('Worksheet 1'!C:C,\"West\",'Worksheet 1'!E:E)"), "='Worksheet 1'!E:E");
	assert.equal(answeredFrom("=AVERAGEIF(E:E,\">5\")"), "=AVERAGEIF(E:E,\">5\")");
});

test("a formula over a range of pivot cells takes the format of its first figure", () => {
	const money = { numberFormat: "currency" };
	const read = { formatAt: (data, row, column) => (row >= 2 && column === 2 ? money : null), valueFormat: () => null };
	for (const formula of ["=MAX(Pivot!C2:C7)", "=SUM(Pivot!C1:C7)", "=Pivot!C3"]) {
		assert.equal(inheritedPivotFormat(formula, () => ({}), read), money, formula);
	}
	assert.equal(inheritedPivotFormat("=COUNT(Pivot!C2:C7)", () => ({}), read), null);
});

test("a pivot sheet's columns are what the pivot shows, never its source table's", async () => {
	const { pivotColumnTypes } = await import("./pivot-values.js");
	const money = { numberFormat: "currency" };
	const share = { numberFormat: "percent" };
	assert.deepEqual(pivotColumnTypes({ formats: [[null, null, null, null], [null, money, null, share], [null, money, null, share]] }).map((column) => column.type), ["number", "currency", "number", "percent"]);
	assert.equal(pivotColumnTypes(null), null, "a pivot not drawn yet");
	const columnsFor = () => pivotColumnTypes({ formats: [[null, null, null], [null, money, null]] });
	assert.equal(inheritedSheetColumnFormat("='Pivot'!C2", columnsFor), "", "a count");
	assert.equal(inheritedSheetColumnFormat("=SUM('Pivot'!B:B)", columnsFor), "currency");
});

test("a median of what an IF keeps reads as those values do", async () => {
	const { answeredFrom } = await import("./formula-format.js");
	assert.equal(inheritedNumberFormat(answeredFrom('=MEDIAN(IF(C2:C9="West", E2:E9))'), columns), "currency");
	assert.equal(inheritedNumberFormat(answeredFrom("=PERCENTILE.INC(IF(C:C=A1,E:E),0.9)"), columns), "currency");
});
