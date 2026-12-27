const test = require("node:test");
const assert = require("node:assert/strict");
const {
	calculatedColumnMetadata,
	compileCalculatedExpression,
	createCalculatedColumn,
	evaluateCalculatedExpression,
} = require("./calculated-column-engine.js");

const columns = [
	{ key: "net_sales", label: "Net sales", type: "currency" },
	{ key: "transactions", label: "Transactions", type: "number" },
	{ key: "status", label: "Status", type: "text" },
];

test("compiles structured column references and evaluates each row", () => {
	const compiled = compileCalculatedExpression("=ROUND([Net sales] / [transactions], 2)", columns);
	const row = { net_sales: 1234.5, transactions: 100 };
	assert.equal(evaluateCalculatedExpression(compiled, (key) => row[key]), 12.35);
	assert.deepEqual(Object.values(compiled.references).map((binding) => binding.columnKey), ["net_sales", "transactions"]);
});

test("supports text conditions without interpreting brackets inside strings", () => {
	const compiled = compileCalculatedExpression('=IF([status]="Watch","[Review]","OK")', columns);
	assert.equal(evaluateCalculatedExpression(compiled, (key) => ({ status: "Watch" })[key]), "[Review]");
});

test("rejects unknown and malformed references", () => {
	assert.throws(() => compileCalculatedExpression("=[missing] + 1", columns), /Unknown column/);
	assert.throws(() => compileCalculatedExpression("=[Net sales", columns), /Unclosed/);
	assert.throws(() => compileCalculatedExpression("[Net sales]", columns), /start with/);
});

test("creates stable calculated column metadata", () => {
	const column = createCalculatedColumn({ id: "margin", name: "Margin", expression: "=[net_sales]", type: "percent" });
	assert.equal(column.key, "__calculated__margin");
	assert.equal(calculatedColumnMetadata(column).calculated, true);
});

test("a calculated column can use LET", () => {
	const { compileCalculatedExpression, evaluateCalculatedExpression } = require("./calculated-column-engine.js");
	const columns = [{ key: "sales", label: "Sales", type: "number" }, { key: "cost", label: "Cost", type: "number" }];
	const compiled = compileCalculatedExpression("=LET(margin, [Sales] - [Cost], IF(margin > 0, margin / [Sales], 0))", columns);
	const row = { sales: 200, cost: 150 };
	assert.equal(evaluateCalculatedExpression(compiled, (key) => row[key]), 0.25);
	assert.throws(() => compileCalculatedExpression("=LET(margin, [Sales], profit)", columns), /#NAME\?/);
});

test("a calculated column may look up in a blank sheet's range", () => {
	const columns = [{ key: "rep", label: "Rep", type: "text" }];
	const compiled = compileCalculatedExpression("=XLOOKUP([Rep], Quotas!A2:A3, Quotas!B2:B3, 0)", columns);
	const ranges = { A2: ["Avery", "Blake"], B2: [120000, 95000] };
	const sheetRange = (sheet, start) => (sheet === "Quotas" ? ranges[start] : []);
	assert.equal(evaluateCalculatedExpression(compiled, () => "Blake", sheetRange), 95000);
	assert.equal(evaluateCalculatedExpression(compiled, () => "Casey", sheetRange), 0);
	assert.equal(evaluateCalculatedExpression(compiled, () => "Blake"), "#REF!", "no sheets to read");
});

test("the live check refuses RANK by another column and offers WITHIN", () => {
	const columns = [{ key: "net_sales", label: "Net sales", type: "currency" }, { key: "region", label: "Region", type: "text" }];
	assert.throws(() => compileCalculatedExpression("=RANK([Net sales],[Region])", columns), /RANK ranks a column among its own values\. To rank within each Region, use WITHIN\(RANK\(\[Net sales\]\), \[Region\]\)/);
	assert.throws(() => compileCalculatedExpression("=PERCENTRANK.INC([net_sales], [region])", columns), /use WITHIN\(PERCENTRANK\(\[net_sales\]\), \[region\]\)/);
	assert.doesNotThrow(() => compileCalculatedExpression("=RANK([Net sales],[Net sales])", columns), "the range named as a spreadsheet does");
	assert.doesNotThrow(() => compileCalculatedExpression('=IF([Region]="RANK([Net sales],[Region])",1,0)', columns), "text is not read");
	// SUMIF and its kin read the whole table in the warehouse, as SUM does.
	assert.equal(compileCalculatedExpression('=[Net sales] / SUMIF([Region], "West", [Net sales])', columns).whole, true);
	assert.equal(compileCalculatedExpression('=COUNTIF([Region], "West")', columns).whole, true);
});

test("a formula is known to give text from its functions, not from its values", () => {
	const { returnsText } = require("./calculated-column-engine.js");
	const text = (expression) => returnsText(compileCalculatedExpression(expression, columns));
	for (const expression of ['=TEXT([Net sales],"00")', '=INDEX(TEXTSPLIT([Status],"-"),2)', "=RIGHT([Status],2)", "=MID([Status],1,2)", "=LEFT([Status],2)", '=[Status]&"1"', '=IF([Net sales]>1,TEXT([Net sales],"00"),"")', '=LET(a,LEFT([Status],2),a)']) assert.equal(text(expression), true, expression);
	for (const expression of ["=[Net sales]*2", "=LEN([Status])", '=IF([Net sales]>1,[Net sales],"")', "=ROUND([Net sales],2)"]) assert.equal(text(expression), false, expression);
});
