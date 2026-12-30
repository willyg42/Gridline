import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { evaluateFormulaExpression } = require("./formula-engine.js");

// region, sales
const data = { A: ["West", "East", "West", "North", "West"], B: [10, 20, 30, 40, ""] };
const column = (letter) => ("AB".includes(letter) ? data[letter] : []);
const cells = (from, to) => {
	const rows = column(from[0]).slice(Number(from.slice(1)) - 1, Number(to.slice(1)));
	if (from[0] === to[0]) return rows;
	const table = rows.flatMap((value, index) => [value, data.B[Number(from.slice(1)) - 1 + index]]);
	return Object.assign(table, { width: 2 });
};
const run = (formula) => evaluateFormulaExpression(formula, { range: cells, reference: (at) => cells(at, at)[0] });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-4, `${actual} is not ${expected}`);

test("a median or percentile of the rows that meet a condition", () => {
	assert.equal(run('=MEDIAN(FILTER(B1:B5, A1:A5="West"))'), 20);
	assert.equal(run('=MEDIAN(IF(A1:A5="West", B1:B5))'), 20);
	assert.equal(run('=PERCENTILE(FILTER(B1:B5, A1:A5="West"), 1)'), 30);
	assert.equal(run('=QUARTILE(IF(A1:A5="West", B1:B5, ""), 0)'), 10);
	assert.equal(run('=LARGE(FILTER(B1:B5, B1:B5>15), 2)'), 30);
});

test("new functions work as a spreadsheet's do", () => {
	const exact = {
		"=SQRT(16)": 4, "=LN(1)": 0, "=LOG(8, 2)": 3, "=LOG10(1000)": 3, "=EXP(0)": 1, "=TRUNC(-2.7)": -2, "=TRUNC(3.14159, 2)": 3.14,
		"=MROUND(1234, 500)": 1000, "=MROUND(-7, -5)": -5, "=QUOTIENT(17, 5)": 3, "=PRODUCT(B1:B3)": 6000, "=MODE.SNGL(1,2,2,3)": 2,
		"=RANK.AVG(10, {30,10,10,5})": 2.5, "=ISEVEN(4)": true, "=ISODD(4)": false, '=ISTEXT("a")': true, "=ISTEXT(1)": false,
		"=XOR(TRUE, FALSE, FALSE)": true, '=EXACT("a", "A")': false, '=CONCATENATE("a", 1, "b")': "a1b", '=REPT("ab", 3)': "ababab",
		'=REPLACE("abcdef", 2, 3, "X")': "aXef", '=SEARCH("north", "Far NORTH")': 5, '=SEARCH("f?r", "a far one")': 3,
		"=ISNA(NA())": true, '=IFNA(NA(), "none")': "none", "=ISERROR(1/0)": true, "=ISERR(NA())": false, "=ISERR(1/0)": true,
		"=COUNTBLANK(B1:B5)": 1, "=COLUMNS(A1:B5)": 2, '=WORKDAY("2026-01-02", 1)': "2026-01-05",
		'=HLOOKUP("b", {"a","b";1,2}, 2, FALSE)': 2,
	};
	for (const [formula, expected] of Object.entries(exact)) assert.equal(run(formula), expected, formula);
	close(run("=PMT(0.06/12, 60, 25000)"), -483.320038);
	close(run("=PV(0.06/12, 60, -483.320038)"), 25000);
	close(run("=FV(0.05, 10, -100)"), 1257.789254);
	close(run("=NPV(0.1, 100, 100)"), 173.553719);
	close(run("=IRR({-1000, 500, 500, 500})"), 0.233752);
	close(run("=GEOMEAN(2, 8)"), 4);
	close(run("=CORREL({1,2,3}, {2,4,6})"), 1);
	close(run("=SLOPE({2,4,6}, {1,2,3})"), 2);
	close(run("=INTERCEPT({3,5,7}, {1,2,3})"), 1);
	close(run("=FORECAST.LINEAR(4, {2,4,6}, {1,2,3})"), 8);
});

test("new functions say when they cannot give a figure", () => {
	for (const [formula, expected] of Object.entries({
		"=SQRT(-1)": "#NUM!", "=LN(0)": "#NUM!", "=QUOTIENT(1, 0)": "#DIV/0!", "=MODE.SNGL(1,2,3)": "#N/A",
		'=SEARCH("x", "abc")': "#VALUE!", "=IRR({1,2})": "#NUM!", "=MROUND(5, -2)": "#NUM!",
	})) assert.equal(run(formula), expected, formula);
});

test("HLOOKUP over whole columns of a table is refused, not searched in part", () => {
	const why = [];
	const answer = evaluateFormulaExpression('=HLOOKUP("a", C:E, 2, FALSE)', { range: () => ({ wholeColumns: { start: "C", end: "E" } }), refused: (reason) => why.push(reason), lookup: () => { throw new Error("not asked"); } });
	assert.equal(answer, "#VALUE!");
	assert.equal(why.length, 1);
});
