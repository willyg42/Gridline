const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateFormulaExpression, parseCellReference, tokenizeFormula } = require("./formula-engine.js");

test("evaluates arithmetic and ranges", () => {
	const values = { A1: 2, A2: 3, B1: 4 };
	const result = evaluateFormulaExpression("=SUM(A1:A2)+B1^2", {
		reference: (reference) => values[reference],
		range: (start, end) => start === "A1" && end === "A2" ? [2, 3] : [],
	});
	assert.equal(result, 21);
});

test("reports spreadsheet errors", () => {
	assert.equal(evaluateFormulaExpression("=1/0", { reference() {}, range() {} }), "#DIV/0!");
	assert.equal(evaluateFormulaExpression("=UNKNOWN(1)", { reference() {}, range() {} }), "#NAME?");
});

test("parses absolute cell references and tokenizes ranges", () => {
	assert.deepEqual(parseCellReference("$AA$42"), { column: 26, globalRow: 42 });
	assert.deepEqual(tokenizeFormula("SUM(A1:A3)").map((token) => token.value), ["SUM", "(", "A1", ":", "A3", ")"]);
});

test("evaluates comparisons, text, conditionals, and scalar functions", () => {
	const resolvers = { reference: () => 0, range: () => [] };
	assert.equal(evaluateFormulaExpression('=IF(10>=5,"Watch","OK")', resolvers), "Watch");
	assert.equal(evaluateFormulaExpression('=UPPER("west")&" REGION"', resolvers), "WEST REGION");
	assert.equal(evaluateFormulaExpression("=ROUND(ABS(-12.345),2)", resolvers), 12.35);
	assert.equal(evaluateFormulaExpression('=YEAR("2026-10-29")+MONTH("2026-10-29")', resolvers), 2036);
	assert.equal(evaluateFormulaExpression('=COALESCE("", "fallback")', resolvers), "fallback");
});

test("evaluates guided logical and text functions", () => {
	assert.equal(evaluateFormulaExpression('=AND(1=1, NOT(FALSE), OR(FALSE, TRUE))'), true);
	assert.equal(evaluateFormulaExpression('=LEFT(TRIM("  Gridline  "), 4)'), "Grid");
	assert.equal(evaluateFormulaExpression('=RIGHT("ABC123", 3)'), "123");
});

test("IFERROR catches errors and blanks in its first argument and keeps parsing", () => {
	const resolvers = { reference: (reference) => ({ A1: 10, B1: 0, C1: "" }[reference] ?? 0), range: () => [] };
	assert.equal(evaluateFormulaExpression("=IFERROR(A1/B1, 0)", resolvers), 0);
	assert.equal(evaluateFormulaExpression("=IFERROR(A1/B1 + 2, -1) + 5", resolvers), 4);
	assert.equal(evaluateFormulaExpression("=IFERROR(IFERROR(A1/B1, A1/B1), 7)", resolvers), 7);
	assert.equal(evaluateFormulaExpression("=IFERROR(A1/2, 0)", resolvers), 5);
	assert.equal(evaluateFormulaExpression("=IFERROR(C1, \"none\")", resolvers), "none");
	assert.equal(evaluateFormulaExpression("=IFERROR(NOPE(1), 0)", resolvers), "#NAME?", "an unknown function is still reported");
	assert.equal(evaluateFormulaExpression("=IFERROR(1 +, 0)", resolvers), "#FORMULA!", "a malformed formula is still reported");
});

test("evaluates the finance number, date and text functions", () => {
	const run = (formula) => evaluateFormulaExpression(formula, { reference: () => 0, range: () => [] });
	assert.equal(run('=IFS(1>2,"a",2>1,"b")'), "b");
	assert.equal(run('=IFS(1>2,"a")'), "");
	assert.equal(run("=IFS(1)"), "#FORMULA!");
	assert.equal(run('=ISBLANK("")'), true);
	assert.equal(run("=ISBLANK(0)"), false);
	assert.equal(run("=MOD(10, 3)"), 1);
	assert.equal(run("=MOD(-1, 7)"), 6, "the result takes the sign of the divisor");
	assert.equal(run("=MOD(1, 0)"), "#DIV/0!");
	assert.equal(run("=SIGN(-4) + SIGN(0) + SIGN(9)"), 0);
	assert.equal(run("=FLOOR(-1.5)"), -2);
	assert.equal(run("=CEILING(1.2)"), 2);
	assert.equal(run("=POWER(2, 10)"), 1024);
	assert.equal(run('=VALUE(" 12.5 ")'), 12.5);
	assert.equal(run('=VALUE("abc")'), "#VALUE!");
	assert.equal(run('=QUARTER("2026-11-30")'), 4);
	assert.equal(run('=EOMONTH("2026-01-15", 0)'), "2026-01-31");
	assert.equal(run('=EOMONTH("2026-01-31", 1)'), "2026-02-28");
	assert.equal(run('=EOMONTH("2026-03-10", -3)'), "2025-12-31");
	assert.equal(run('=EDATE("2026-01-31", 1)'), "2026-02-28");
	assert.equal(run('=EDATE("2024-02-29", 12)'), "2025-02-28");
	assert.equal(run('=EDATE("2026-05-15", -17)'), "2024-12-15");
	assert.equal(run('=CONTAINS("Refund issued", "REFUND")'), true);
	assert.equal(run('=CONTAINS("Sale", "x")'), false);
	assert.equal(run('=SUBSTITUTE("1-2-3", "-", "")'), "123");
	assert.equal(run('=SUBSTITUTE("abc", "", "x")'), "abc");
	assert.equal(run('=CONCAT("-", ",", ")", "(")'), "-,)(", "text that looks like an operator is still text");
	assert.equal(run('=IF("-" = "-", "same", "diff")'), "same");
});

test("a lookup reads another table, so the browser reports it as a warehouse-only calculation", () => {
	const resolvers = { reference: () => "EU", range: () => [] };
	const result = evaluateFormulaExpression('=LOOKUP(A1, "DB.REF.REGIONS", "CODE", "MANAGER")', resolvers);
	assert.match(String(result), /#LOOKUP!/);
	assert.match(String(evaluateFormulaExpression('=LOOKUP(A1, "DB.REF.REGIONS")', resolvers)), /#FORMULA!/);
});
