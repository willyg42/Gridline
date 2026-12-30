import test from "node:test";
import assert from "node:assert/strict";
import { isColumnTotal, onWorksheet, ownExamples, readsByLetter, wholeColumnsAsNames } from "./column-total.js";

const columns = [{ key: "order_id", label: "Order ID", type: "text" }, { key: "region", label: "Region", type: "text" }, { key: "net_sales", label: "Net sales", type: "currency" }, { key: "transactions", label: "Transactions", type: "number" }];

test("a whole column typed by letter is written as its name where a calculated column reads one", () => {
	const named = (expression) => wholeColumnsAsNames(expression, columns).expression;
	assert.equal(named("=SUM(C:C)"), "=SUM([Net sales])");
	assert.equal(named('=[Net sales]/SUMIF($B:$B, "C:C", c:c)'), '=[Net sales]/SUMIF([Region], "C:C", [Net sales])', "text is left alone");
	assert.equal(named("=MAX(C:C)"), "=MAX(C:C)", "MAX of a name is this row's own value, not the column's largest");
	assert.equal(named("=SUM(C:D)+SUM(Z:Z)+SUM('Other'!C:C)"), "=SUM(C:D)+SUM(Z:Z)+SUM('Other'!C:C)");
	assert.deepEqual(wholeColumnsAsNames("=RANK(C2,C:C)", columns).changed, [{ reference: "C:C", label: "Net sales", key: "net_sales" }]);
});

test("one figure for a whole column is told from a value for each row", () => {
	for (const total of ["=SUM(E:E)", "=SUM([Net sales])", "=SUM(E2:E90)", '=SUMIF(C:C,"West",E:E)/COUNT(E:E)', "=MAX(E:E)", "=ROUND(AVERAGE([Net sales]),2)", '=SUMIFS(E:E,C:C,"West")']) assert.equal(isColumnTotal(total), true, total);
	assert.deepEqual(["=MAX(E:E)", "=SUM([Net sales])", "=SUM('Other'!E:E)"].map(readsByLetter), [true, false, false]);
	for (const row of ["=[Net sales]/SUM([Net sales])", "=E2/SUM(E:E)", "=RANK([Net sales])", "=MAX([Net sales],1)", "=WITHIN(SUM([Net sales]),[Region])", '=SUMIF(C:C,C2,E:E)', "=1+2", '="SUM(E:E)"', "SUM(E:E)", "=LOG10([Net sales])"]) assert.equal(isColumnTotal(row), false, row);
});

test("a formula goes to another sheet pointing at the one it was typed on", () => {
	const moved = (expression, name = "Worksheet 1") => onWorksheet(expression, name, columns);
	assert.equal(moved("=SUM(E:E)"), "=SUM('Worksheet 1'!E:E)");
	assert.equal(moved("=SUM(E2:$E$9)*2", "Bo's data"), "=SUM('Bo''s data'!E2:$E$9)*2");
	assert.equal(moved('=SUMIFS(E:E,C:C,"C:C")-LOG10(E2)+Quotas!B2'), "=SUMIFS('Worksheet 1'!E:E,'Worksheet 1'!C:C,\"C:C\")-LOG10('Worksheet 1'!E2)+Quotas!B2");
	assert.equal(moved("=SUM([net sales])"), "=SUM('Worksheet 1'!C:C)");
	assert.equal(moved("=SUM([Pay])"), "", "a column not shown there");
	assert.equal(moved("=[Net sales]*2"), "", "each row's own value has no place there");
});

test("an example in a message names this table's columns, never a restricted one", () => {
	assert.equal(ownExamples("reads a column, such as SUM([Pay])", "=SUM(E:E)", columns), "reads a column, such as SUM([Net sales])");
	assert.equal(ownExamples("such as SUM([Pay])", "=SUM(E:E)", columns, ["net_sales"]), "such as SUM([Transactions])");
	assert.equal(ownExamples('such as SUMIF([Status], "Active", [Pay])', "=SUMIF(1)", columns), 'such as SUMIF([Order ID], "text", [Net sales])');
	assert.equal(ownExamples("Unknown column [Pay]", "=SUM([Pay])", columns), "Unknown column [Pay]", "a name that was typed stays");
	assert.equal(ownExamples("such as SUM([Pay])", "=SUM(1)", [{ key: "p", label: "Pay", type: "currency" }, ...columns]), "such as SUM([Pay])");
	assert.equal(ownExamples("such as SUM([Pay])", "=SUM(1)", []), "such as SUM([Pay])");
});

test("a criterion that is a column or this row's cell gives a figure for each row", () => {
	for (const row of ["=COUNTIF([Region],[Region])", "=AVERAGEIF([Region], [Region], [Net sales])", "=SUMIF(B:B,B2,C:C)"]) assert.equal(isColumnTotal(row), false, row);
	assert.equal(isColumnTotal('=COUNTIF([Region], "[West]")'), true, "text is a value");
});
