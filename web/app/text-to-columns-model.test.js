import test from "node:test";
import assert from "node:assert/strict";
import { maximumSplitColumns, splitColumnNames, splitFormulas, splitValue, suggestedCount } from "./text-to-columns-model.js";
import formula from "../formula-engine.js";

test("a value splits into a piece per column, the last keeping the rest", () => {
	assert.deepEqual(splitValue("Southeast-R1891-A", "-", 3), ["Southeast", "R1891", "A"]);
	assert.deepEqual(splitValue("Southeast-R1891-A-7", "-", 2), ["Southeast", "R1891-A-7"]);
	assert.deepEqual(splitValue("West", "-", 3), ["West", "", ""]);
	assert.deepEqual(splitValue(null, "-", 2), ["", ""]);
});

test("the loaded values suggest how many columns, between two and the most allowed", () => {
	assert.equal(suggestedCount(["a,b", "a,b,c", null], ","), 3);
	assert.equal(suggestedCount(["abc"], ","), 2);
	assert.equal(suggestedCount([Array(20).fill("x").join(",")], ","), maximumSplitColumns);
	assert.equal(suggestedCount(["a,b"], ""), 2);
});

test("new columns are named after the source, skipping names already taken", () => {
	assert.deepEqual(splitColumnNames("Code", 3, ["Code", "code 2"]), ["Code 1", "Code 3", "Code 4"]);
});

test("the formulas split every value the way the preview does", () => {
	const formulas = splitFormulas("Code", "-", 3);
	assert.deepEqual(formulas, [
		'=TEXTBEFORE([Code], "-", 1, 0, 1)',
		'=TEXTBEFORE(TEXTAFTER([Code], "-", 1), "-", 1, 0, 1)',
		'=TEXTAFTER([Code], "-", 2)',
	]);
	assert.equal(splitFormulas("Say", '"', 2)[0], '=TEXTBEFORE([Say], """", 1, 0, 1)', "a quote separator is written doubled");
	// The cell engine, given the column's value for [Code], agrees with the preview.
	const run = (expression, value) => {
		const result = formula.evaluateFormulaExpression(expression.replaceAll("[Code]", "A1"), { reference: () => value });
		return result === "#N/A" ? "" : result;
	};
	for (const value of ["Southeast-R1891-A", "Southeast-R1891-A-7", "West", "a--b"]) {
		assert.deepEqual(formulas.map((expression) => run(expression, value)), splitValue(value, "-", 3), value);
	}
});

test("TEXTBEFORE and TEXTAFTER take the instance and treat the end as a delimiter when asked", () => {
	const run = (expression) => formula.evaluateFormulaExpression(expression, {});
	assert.equal(run('=TEXTBEFORE("a-b-c", "-")'), "a");
	assert.equal(run('=TEXTBEFORE("a-b-c", "-", 2)'), "a-b");
	assert.equal(run('=TEXTAFTER("a-b-c", "-")'), "b-c");
	assert.equal(run('=TEXTAFTER("a-b-c", "-", 2)'), "c");
	assert.equal(run('=TEXTBEFORE("abc", "-")'), "#N/A");
	assert.equal(run('=TEXTBEFORE("abc", "-", 1, 0, 1)'), "abc");
	assert.equal(run('=TEXTAFTER("abc", "-", 1, 0, 1)'), "");
	assert.equal(run('=TEXTAFTER("a-B", "b")'), "#N/A", "case is respected");
	assert.equal(run('=TEXTBEFORE("a-b", "-", 0)'), "#VALUE!");
	assert.equal(run('=TEXTBEFORE("a-b", "")'), "#VALUE!");
});
