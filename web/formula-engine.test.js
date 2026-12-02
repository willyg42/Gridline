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
