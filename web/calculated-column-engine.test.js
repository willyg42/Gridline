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

// hr (round 32): =[Target]/SUM([Target] WITHIN [Region]) was called valid, and
// saving it then failed.
test("the live check refuses a whole-column formula that saving would, with the form that works", () => {
	const columns = [{ key: "pay", label: "Pay", type: "currency" }, { key: "dept", label: "Department", type: "text" }, { key: "level", label: "Level (new)", type: "text" }];
	const check = (expression) => compileCalculatedExpression(expression, columns);
	for (const wrong of ["=[Pay]/SUM([Pay] WITHIN [Department])", "=[Pay]/SUM([Pay], WITHIN [Department])", "=[Pay] / sum([Pay]) within [Department]"]) {
		assert.throws(() => check(wrong), /WITHIN goes around the function: write WITHIN\(SUM\(\[Pay\]\), \[Department\]\)$/, wrong);
	}
	assert.throws(() => check("=RANK([Pay] WITHIN [Department], [Level (new)])"), /write WITHIN\(RANK\(\[Pay\]\), \[Department\], \[Level \(new\)\]\)$/);
	for (const [expression, why] of [
		["=[Pay] / SUM([Pay]", /Invalid calculated-column formula/],
		["=[Pay] SUM([Pay])", /Invalid calculated-column formula/],
		["=SUM([Pay]) * NOSUCH(1)", /#NAME\?/],
		["=SUM([Pay] * 2)", /SUM in a calculated column reads a column/],
		["=SUM([Pay], [Pay])", /SUM in a calculated column takes 1 column/],
		["=WITHIN(SUM([Pay]))", /WITHIN takes a formula and up to 4 columns/],
		["=WITHIN([Pay], [Department])", /WITHIN works out a whole-column function/],
		['=WITHIN(SUM([Pay]), "Sales")', /WITHIN groups by columns/],
		["=WITHIN(WITHIN(SUM([Pay]), [Department]), [Level (new)])", /cannot be inside another/],
		["=PERCENTILE([Pay])", /PERCENTILE in a calculated column takes 2 arguments/],
	]) assert.throws(() => check(expression), why, expression);
	for (const right of ["=[Pay] / WITHIN(SUM([Pay]), [Department], [Level (new)])", "=WITHIN(RANK.EQ([Pay], [Pay], 1), [Department])", "=WITHIN(IF([Pay] > AVERAGE([Pay]), \"above\", \"SUM([Pay] WITHIN [Department])\"), [Department])", "=NTILE(4, [Pay])", "=LET(total, SUM([Pay]), ROUND([Pay] / total, 3))", "=SUMIF([Department], \"a, b\", [Pay]) / COUNT([Pay])", "=IF(QUARTILE.INC([Pay], 1) > 5, MAX([Pay], 1), 0)", "=PERCENTRANK([Pay], [Pay]) * 100", "=[Pay] - MEDIAN([Pay])"]) {
		assert.equal(check(right).whole, true, right);
	}
});

// hr (round 33): FLOOR([Pay],5000) was called valid, and saving it failed. The
// same formulas are run by the demo's and the warehouse's own tests.
test("the live check says of each formula what saving it does", () => {
	const fs = require("node:fs");
	const path = require("node:path");
	const { rowArguments } = require("./column-formula-checks.js");
	const columns = [{ key: "pay", label: "Pay", type: "currency" }, { key: "units", label: "Units", type: "number" }, { key: "region", label: "Region", type: "text" }, { key: "day", label: "Day", type: "date" }];
	const server = path.join(__dirname, "..", "internal", "formula");
	const { taken, refused } = JSON.parse(fs.readFileSync(path.join(server, "testdata", "column-formulas.json"), "utf8"));
	for (const expression of taken) assert.doesNotThrow(() => compileCalculatedExpression(expression, columns), expression);
	for (const expression of refused) assert.throws(() => compileCalculatedExpression(expression, columns), Error, expression);
	const table = fs.readFileSync(path.join(server, "functions.go"), "utf8").match(/argumentCounts = map[^{]*\{\n([\s\S]*?)\n\}/)[1];
	const counts = Object.fromEntries([...table.matchAll(/"([A-Z]+)": +\{(\d+), (\d+)\}/g)].map(([, name, least, most]) => [name, [Number(least), Number(most)]]));
	assert.deepEqual({ ...rowArguments }, counts, "the functions and argument counts are the server's");
	assert.throws(() => compileCalculatedExpression("=ABS([Pay], 2)", columns), /^Error: ABS in a calculated column takes 1 argument$/);
	assert.throws(() => compileCalculatedExpression("=LARGE([Pay], 1)", columns), /LARGE is not available in a calculated column/);
	assert.throws(() => compileCalculatedExpression("=XLOOKUP([Region], [Region], [Pay])", columns), /looks up in a range of a blank sheet/);
});

test("a criterion naming the tested column twice is each row's own group", () => {
	assert.ok(compileCalculatedExpression("=COUNTIF([Status],[Status])", columns));
	assert.ok(compileCalculatedExpression("=AVERAGEIF([Status],[Status],[Net sales])", columns));
	assert.throws(() => compileCalculatedExpression("=SUMIF([Status],[Net sales],[Net sales])", columns), /name the column tested twice/);
});
