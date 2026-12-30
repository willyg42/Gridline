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
	// An error from a call inside a call, with more of the outer call after it.
	const text = { reference: () => "solo", range: () => [] };
	assert.equal(evaluateFormulaExpression("=IFERROR(TEXTBEFORE(TEXTAFTER(A1, \" \", 1), \" \", 1, 0, 1), \"none\")", text), "none");
	assert.equal(evaluateFormulaExpression("=IFERROR(LEFT(MID(A1, 0, 2), 1), \"x\") & \"!\"", text), "x!");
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
	for (const [formula, answer] of [["=FLOOR(17800, 5000)", 15000], ["=CEILING(17800, 5000)", 20000], ["=FLOOR(20000, 5000)", 20000], ["=FLOOR(0.3, 0.1)", 0.3], ["=CEILING(0.3, 0.1)", 0.3], ["=FLOOR(-7, 5)", -10], ["=CEILING(-7, 5)", -5], ["=FLOOR(-7, -5)", -5], ["=CEILING(-7, -5)", -10], ["=FLOOR(7, 0)", "#DIV/0!"], ["=CEILING(7, 0)", 0], ["=FLOOR(7, -5)", "#NUM!"], ["=FLOOR(7, 5, 1)", "#FORMULA!"]]) assert.equal(run(formula), answer, formula);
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
	assert.match(String(evaluateFormulaExpression('=LOOKUP(A1, "DB.REF.TARGETS", "REGION", "TARGET", A2, "MONTH")', resolvers)), /#LOOKUP!/, "a second key is a value and its key column");
	assert.match(String(evaluateFormulaExpression('=LOOKUP(A1, "T", "K1", "R", A2, "K2", A3, "K3", A4, "K4")', resolvers)), /#LOOKUP!/, "up to four keys");
	assert.match(String(evaluateFormulaExpression('=LOOKUP(A1, "T", "K1", "R", A2)', resolvers)), /#FORMULA!/, "a value without its key column");
	assert.match(String(evaluateFormulaExpression('=LOOKUP(A1, "T", "K1", "R", A2, "K2", A3, "K3", A4, "K4", A5, "K5")', resolvers)), /#FORMULA!/, "five keys are too many");
});

test("SWITCH, DATE, WEEKDAY, DAYS and DATEDIF follow spreadsheet rules", () => {
	const run = (expression) => evaluateFormulaExpression(expression, { reference: () => "", range: () => [] });
	assert.equal(run('=SWITCH("b", "a", 1, "b", 2, 9)'), 2);
	assert.equal(run('=SWITCH("z", "a", 1, "b", 2, 9)'), 9, "the default");
	assert.equal(run('=SWITCH("z", "a", 1, "b", 2)'), "", "no match and no default is blank");
	assert.equal(run('=SWITCH(2, 1, "one", 2, "two")'), "two");
	assert.equal(run("=DATE(2026, 12, 31)"), "2026-12-31");
	assert.equal(run("=DATE(2026, 13, 1)"), "2027-01-01", "month 13 rolls into next year");
	assert.equal(run("=DATE(2026, 3, 0)"), "2026-02-28", "day 0 is the last day of the month before");
	assert.equal(run("=DATE(2024, 2, 30)"), "2024-03-01");
	// 2026-12-20 is a Sunday.
	assert.deepEqual([1, 2, 3].map((type) => run(`=WEEKDAY("2026-12-20", ${type})`)), [1, 7, 6]);
	assert.equal(run('=WEEKDAY("2026-12-21")'), 2, "Monday counts 2 by default");
	assert.equal(run('=WEEKDAY("2026-12-21", 5)'), "#NUM!");
	// 2026 starts on a Thursday, so Sunday 4 January opens week 2 counted from
	// Sunday but is still week 1 counted from Monday.
	assert.deepEqual(['=WEEKNUM("2026-01-01")', '=WEEKNUM("2026-01-04")', '=WEEKNUM("2026-01-04", 2)', '=WEEKNUM("2026-01-05", 2)', '=WEEKNUM("2026-12-31")'].map(run), [1, 2, 1, 2, 53]);
	assert.deepEqual(['=ISOWEEKNUM("2026-01-01")', '=ISOWEEKNUM("2027-01-01")', '=ISOWEEKNUM("2024-12-30")', '=WEEKNUM("2024-12-30", 21)'].map(run), [1, 53, 1, 1], "ISO weeks cross the year's end");
	assert.equal(run('=WEEKNUM("2026-01-04", 3)'), "#NUM!");
	assert.equal(run('=ISOWEEKNUM("2026-01-04", 2)'), "#FORMULA!");
	assert.equal(run('=DAYS("2026-03-01", "2026-02-01")'), 28);
	assert.equal(run('=DAYS("2026-02-01", "2026-03-01")'), -28);
	assert.equal(run('=DATEDIF("2020-01-31", "2026-12-20", "Y")'), 6);
	assert.equal(run('=DATEDIF("2020-01-31", "2026-12-20", "M")'), 82, "the 20th is before the 31st, so the last month is not whole");
	assert.equal(run('=DATEDIF("2026-12-01", "2026-12-20", "D")'), 19);
	assert.equal(run('=DATEDIF("2026-12-20", "2026-12-01", "D")'), "#NUM!");
	assert.equal(run('=DATEDIF("2026-01-01", "2026-12-01", "Q")'), "#NUM!");
});

test("FIND, TEXT and row-wise MIN and MAX", () => {
	const run = (expression) => evaluateFormulaExpression(expression, { reference: () => "", range: () => [] });
	assert.equal(run('=FIND("-", "AB-12-3")'), 3);
	assert.equal(run('=FIND("-", "AB-12-3", 4)'), 6);
	assert.equal(run('=FIND("b", "AB")'), "#VALUE!", "case matters");
	assert.equal(run('=FIND("z", "AB")'), "#VALUE!");
	assert.equal(run('=TEXT(1234.565, "#,##0.00")'), "1,234.57");
	assert.equal(run('=TEXT(1234.5, "0")'), "1,235".replace(",", ""));
	assert.equal(run('=TEXT(-1234.5, "#,##0.0")'), "-1,234.5");
	assert.equal(run('=TEXT(5, "00")'), "05", "zeros before the point pad the digits");
	assert.equal(run('=TEXT("2026-10-25", "dd") & " " & TEXT("2026-10-25", "ddd") & " " & TEXT("2026-10-25", "yy")'), "25 Sun 26", "the day, its weekday and a two-digit year");
	assert.equal(run('=TEXT("2026-10-26", "dddd") & ", " & TEXT("2026-10-26", "mmmm")'), "Monday, October", "the full weekday and month");
	assert.equal(run('="Q" & QUARTER("2026-10-26") & " Q" & ROUNDUP(MONTH("2026-05-01") / 3, 0)'), "Q4 Q2", "a quarter label");
	assert.equal(run('=TEXT(123, "00")'), "123", "a longer number is not cut");
	assert.equal(run('=TEXT(-5, "000")'), "-005");
	assert.equal(run('=TEXT(7.25, "00.0")'), "07.3");
	assert.equal(run('=TEXT(0.256, "0.0%")'), "25.6%");
	assert.equal(run('=TEXT(0.5, "0%")'), "50%");
	assert.equal(run('=TEXT("2026-12-20", "mmm yyyy")'), "Dec 2026");
	assert.equal(run('=TEXT("2026-03-05", "dd/mm/yyyy")'), "05/03/2026");
	assert.equal(run('=TEXT("2026-03-05", "mmmm")'), "March");
	// marketing (round 27): everyday chart labels and headlines were refused.
	assert.equal(run('=TEXT("2026-10-05", "mmm d")'), "Oct 5");
	assert.equal(run('=TEXT("2026-10-05", "MMM D, YYYY")'), "Oct 5, 2026");
	assert.equal(run('=TEXT("2026-10-05", "dddd, m/d/yy")'), "Monday, 10/5/26");
	assert.equal(run('=TEXT(18500, "$#,##0")'), "$18,500");
	assert.equal(run('=TEXT(-1234.5, "$#,##0.00")'), "-$1,234.50");
	for (const bad of ["$0%", "mmmmm d", "mmm d q", ", ", "yyy"]) assert.equal(run(`=TEXT(5, "${bad}")`), "#VALUE!", bad);
	assert.equal(run('=TEXT(5, "0.000000000")'), "#VALUE!", "an unsupported format is refused");
	assert.equal(run("=MIN(3, 1, 2)"), 1);
	assert.equal(run("=MAX(3, 1, 2)"), 3);
});

test("ROUND rounds halves away from zero, like the warehouse", () => {
	const run = (expression) => evaluateFormulaExpression(expression, { reference: () => "", range: () => [] });
	assert.equal(run("=ROUND(2.5)"), 3);
	assert.equal(run("=ROUND(-2.5)"), -3);
	assert.equal(run("=ROUND(-1.255, 2)"), -1.26);
	assert.equal(run("=ROUND(1234, -2)"), 1200);
});

test("whole-column references take totals from the resolver, alone or with other values", () => {
	const totals = { totals: { numbers: 4, sum: 100, minimum: 5, maximum: 60 } };
	const columns = () => totals;
	assert.equal(evaluateFormulaExpression("=SUM(F:F)", { columns }), 100);
	assert.equal(evaluateFormulaExpression("=AVERAGE(F:F)", { columns }), 25);
	assert.equal(evaluateFormulaExpression("=COUNT(F:F)", { columns }), 4);
	assert.equal(evaluateFormulaExpression("=MIN(F:F, 2)", { columns }), 2);
	assert.equal(evaluateFormulaExpression("=MAX($F:$G)", { columns }), 60);
	assert.equal(evaluateFormulaExpression("=SUM(F:F, 1, 2)", { columns }), 103);
	assert.equal(evaluateFormulaExpression("=SUM(F:F)/COUNT(F:F)", { columns }), 25);
	assert.equal(evaluateFormulaExpression("=MIN(F:F)", { columns: () => ({ totals: { numbers: 0, sum: null } }) }), "#VALUE!");
	assert.equal(evaluateFormulaExpression("=LEN(F:F)", { columns }), "#VALUE!", "only the five aggregates take whole columns");
	assert.equal(evaluateFormulaExpression("=SUM(F:F)", { columns: () => { throw new Error("#BUSY!"); } }), "#BUSY!");
	// Loaded values still work when the resolver hands back an array.
	assert.equal(evaluateFormulaExpression("=SUM(F:F)", { columns: () => [1, 2, "x"] }), 3);
});

test("COUNTIF, SUMIF and AVERAGEIF match criteria the spreadsheet way over loaded ranges", () => {
	const cells = { A1: "West", A2: "west", A3: "Northeast", A4: "", A5: "Closed", B1: 10, B2: 20, B3: 30, B4: 40, B5: "x" };
	const range = (start, end) => Array.from({ length: Number(end.slice(1)) - Number(start.slice(1)) + 1 }, (_, index) => cells[`${start[0]}${Number(start.slice(1)) + index}`]);
	const run = (formula) => evaluateFormulaExpression(formula, { reference: (ref) => cells[ref], range });
	assert.equal(run('=COUNTIF(A1:A5, "West")'), 2);
	assert.equal(run('=COUNTIF(A1:A5, "North*")'), 1);
	assert.equal(run('=COUNTIF(A1:A5, "?est")'), 2);
	assert.equal(run('=COUNTIF(A1:A5, "<>Closed")'), 4);
	assert.equal(run('=COUNTIF(A1:A5, "")'), 1);
	assert.equal(run('=COUNTIF(A1:A5, "<>")'), 4);
	assert.equal(run('=COUNTIF(B1:B5, ">15")'), 3);
	assert.equal(run('=COUNTIF(B1:B5, "<>20")'), 4, "text counts as not equal to a number");
	assert.equal(run('=SUMIF(A1:A5, "West", B1:B5)'), 30);
	assert.equal(run('=SUMIF(B1:B5, ">=30")'), 70);
	assert.equal(run('=AVERAGEIF(A1:A5, "west", B1:B5)'), 15);
	assert.equal(run('=AVERAGEIF(A1:A5, "Closed", B1:B5)'), "#DIV/0!");
	assert.equal(run('=SUMIF(A1:A5, "West", B1:B4)'), "#VALUE!", "ranges of different sizes");
	assert.equal(run('=COUNTIF(A1:A5, "~*")'), 0);
	assert.equal(run('=COUNTIF(A1:A5)'), "#FORMULA!");
});

test("whole-column COUNTIF, SUMIF and AVERAGEIF ask the resolver with the criterion", () => {
	const asked = [];
	const conditional = (question) => { asked.push(question); return { rows: 8, numbers: 4, sum: 100 }; };
	assert.equal(evaluateFormulaExpression('=COUNTIF(C:C, "West")', { conditional }), 8);
	assert.equal(evaluateFormulaExpression('=SUMIF(C:C, ">5", E:E)', { conditional }), 100);
	assert.equal(evaluateFormulaExpression('=AVERAGEIF(C:C, "West", E:E)', { conditional }), 25);
	assert.deepEqual(asked, [
		{ measure: "count", conditions: [{ column: "C", criterion: "West" }], sum: "C" },
		{ measure: "sum", conditions: [{ column: "C", criterion: ">5" }], sum: "E" },
		{ measure: "average", conditions: [{ column: "C", criterion: "West" }], sum: "E" },
	]);
	assert.equal(evaluateFormulaExpression('=SUMIF(C:C, "West", E1:E5)', { conditional, range: () => [1] }), "#VALUE!", "a whole column with a loaded range");
	assert.equal(evaluateFormulaExpression('=SUMIF(C:D, "West", E:E)', { conditional }), "#VALUE!", "one column each");
	assert.equal(evaluateFormulaExpression('=COUNTIF(C:C, "x")', { conditional: () => { throw new Error("#BUSY!"); } }), "#BUSY!");
});

test("COUNTIFS, SUMIFS and AVERAGEIFS keep the rows that meet every condition", () => {
	const region = ["West", "East", "West", "West", "East"];
	const status = ["Open", "Open", "Shut", "Open", "Open"];
	const sales = [10, 20, 30, 40, ""];
	const range = (start) => ({ C1: region, D1: status, E1: sales })[start];
	const run = (formula) => evaluateFormulaExpression(formula, { range: (start, end) => range(start).slice(0, Number(end.slice(1))) });
	assert.equal(run('=COUNTIFS(C1:C5, "West", D1:D5, "Open")'), 2);
	assert.equal(run('=SUMIFS(E1:E5, C1:C5, "West", D1:D5, "Open")'), 50);
	assert.equal(run('=AVERAGEIFS(E1:E5, C1:C5, "West", D1:D5, "Open")'), 25);
	assert.equal(run('=SUMIFS(E1:E5, C1:C5, "West")'), 80, "one condition");
	assert.equal(run('=AVERAGEIFS(E1:E5, C1:C5, "East", D1:D5, "Shut")'), "#DIV/0!");
	assert.equal(run('=COUNTIFS(C1:C5, "West", D1:D5)'), "#FORMULA!", "a range without a criterion");
	assert.equal(run('=SUMIFS(E1:E5)'), "#FORMULA!");
	assert.equal(run('=COUNTIFS(C1:C5, "West", D1:D4, "Open")'), "#VALUE!", "ranges of different sizes");
});

test("whole-column COUNTIFS and SUMIFS ask the resolver with every condition", () => {
	const asked = [];
	const conditional = (question) => { asked.push(question); return { rows: 6, numbers: 3, sum: 90 }; };
	assert.equal(evaluateFormulaExpression('=COUNTIFS(C:C, "West", H:H, ">2")', { conditional }), 6);
	assert.equal(evaluateFormulaExpression('=SUMIFS(E:E, C:C, "West", H:H, "Open")', { conditional }), 90);
	assert.equal(evaluateFormulaExpression('=AVERAGEIFS(E:E, C:C, "West", H:H, "Open")', { conditional }), 30);
	assert.deepEqual(asked[1], { measure: "sum", conditions: [{ column: "C", criterion: "West" }, { column: "H", criterion: "Open" }], sum: "E" });
	assert.equal(evaluateFormulaExpression('=SUMIFS(E:E, C1:C5, "West")', { conditional, range: () => [1] }), "#VALUE!", "whole columns with a loaded range");
	// Loaded cells handed back are matched by the formula itself.
	const loaded = () => ({ cells: [["West", "East", "West"], ["Open", "Open", "Shut"]], sums: [1, 2, 4] });
	assert.equal(evaluateFormulaExpression('=SUMIFS(E:E, C:C, "West", H:H, "Open")', { conditional: loaded }), 1);
	assert.equal(evaluateFormulaExpression('=COUNTIFS(C:C, "West", H:H, "Open")', { conditional: loaded }), 1);
});

test("XLOOKUP, VLOOKUP and MATCH search loaded ranges", () => {
	// A1:C4 holds ID, region and sales.
	const table = { A: ["R-1", "R-2", "R-3", "R-2"], B: ["West", "East", "West", "North"], C: [10, 20, 30, 40] };
	const range = (start, end) => {
		const [first, last] = [start.charCodeAt(0), end.charCodeAt(0)];
		const rows = Number(end.slice(1)) - Number(start.slice(1)) + 1;
		const values = [];
		for (let row = Number(start.slice(1)) - 1; row < Number(start.slice(1)) - 1 + rows; row += 1) {
			for (let column = first; column <= last; column += 1) values.push(table[String.fromCharCode(column)][row]);
		}
		return values;
	};
	const run = (formula) => evaluateFormulaExpression(formula, { range });
	assert.equal(run('=XLOOKUP("r-2", A1:A4, C1:C4)'), 20, "first match, ignoring case");
	assert.equal(run('=XLOOKUP("R-2", A1:A4, C1:C4, "none", 0, -1)'), 40, "searching from the end");
	assert.equal(run('=XLOOKUP("R-9", A1:A4, C1:C4, "none")'), "none");
	assert.equal(run('=XLOOKUP("R-9", A1:A4, C1:C4)'), "#N/A");
	assert.equal(run('=XLOOKUP(30, C1:C4, B1:B4)'), "West", "numbers match numbers");
	assert.equal(run('=XLOOKUP("R-1", A1:A4, C1:C3)'), "#VALUE!", "ranges of different sizes");
	assert.equal(run('=XLOOKUP("R-1", A1:A4, C1:C4, "", 2)'), "#VALUE!", "only exact matching");
	assert.equal(run('=VLOOKUP("R-3", A1:C4, 2, FALSE)'), "West");
	assert.equal(run('=VLOOKUP("R-3", A1:C4, 3, 0)'), 30);
	assert.equal(run('=VLOOKUP("R-3", A1:C4, 4, FALSE)'), "#REF!");
	assert.equal(run('=VLOOKUP("R-3", A1:C4, 0, FALSE)'), "#VALUE!");
	assert.equal(run('=VLOOKUP(25, C1:C4, 1)'), 20, "approximate: the last value not above it");
	assert.equal(run('=VLOOKUP(5, C1:C4, 1)'), "#N/A");
	assert.equal(run('=MATCH("West", B1:B4, 0)'), 1);
	assert.equal(run('=MATCH("north", B1:B4, 0)'), 4);
	assert.equal(run('=MATCH(35, C1:C4)'), 3, "1 is the default");
	assert.equal(run('=MATCH(35, C1:C4, -1)'), "#N/A", "-1 needs a descending range");
	assert.equal(run('=MATCH("x", A1:C4, 0)'), "#N/A", "MATCH needs one row or column");
	assert.equal(run('=IFERROR(MATCH("x", B1:B4, 0), "missing")'), "missing");
});

test("whole-column XLOOKUP and VLOOKUP ask the resolver for the first matching row", () => {
	const asked = [];
	const lookup = (question) => { asked.push(question); return question.value === "ORD-1" ? { found: true, values: ["West"] } : { found: false }; };
	assert.equal(evaluateFormulaExpression('=XLOOKUP("ORD-1", A:A, C:C)', { lookup }), "West");
	assert.equal(evaluateFormulaExpression('=XLOOKUP("ORD-9", A:A, C:C, "none")', { lookup }), "none");
	assert.equal(evaluateFormulaExpression('=VLOOKUP("ORD-1", A:H, 3, FALSE)', { lookup }), "West");
	assert.equal(evaluateFormulaExpression('=VLOOKUP("ORD-9", A:H, 3, FALSE)', { lookup }), "#N/A");
	assert.deepEqual(asked[0], { column: "A", value: "ORD-1", returns: ["C"] });
	assert.deepEqual(asked[2], { column: "A", value: "ORD-1", returns: ["C"] }, "VLOOKUP counts columns from the table's first");
	assert.equal(evaluateFormulaExpression('=VLOOKUP("ORD-1", A:H, 3)', { lookup }), "#VALUE!", "across the table only exact matches");
	assert.equal(evaluateFormulaExpression('=VLOOKUP("ORD-1", A:C, 4, FALSE)', { lookup }), "#REF!");
	assert.equal(evaluateFormulaExpression('=MATCH("ORD-1", A:A, 0)', { lookup }), "#VALUE!");
	assert.equal(evaluateFormulaExpression('=XLOOKUP("ORD-1", A:A, C1:C5)', { lookup, range: () => [1] }), "#VALUE!");
	assert.equal(evaluateFormulaExpression('=XLOOKUP("ORD-1", A:A, C:C)', { lookup: () => { throw new Error("#BUSY!"); } }), "#BUSY!");
	// Loaded cells handed back are searched by the formula itself.
	const loaded = () => ({ cells: ["ORD-2", "ord-1"], returns: [["East", "West"]] });
	assert.equal(evaluateFormulaExpression('=XLOOKUP("ORD-1", A:A, C:C)', { lookup: loaded }), "West");
});

test("MAXIFS and MINIFS take the largest and smallest values that meet every condition", () => {
	const region = ["West", "East", "West", "West"];
	const status = ["Open", "Open", "Shut", "Open"];
	const sales = [10, 99, 30, ""];
	const range = (start, end) => ({ C1: region, D1: status, E1: sales })[start].slice(0, Number(end.slice(1)));
	const run = (formula) => evaluateFormulaExpression(formula, { range });
	assert.equal(run('=MAXIFS(E1:E4, C1:C4, "West")'), 30);
	assert.equal(run('=MINIFS(E1:E4, C1:C4, "West", D1:D4, "Open")'), 10);
	assert.equal(run('=MAXIFS(E1:E4, C1:C4, "North")'), 0, "nothing matches");
	assert.equal(run('=MAXIFS(E1:E4, C1:C4)'), "#FORMULA!");
	const conditional = (question) => ({ rows: 4, numbers: 3, sum: 60, minimum: 5, maximum: 40, question });
	assert.equal(evaluateFormulaExpression('=MAXIFS(E:E, C:C, "West")', { conditional }), 40);
	assert.equal(evaluateFormulaExpression('=MINIFS(E:E, C:C, "West", H:H, "Open")', { conditional }), 5);
	assert.equal(evaluateFormulaExpression('=MINIFS(E:E, C:C, "x")', { conditional: () => ({ rows: 0, numbers: 0, sum: null, minimum: null, maximum: null }) }), 0);
});

test("INDEX reads a cell of a range, often with MATCH", () => {
	// A1:B3 holds restaurant and sales; A1:B1 is one row.
	const cells = { "A1:B3": ["R1", 10, "R2", 20, "R3", 30], "B1:B3": [10, 20, 30], "A1:A3": ["R1", "R2", "R3"], "A1:B1": ["R1", 10] };
	const run = (formula) => evaluateFormulaExpression(formula, { range: (start, end) => cells[`${start}:${end}`] });
	assert.equal(run("=INDEX(A1:B3, 2, 2)"), 20);
	assert.equal(run("=INDEX(B1:B3, 3)"), 30);
	assert.equal(run("=INDEX(A1:B1, 2)"), 10, "one row takes the column");
	assert.equal(run('=INDEX(B1:B3, MATCH("R2", A1:A3, 0))'), 20);
	assert.equal(run("=INDEX(B1:B3, 4)"), "#REF!");
	assert.equal(run("=INDEX(A1:B3, 1, 3)"), "#REF!");
	assert.equal(run("=INDEX(B1:B3, 0)"), "#VALUE!");
	assert.equal(evaluateFormulaExpression("=INDEX(C:E, 3, 2)", { reference: (reference) => `cell ${reference}` }), "cell D3", "a place in whole columns is one cell");
});

test("LET names values for the calculation that ends it", () => {
	const cells = { A1: 10, A2: 20, A3: 30, B1: 4 };
	const resolvers = {
		reference: (cell) => cells[cell.replace(/\$/g, "")],
		range: () => [10, 20, 30],
		columns: () => 600,
		name: (word) => (word.toUpperCase() === "SALES" ? "A1:A3" : null),
	};
	const value = (formula) => evaluateFormulaExpression(formula, resolvers);
	assert.equal(value("=LET(x, A1*2, x+1)"), 21);
	assert.equal(value("=LET(net, A1-B1, IF(net>0, net/A1, 0))"), 0.6);
	assert.equal(value("=LET(a, 1, b, a+1, c, b*10, c+a)"), 21, "a name can use the names before it");
	assert.equal(value("=let(Rate, 5, RATE*2)"), 10, "names ignore case");
	assert.equal(value("=LET(x, 2, LET(x, 3, x)+x)"), 5, "an inner LET can reuse a name");
	assert.equal(value("=LET(r, A1:A3, SUM(r))"), 60, "a name can stand for a range");
	assert.equal(value("=LET(c, E:E, SUM(c))"), 600, "or whole columns");
	assert.equal(value("=LET(s, Sales, SUM(s))"), 60, "or a defined name");
	assert.equal(value("=LET(sales, 7, sales)"), 7, "a LET name hides a defined name of the same spelling");
	assert.equal(value("=LET(x, 1/0, IFERROR(x, -1))"), -1, "an error in a value is caught where it is used");
	assert.equal(value("=LET(x, 1/0, 5)"), 5, "and is no error when it is not used");
	assert.equal(value("=LET(x, 1)"), "#VALUE!", "a calculation is needed");
	assert.equal(value("=LET(x, 1, x, 2, x)"), "#VALUE!", "a name is given once");
	assert.equal(value("=LET(TRUE, 1, 2)"), "#VALUE!");
	assert.equal(value("=LET(x, 1, y)"), "#NAME?");
	assert.equal(value("=LET(x, 1, x)+x"), "#NAME?", "a name holds only inside its LET");
});

test("everyday functions: text, rounding, choosing and checking", () => {
	const values = { A1: 2, A2: 3, A3: "x", A4: "", B1: 4, B2: 5, B3: 6, B4: 7 };
	const resolvers = {
		reference: (reference) => values[reference],
		range: (start, end) => {
			const column = start[0];
			const from = Number(start.slice(1));
			const to = Number(end.slice(1));
			return Array.from({ length: to - from + 1 }, (_, index) => values[`${column}${from + index}`]);
		},
	};
	const run = (formula) => evaluateFormulaExpression(formula, resolvers);
	assert.equal(run('=MID("ORD-12345", 5, 3)'), "123");
	assert.equal(run('=MID("abc", 5, 2)'), "");
	assert.equal(run('=MID("abc", 0, 2)'), "#VALUE!");
	assert.equal(run('=PROPER("hello WORLD-wide it\'s 2nd")'), "Hello World-Wide It'S 2Nd");
	assert.deepEqual(["=ROUNDUP(2.01, 1)", "=ROUNDUP(-2.01, 1)", "=ROUNDDOWN(2.99)", "=ROUNDDOWN(-2.99, 1)", "=ROUNDUP(0.1+0.2, 1)", "=ROUNDUP(1234, -2)"].map(run), [2.1, -2.1, 2, -2.9, 0.3, 1300]);
	assert.deepEqual(["=INT(1.9)", "=INT(-1.2)"].map(run), [1, -2]);
	assert.deepEqual(["=ISNUMBER(A1)", "=ISNUMBER(A3)", '=ISNUMBER("5")', "=ISNUMBER(A4)", "=ISNUMBER(1/0)"].map(run), [true, false, false, false, false]);
	const grid = { ...resolvers, isNumber: (reference) => reference === "C7" };
	assert.deepEqual(["=ISNUMBER(C7)", "=ISNUMBER((C7))", "=LET(x, C7, ISNUMBER(x))", "=ISNUMBER(C8)"].map((formula) => evaluateFormulaExpression(formula, grid)), [true, true, true, false], "the grid answers for one cell, through brackets and LET");
	assert.equal(evaluateFormulaExpression("=LET(x, A1, x * 2)", resolvers), 4, "a LET name for one cell still reads it");
	assert.deepEqual(['=CHOOSE(2, "a", "b", "c")', '=CHOOSE(2.9, "a", "b")', '=CHOOSE(4, "a", "b")'].map(run), ["b", "b", "#VALUE!"]);
	assert.equal(run('=TEXTJOIN(", ", TRUE, A1:A4, "end")'), "2, 3, x, end");
	assert.equal(run('=TEXTJOIN("-", FALSE, A3:A4)'), "x-");
	assert.deepEqual(["=MEDIAN(A1:A4, B1)", "=MEDIAN(B1:B4)", "=MEDIAN(A3:A4)"].map(run), [3, 5.5, "#NUM!"]);
	assert.deepEqual(["=SUMPRODUCT(A1:A4, B1:B4)", "=SUMPRODUCT(B1:B4)", "=SUMPRODUCT(A1:A2, B1:B3)"].map(run), [2 * 4 + 3 * 5, 22, "#VALUE!"]);
	assert.equal(run("=SUMPRODUCT(E:E)"), "#VALUE!", "a whole column is not read into the browser");
	assert.equal(run("=SUMPRODUCT(A1:B2, C1:C4)"), "#VALUE!", "a 2 by 2 range and a column of 4 are different shapes");
	assert.equal(run('=MID("a😀b", 2, 1)'), "😀", "characters, not halves of one");
	assert.equal(run('=PROPER("jean—paul o’neil élan café-crème straße")'), "Jean—Paul O’Neil Élan Café-Crème Straße");
});

test("ROUNDUP and ROUNDDOWN keep large and long numbers, and snap only float error", () => {
	const run = (formula) => evaluateFormulaExpression(formula, { reference() {}, range() {} });
	assert.deepEqual(["=ROUNDUP(1.1, 2)", "=ROUNDUP(0.07, 2)", "=ROUNDDOWN(1.15, 2)", "=ROUNDDOWN(4.35, 2)"].map(run), [1.1, 0.07, 1.15, 4.35]);
	assert.equal(run("=ROUNDDOWN(5000000000000003, 0)"), 5000000000000003);
	assert.equal(run("=ROUNDDOWN(99999999.99999999, 8)"), 99999999.99999999);
	assert.equal(run("=ROUNDUP(123456789.123456789, 8)"), 123456789.12345679);
	assert.equal(run("=ROUNDUP(2.5, -400)"), "#NUM!");
	assert.equal(run("=ROUNDUP(2.5, 400)"), 2.5);
	assert.deepEqual(["=ROUNDUP(0.0000001, 2)", "=ROUNDDOWN(0.0000001, 2)", "=ROUNDUP(-0.0000001, 2)"].map(run), [0.01, 0, -0.01], "a small value still rounds up");
});

test("TODAY and NETWORKDAYS", () => {
	const resolvers = { reference: () => "", range: () => ["2026-12-25", "", "2026-12-26"] };
	const run = (formula) => evaluateFormulaExpression(formula, resolvers);
	const day = (now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	const before = day(new Date());
	const today = run("=TODAY()");
	assert.ok([before, day(new Date())].includes(today), "today, even across midnight");
	assert.equal(run("=TODAY(1)"), "#FORMULA!");
	// Monday 2026-12-21 to Friday 2027-01-01: ten weekdays.
	assert.equal(run('=NETWORKDAYS("2026-12-21", "2027-01-01")'), 10);
	assert.equal(run('=NETWORKDAYS("2027-01-01", "2026-12-21")'), -10);
	assert.equal(run('=NETWORKDAYS("2026-12-26", "2026-12-27")'), 0, "a weekend");
	assert.equal(run('=NETWORKDAYS("2026-12-21", "2027-01-01", H1:H3)'), 9, "Christmas falls on a Friday; the Saturday holiday was not a working day");
	assert.equal(run('=NETWORKDAYS("1969-12-29", "1970-01-09")'), 10, "across the counting start");
	assert.equal(run('=NETWORKDAYS("soon", "2027-01-01")'), "#VALUE!");
});

test("reads cells and ranges on another worksheet, quoted when the name has spaces", () => {
	const sheets = { quotas: { B2: 120000, B3: 95000, A2: "Avery", A3: "Blake" }, "q4 targets": { A1: 7 } };
	const read = (sheet, reference) => sheets[sheet.toLowerCase()]?.[reference.replaceAll("$", "")] ?? "#REF!";
	const resolvers = {
		reference: () => 0,
		range: () => [],
		sheetReference: read,
		sheetRange: (sheet, start, end) => {
			const from = parseCellReference(start); const to = parseCellReference(end);
			const values = [];
			for (let row = from.globalRow; row <= to.globalRow; row += 1) for (let column = from.column; column <= to.column; column += 1) values.push(read(sheet, `${String.fromCharCode(65 + column)}${row}`));
			return values;
		},
	};
	assert.equal(evaluateFormulaExpression("=Quotas!B2*2", resolvers), 240000);
	assert.equal(evaluateFormulaExpression("=SUM(Quotas!B2:B3)", resolvers), 215000);
	assert.equal(evaluateFormulaExpression("='Q4 targets'!A1+1", resolvers), 8);
	assert.equal(evaluateFormulaExpression("=Quotas!$B$3", resolvers), 95000);
	assert.equal(evaluateFormulaExpression('=XLOOKUP("Blake", Quotas!A2:A3, Quotas!B2:B3)', resolvers), 95000);
	assert.equal(evaluateFormulaExpression("=Missing!A1", resolvers), "#REF!");
	assert.equal(evaluateFormulaExpression("=Quotas!B2", { reference: () => 0 }), "#REF!", "no sheets to read");
	assert.equal(evaluateFormulaExpression("=Quotas!B2:B3", resolvers), "#VALUE!", "a range alone is not a value");
	assert.deepEqual(tokenizeFormula("'It''s'!A1").map((token) => [token.type, token.sheet]), [["sheetcell", "It's"]]);
});

test("whole columns on another worksheet are read as one range", () => {
	const asked = [];
	const resolvers = {
		reference: () => 0,
		range: () => [],
		sheetRange: (sheet, start, end) => {
			asked.push(`${sheet}!${start}:${end}`);
			return start === "A" ? ["Region", "East", "West"] : ["Quota", 100, 200];
		},
	};
	assert.equal(evaluateFormulaExpression('=XLOOKUP("West", Quotas!A:A, Quotas!$B:$B)', resolvers), 200);
	assert.equal(evaluateFormulaExpression('=XLOOKUP("West|200", Quotas!A:A&"|"&Quotas!B:B, Quotas!B:B)', resolvers), 200, "two columns joined, as one key");
	assert.equal(evaluateFormulaExpression('=XLOOKUP("east|100", Quotas!A:A&"|"&Quotas!B:B, Quotas!A:A&"!")', resolvers), "East!", "results can be joined too");
	assert.equal(evaluateFormulaExpression('=XLOOKUP("x", Quotas!A:A&D1:D2, Quotas!B:B)', resolvers), "#VALUE!", "ranges of different sizes");
	asked.length = 0;
	assert.equal(evaluateFormulaExpression("=SUM(Quotas!B:B)", resolvers), 300);
	assert.deepEqual(asked, ["Quotas!B:B"]);
	assert.deepEqual(tokenizeFormula("'Q4 targets'!A:C").map((token) => [token.type, token.start, token.end]), [["sheetrange", "A", "C"]]);
});

test("a conditional aggregate over another sheet's whole columns asks for that sheet's totals", () => {
	const asked = [];
	const resolvers = {
		sheetColumns: (sheet, start, end) => ({ wholeColumns: { start, end }, sheet: `id:${sheet}` }),
		sheetRange: () => { throw new Error("#REF!"); },
		conditional: (question) => { asked.push(question); return { rows: 3, numbers: 3, sum: 42 }; },
		reference: () => "West",
	};
	assert.equal(evaluateFormulaExpression("=SUMIFS('Worksheet 1'!E:E, 'Worksheet 1'!C:C, A2)", resolvers), 42);
	assert.deepEqual(asked[0], { measure: "sum", conditions: [{ column: "C", criterion: "West" }], sum: "E", sheet: "id:Worksheet 1" });
	assert.equal(evaluateFormulaExpression("=COUNTIFS(Orders!C:C, \"West\")", resolvers), 3);
	assert.equal(evaluateFormulaExpression("=SUMIFS(Orders!E:E, C:C, \"West\")", { ...resolvers, columns: () => [] }), "#VALUE!", "ranges on two sheets are not one table");
	// SUM and the other whole-column aggregates total another table where it lives too.
	assert.equal(evaluateFormulaExpression("=SUM(Orders!E:E)", resolvers), 42);
	assert.deepEqual(asked.at(-1), { conditions: [], sum: "E", sheet: "id:Orders" });
	assert.equal(evaluateFormulaExpression("=AVERAGE(Orders!E:E)", resolvers), 14);
	assert.equal(evaluateFormulaExpression("=COUNT(Orders!E:E)", resolvers), 3);
	assert.equal(evaluateFormulaExpression("=SUM(Orders!E:F)", resolvers), "#VALUE!", "one column at a time");
	assert.equal(evaluateFormulaExpression("=SUM(Orders!E:E, 1)", resolvers), "#VALUE!");
	assert.equal(evaluateFormulaExpression("=SUM(Orders!E:E)", { ...resolvers, sheetColumns: () => [1, 2, 3] }), 6, "a blank sheet's cells are summed as they are");
	assert.equal(evaluateFormulaExpression("=CONCAT(Orders!E:E)", resolvers), "#REF!", "other functions read a sheet's cells as before");
});

test("a date moves by days and two dates are days apart", () => {
	const cells = { A1: "2026-10-27", B1: "2026-10-01" };
	const run = (formula) => evaluateFormulaExpression(formula, { reference: (name) => cells[name], range: () => [] });
	assert.equal(run("=A1 + 7"), "2026-11-03");
	assert.equal(run("=7 + A1"), "2026-11-03");
	assert.equal(run("=A1 - WEEKDAY(A1, 2) + 1"), "2026-10-26", "the Monday of its week");
	assert.equal(run("=A1 - B1"), 26);
	assert.equal(run("=A1 - 0.5"), "2026-10-26", "part of a day rounds down, as a date has none");
	assert.equal(run("=A1 + B1"), "#VALUE!");
});

test("RANK, LARGE, SMALL, PERCENTILE, QUARTILE and PERCENTRANK rank a range as a spreadsheet does", () => {
	const data = [7, 3, 9, 3, "text", null, 5];
	const resolvers = { reference: () => 0, range: (start, end) => (start === "D1" && end === "D7" ? data : []) };
	const run = (formula) => {
		try {
			return evaluateFormulaExpression(formula, resolvers);
		} catch (error) {
			return error.message;
		}
	};
	assert.deepEqual(["=RANK(5, D1:D7)", "=RANK(3, D1:D7)", "=RANK(3, D1:D7, 1)", "=RANK.EQ(9, D1:D7)", "=RANK(4, D1:D7)"].map(run), [3, 4, 1, 1, "#N/A"], "ties share a rank; text and blanks are left out");
	assert.deepEqual(["=LARGE(D1:D7, 1)", "=LARGE(D1:D7, 2)", "=SMALL(D1:D7, 2)", "=SMALL(D1:D7, 6)"].map(run), [9, 7, 3, "#NUM!"]);
	assert.deepEqual(["=PERCENTILE(D1:D7, 0.5)", "=PERCENTILE(D1:D7, 0.9)", "=PERCENTILE.INC(D1:D7, 1)", "=PERCENTILE(D1:D7, 1.5)"].map(run).map((value) => (typeof value === "number" ? Math.round(value * 1e9) / 1e9 : value)), [5, 8.2, 9, "#NUM!"]);
	assert.deepEqual(["=QUARTILE(D1:D7, 1)", "=QUARTILE.INC(D1:D7, 3)", "=QUARTILE(D1:D7, 5)"].map(run), [3, 7, "#NUM!"]);
	assert.deepEqual(["=PERCENTRANK(D1:D7, 5)", "=PERCENTRANK(D1:D7, 3)", "=PERCENTRANK.INC(D1:D7, 8)", "=PERCENTRANK(D1:D7, 6, 2)", "=PERCENTRANK(D1:D7, 10)"].map(run), [0.5, 0, 0.875, 0.62, "#N/A"], "between two values it is interpolated, then cut to its digits");
	assert.equal(run("=RANK(1)"), "#FORMULA!");
});

test("TEXT writes thousands, millions and billions", () => {
	const run = (expression) => evaluateFormulaExpression(expression, () => null);
	for (const [expression, expected] of Object.entries({
		'=TEXT(705600000000,"$#,##0.0,,,")': "$705.6",
		'=TEXT(1234567,"0.00,,")': "1.23",
		'=TEXT(18500,"$#,##0.0,K")': "$18.5K",
		'=TEXT(-1234567890,"$#,##0.0,, M")': "-$1,234.6 M",
		'=TEXT(-1000,"0.0,,,")': "0.0",
		'=REGEXTEST("Open","^Op")': true,
	})) assert.equal(run(expression), expected, expression);
	assert.equal(run('=TEXT(705600000000,"$#,##0.0,,,""bn""")'), "$705.6bn");
});

test("a value still on its way is waited for, and a long stretch of another sheet is totalled there", () => {
	const busy = () => { throw new Error("#BUSY!"); };
	assert.equal(evaluateFormulaExpression("=IFERROR(Orders!B2, 0)", { sheetReference: busy }), "#BUSY!");
	assert.equal(evaluateFormulaExpression("=IFERROR(Orders!B2, 0)", { sheetReference: () => { throw new Error("#REF!"); } }), 0);
	const resolvers = { sheetRange: () => [1, 2], sheetRows: () => [40, 2] };
	assert.equal(evaluateFormulaExpression("=SUM(Orders!B2:B9000)", resolvers), 42);
	assert.equal(evaluateFormulaExpression('=TEXTJOIN("-", TRUE, Orders!B2:B9000)', resolvers), "1-2");
});

test("a median, quartile or percentile of a long range or a whole column is worked out where the data lives", () => {
	const asked = [];
	const estimates = [];
	const answer = (question) => { asked.push(question); return { totals: { numbers: 9, percentiles: [question.at(-1) * 100], percentilesApproximate: true } }; };
	const resolvers = {
		reference: () => 0.9, range: () => [1, 2, 9], sheetRange: () => [1],
		columns: (...question) => answer(question), rows: (...question) => answer(question), sheetRows: (...question) => answer(question),
		sheetColumns: (sheet, start, end) => ({ wholeColumns: { start, end }, sheet: "s1" }),
		conditional: (question) => { asked.push(question); return { percentiles: [question.want * 100] }; },
		approximate: () => estimates.push(true),
	};
	const run = (expression) => evaluateFormulaExpression(expression, resolvers);
	assert.equal(run("=MEDIAN(E:E)"), 50);
	assert.deepEqual(asked.at(-1), ["E", "E", 0.5]);
	assert.equal(run("=QUARTILE(E1:E90000, 3)"), 75);
	assert.equal(run("=PERCENTILE(E1:E90000, A1) + 1"), 91, "the share may come from a cell");
	assert.equal(run("=MEDIAN(Orders!E2:E90000)"), 50);
	assert.equal(estimates.length, 4, "an estimate says so");
	assert.equal(run("=MEDIAN(Orders!E:E)"), 50);
	assert.deepEqual(asked.at(-1), { conditions: [], sum: "E", want: 0.5, sheet: "s1" });
	assert.equal(estimates.length, 4, "an exact answer does not");
	const count = asked.length;
	assert.equal(run("=PERCENTILE(E:E, 2)"), "#NUM!");
	assert.equal(asked.length, count, "nothing is asked for a share out of range");
	assert.equal(run("=MEDIAN(E1:E3, A1)"), 1.5, "several arguments are read from their cells");
	assert.equal(evaluateFormulaExpression("=MEDIAN(E:E)", { ...resolvers, columns: () => ({ totals: { percentiles: [null] } }) }), "#NUM!");
	assert.equal(evaluateFormulaExpression("=MEDIAN(E:E)", { ...resolvers, columns: () => [4, 5, 6] }), 5, "loaded cells are worked out here");
});

// scale (round 34): standard deviations, COUNTA and lookups stopped at the loaded cells.
test("STDEV, VAR and COUNTA have a spreadsheet's meaning, over cells, totals and both together", () => {
	const all = [2, 4, 4, 4, 5, 5, 7, 9];
	const totalsOf = (numbers) => {
		const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
		return { rows: numbers.length + 3, count: numbers.length + 1, numbers: numbers.length, sum: average * numbers.length, deviations: numbers.reduce((sum, value) => sum + (value - average) ** 2, 0) };
	};
	const asked = [];
	const resolvers = {
		reference: () => 0,
		range: (start) => (start === "A1" ? [...all, "text", null, ""] : start === "B1" ? all.slice(0, 3) : start === "C1" ? [5] : [null, "text"]),
		columns: (start, end, want) => { asked.push(want); return { totals: start === "E" ? totalsOf(all) : totalsOf(all.slice(3)) }; },
		sheetRange: () => [],
		sheetRows: (sheet, start, end, want) => { asked.push(want); return { totals: totalsOf(all) }; },
		sheetColumns: (sheet, start, end) => ({ wholeColumns: { start, end }, sheet: "s1" }),
		conditional: (question) => { asked.push(question.want); return totalsOf(all); },
	};
	const run = (expression) => { const value = evaluateFormulaExpression(expression, resolvers); return typeof value === "number" ? Math.round(value * 1e9) / 1e9 : value; };
	const sample = Math.round(Math.sqrt(32 / 7) * 1e9) / 1e9;
	assert.deepEqual(["=STDEV.P(A1:A11)", "=STDEVP(A1:A11)", "=STDEV.S(A1:A11)", "=STDEV(A1:A11)", "=VAR.P(A1:A11)", "=COUNTA(A1:A11)"].map(run), [2, 2, sample, sample, 4, 9]);
	assert.equal(asked.length, 0);
	assert.deepEqual(["=STDEV.P(E:E)", "=STDEV.S(E:E)", "=VAR.P(Orders!E2:E90000)", "=STDEV(Orders!E:E)"].map(run), [2, sample, 4, sample]);
	assert.deepEqual(asked, Array(4).fill({ spread: true }));
	assert.equal(run("=STDEV.P(B1:B3, F:F)"), 2, "cells and a column's total count as one list");
	assert.deepEqual(["=COUNTA(E:E)", "=COUNTA(Orders!E:E)"].map(run), [9, 9], "every cell that is not blank, text too");
	assert.deepEqual([asked.at(-1), asked.at(-2)], [undefined, undefined]);
	assert.deepEqual(["=STDEV.S(C1:C1)", "=STDEV.P(C1:C1)", "=VAR.P(D1:D2)", "=COUNTA(D1:D2)"].map(run), ["#DIV/0!", 0, "#DIV/0!", 1]);
});

test("LARGE and SMALL over a whole column or a long range ask for that number alone", () => {
	const asked = [];
	const answer = (value) => (...question) => { asked.push(question.at(-1)); return { totals: { nthNumber: value } }; };
	const resolvers = {
		reference: () => 3, range: () => [1, 2, 9], columns: answer(70), rows: answer(71), sheetRows: answer(72), sheetRange: () => [4],
		sheetColumns: (sheet, start, end) => ({ wholeColumns: { start, end }, sheet: "s1" }),
		conditional: (question) => { asked.push(question.want); return { nthNumber: null }; },
	};
	const run = (expression) => evaluateFormulaExpression(expression, resolvers);
	assert.deepEqual(["=LARGE(E:E, A1)", "=SMALL(E1:E90000, 1.2)", "=LARGE(Orders!E1:E90000, 1)"].map(run), [70, 71, 72]);
	assert.deepEqual(asked, [{ nth: 3, largest: true }, { nth: 2, largest: false }, { nth: 1, largest: true }]);
	assert.equal(run("=LARGE(Orders!E:E, 5)"), "#NUM!", "fewer numbers than that");
	assert.equal(run("=LARGE(E:E, 0)"), "#NUM!");
	assert.equal(asked.length, 4, "which is not asked");
	assert.equal(evaluateFormulaExpression("=LARGE(E:E, 2)", { ...resolvers, columns: () => [4, 5, 6] }), 5);
});

test("a lookup in whole columns of another sheet asks there, and what lookups do not do says so", () => {
	const asked = [];
	const refused = [];
	const resolvers = {
		reference: () => 0, range: () => [1, 2, 3], refused: ({ summary }) => refused.push(summary),
		sheetLookup: (sheet, start, end) => (sheet === "Small" ? (start === "A" ? ["x", "y"] : [1, 2]) : { wholeColumns: { start, end }, sheet }),
		sheetRange: () => { throw new Error("#REF!"); },
		lookup: (question) => { asked.push(question); return question.value === "x" ? { found: true, values: [42] } : { found: false }; },
	};
	const run = (expression) => evaluateFormulaExpression(expression, resolvers);
	assert.deepEqual(['=XLOOKUP("x", Big!A:A, Big!E:E)', '=XLOOKUP("z", Big!A:A, Big!E:E, "none")', '=VLOOKUP("x", Big!A:E, 5, FALSE)', '=XLOOKUP("y", Small!A:A, Small!E:E)'].map(run), [42, "none", 42, 2]);
	assert.deepEqual(asked, [{ column: "A", value: "x", returns: ["E"], sheet: "Big" }, { column: "A", value: "z", returns: ["E"], sheet: "Big" }, { column: "A", value: "x", returns: ["E"], sheet: "Big" }]);
	assert.equal(run('=XLOOKUP("x", Big!A:A, Other!E:E)'), "#VALUE!", "a row of one table has no place in another");
	const modes = ['=XLOOKUP(2, A:A, E:E, 0, -1)', '=XLOOKUP(2, A1:A3, E1:E3, 0, 1)', '=XLOOKUP("R*", A:A, E:E, 0, 2)', '=XLOOKUP(2, A:A, E:E, 0, 0, -1)', "=VLOOKUP(2, A:E, 2)", "=MATCH(2, A:A)"];
	assert.deepEqual(modes.map(run), Array(6).fill("#VALUE!"), "never a wrong answer or #N/A");
	assert.equal(refused.length, 6);
	assert.match(refused[0], /finds exact matches only/);
	assert.equal(asked.length, 3);
});

// A long range is searched through an index; it must find what reading it
// through finds, whatever mix of values it holds.
test("a long range searched many times gives the answers of one read through", () => {
	const odd = ["", null, undefined, " ", "0", 0, "west", "West ", "WEST", "1", 1, "1.0", "01", "1e0", true, "true", false, "ß", "SS", "ſ", "s", "İ", "a*", "a?b", "#N/A", "2024-01-05", -0, "-0", "0x1", 12.5, "12.50"];
	const long = Array.from({ length: 400 }, (_, index) => odd[(index * 7) % odd.length]);
	const short = long.slice(0, 90);
	const sums = long.map((_, index) => index);
	const both = (expression, cells) => {
		const ranges = { A: cells, B: sums.slice(0, cells.length) };
		const table = cells.flatMap((cell, index) => [cell, index]);
		return evaluateFormulaExpression(expression, { reference: () => "", range: (start, end) => (start[0] === end[0] ? ranges[start[0]] : table) });
	};
	for (const value of [...odd, "gone", "=west", "<>1", ">1", "=", "<>", "a~*", "s*", "=0"]) {
		const text = typeof value === "string" ? `"${value}"` : value === null || value === undefined ? '""' : typeof value === "boolean" ? String(value).toUpperCase() : `(${value})`;
		for (const form of [`=XLOOKUP(${text},A1:A9,B1:B9,"none")`, `=XLOOKUP(${text},A1:A9,B1:B9,"none",0,-1)`, `=MATCH(${text},A1:A9,0)`, `=VLOOKUP(${text},A1:B9,2,FALSE)`, `=COUNTIF(A1:A9,${text})`, `=SUMIFS(B1:B9,A1:A9,${text},B1:B9,"<300")`]) {
			// Fresh lists are read through; the second and third time through them, indexed.
			for (const cells of [long, short]) {
				const plain = both(form, [...cells]);
				both(form, cells);
				assert.equal(both(form, cells), plain, `${form} over ${cells.length}`);
			}
		}
	}
});

test("INDEX with MATCH over whole columns is the lookup XLOOKUP is", () => {
	const asked = [];
	const refused = [];
	const run = (formula) => evaluateFormulaExpression(formula, {
		lookup: (question) => { asked.push(question); return question.value === "none" ? { found: false } : { found: true, values: [question.returns[0]] }; },
		sheetLookup: (sheet, start, end) => (sheet === "Small" ? Object.assign([1, 2, 3], { width: 1 }) : { wholeColumns: { start, end }, sheet: `id ${sheet}` }),
		sheetReference: (sheet, reference) => `${sheet} ${reference}`, sheetRange: () => [],
		refused: (why) => { refused.push(why.summary); },
	});
	assert.equal(run('=INDEX(E:E, MATCH("x", A:A, 0))'), "E");
	assert.equal(run('=INDEX(Orders!E:E, MATCH("x", Orders!A:A, 0))'), "E");
	assert.equal(run('=INDEX(Orders!C:F, MATCH("x", Orders!A:A, 0), 2)'), "D");
	assert.deepEqual(asked, [
		{ column: "A", value: "x", returns: ["E"] }, { column: "A", value: "x", returns: ["E"], sheet: "id Orders" }, { column: "A", value: "x", returns: ["D"], sheet: "id Orders" },
	]);
	assert.equal(run('=IFERROR(INDEX(E:E, MATCH("none", A:A, 0)), "gone")'), "gone");
	assert.equal(run('=INDEX(E:E, MATCH("none", A:A, 0))'), "#N/A");
	assert.equal(run("=INDEX(Orders!E:E, 5000000)"), "Orders E5000000", "one cell is read as one cell");
	assert.equal(run("=INDEX(Orders!E:E, MATCH(3, Small!A:A, 0))"), "Orders E3");
	assert.equal(run('=INDEX(C:D, MATCH("x", A:A, 0), 3)'), "#REF!");
	asked.length = 0;
	// Only exactly matched, and on one table.
	for (const formula of ['=INDEX(E:E, MATCH("x", A:A))', '=INDEX(Orders!E:E, MATCH("x", A:A, 0))', '=INDEX(Small!E:E, MATCH("x", Orders!A:A, 0))']) assert.equal(run(formula), "#VALUE!", formula);
	assert.equal(refused.length, 3);
	assert.deepEqual(asked, []);
});

test("COUNTUNIQUE counts the different values, and COUNTA(UNIQUE()) is the same", () => {
	const wants = [];
	const run = (formula, cells = []) => evaluateFormulaExpression(formula, {
		reference: () => 7, range: () => cells,
		columns: (start, end, want) => { wants.push([start, want]); return { totals: { count: 9, numbers: 0, distinct: 4 } }; },
		sheetColumns: (sheet, start, end) => ({ wholeColumns: { start, end }, sheet }), sheetRange: () => [],
		conditional: (question) => { wants.push(question); return { rows: 9, distinct: 5 }; },
		refused: () => {},
	});
	const cells = ["West", "west", "West", "", null, 5, "5.00", "5", "007", "7", " x"];
	assert.equal(run("=COUNTUNIQUE(A1:A11)", cells), 6);
	assert.equal(run("=COUNTA(UNIQUE(A1:A11)) + 1", cells), 7);
	assert.equal(run("=COUNTUNIQUE(A1:A11, B1)", cells), 6, "several ranges are one list");
	assert.equal(run("=COUNTUNIQUE(C:C)"), 4);
	assert.equal(run("=COUNTA(UNIQUE(C:C))"), 4);
	assert.equal(run("=COUNTUNIQUE(Orders!C:C)"), 5);
	assert.deepEqual(wants, [["C", { distinct: true }], ["C", { distinct: true }], { conditions: [], sum: "C", want: { distinct: true }, sheet: "Orders" }]);
	assert.equal(run("=COUNTUNIQUE(C:C, D:D)"), "#VALUE!", "two columns may share values");
	assert.equal(run("=COUNTA(UNIQUE(A1:A11, TRUE))", cells), "#VALUE!");
	assert.equal(run("=UNIQUE(A1:A11)", cells), "#NAME?");
	assert.equal(run("=COUNTA(A1:A11)", cells), 9);
});

test("ROW, SUBTOTAL and SUMPRODUCT with conditions over ranges", () => {
	const cells = { A1: "West", A2: "East", A3: "west", B1: 1, B2: 2, B3: 4 };
	const range = (start, end) => ["1", "2", "3"].map((row) => cells[start[0] + row]);
	const reasons = [];
	const resolvers = { reference: (reference) => cells[reference] ?? 0, range, rows: range, row: () => 7, refused: (why) => reasons.push(why.summary) };
	const value = (formula) => evaluateFormulaExpression(formula, resolvers);
	assert.equal(value("=ROW()"), 7);
	assert.equal(value("=ROW(C12)+ROW(B3:B9)"), 15);
	assert.equal(value('=SUMPRODUCT((A1:A3="West")*B1:B3)'), 5);
	assert.equal(value('=SUMPRODUCT(--(A1:A3="West"), --(B1:B3>1), B1:B3)'), 4);
	assert.equal(value('=SUMPRODUCT((A1:A3<>"West")*(B1:B3))'), 2);
	assert.equal(value("=SUMPRODUCT(B1:B3, B1:B3)"), 21);
	assert.equal(value("=SUBTOTAL(9, B1:B3)"), 7);
	assert.equal(value("=SUBTOTAL(103, A1:A3, B1:B3)"), 6);
	assert.equal(value("=SUBTOTAL(1, B1:B3)*3"), 7);
	assert.equal(value("=SUBTOTAL(6, B1:B3)"), "#VALUE!");
	assert.match(reasons.at(-1), /SUBTOTAL a function number/);
});

test("columns multiplied together over whole columns are one total asked where the data lives", () => {
	const asked = [];
	const reasons = [];
	const whole = { columns: () => ({ totals: {} }), range: () => [1, 2], conditional: (question) => (asked.push(question), { sum: 70, rows: 9, numbers: 9 }), sheetColumns: (sheet, start, end) => ({ wholeColumns: { start, end }, sheet }), refused: (why) => reasons.push(why.summary) };
	const value = (formula) => evaluateFormulaExpression(formula, whole);
	assert.deepEqual(["=SUMPRODUCT(E:E,F:F)", "=SUMPRODUCT(E:E*F:F)", "=SUM(E:E*F:F)", "=SUM('Worksheet 1'!E:E*'Worksheet 1'!F:F)"].map(value), [70, 70, 70, 70]);
	assert.deepEqual(asked[0], { conditions: [], sum: "E", want: { times: ["F"] } });
	assert.equal(asked[3].sheet, "Worksheet 1");
	assert.equal(value('=SUMPRODUCT((C:C="West")*E:E*F:F)'), 70);
	assert.deepEqual(asked.at(-1), { measure: "sum", conditions: [{ column: "C", criterion: "=West" }], sum: "E", want: { times: ["F"] } });
	// What is not worked out goes into the cell with a reason, not refused as a bad formula.
	for (const formula of ["=SUM(E:E-F:F)", "=SUM(E:E*2)", "=SUM(E:E*F:F+1)", "=SUM(E2:E9*F2:F9)", "=E:E*2"]) assert.equal(value(formula), "#VALUE!", formula);
	assert.match(reasons[0], /calculation over whole columns or ranges/);
});

test("columns multiplied together over loaded cells count text and blanks as nothing", () => {
	const columns = { E: [2, "x", 4], F: [10, 5, null] };
	const cells = { conditional: ({ sum, want }) => ({ cells: [], sums: columns[sum], factors: want.times.map((letters) => columns[letters]) }) };
	assert.equal(evaluateFormulaExpression("=SUMPRODUCT(E:E,F:F)", cells), 20);
});

test("MATCH and XMATCH give the place of a value in a whole column, asked where the data lives", () => {
	const why = [];
	const asked = [];
	const column = { wholeColumns: { start: "C", end: "C" } };
	const options = { range: () => column, refused: (reason) => why.push(reason), lookup: (question) => (asked.push(question), question.value === "x" ? { found: true, values: ["x"], position: 7 } : { found: false }) };
	assert.equal(evaluateFormulaExpression('=XMATCH("x", C:C)', options), 7);
	assert.equal(evaluateFormulaExpression('=MATCH("x", C:C, 0) + 1', options), 8);
	assert.equal(evaluateFormulaExpression('=XMATCH("x", C:C, 0, -1)', options), 7);
	assert.deepEqual(asked.map((question) => [question.position, question.last]), [[true, undefined], [true, undefined], [true, true]]);
	assert.equal(evaluateFormulaExpression('=MATCH("y", C:C, 0)', options), "#N/A");
	// Whether it is there needs no place, so none is asked for.
	asked.length = 0;
	assert.equal(evaluateFormulaExpression('=ISNUMBER(MATCH("x", C:C, 0))', options), true);
	assert.equal(evaluateFormulaExpression('=ISNA(MATCH("y", C:C, 0))', options), true);
	assert.deepEqual(asked.map((question) => question.position), [undefined, undefined]);
	// A table whose rows are in no order has no place to give.
	assert.equal(evaluateFormulaExpression('=MATCH("x", C:C, 0)', { range: () => column, refused: (reason) => why.push(reason), lookup: () => ({ found: true, values: ["x"] }) }), "#VALUE!");
	assert.match(why.at(-1).summary, /cannot number the rows/);
	const cells = ["b", "a", "b"];
	cells.width = 1;
	assert.equal(evaluateFormulaExpression('=XMATCH("b", A1:A3)', { range: () => cells }), 1);
	assert.equal(evaluateFormulaExpression('=XMATCH("b", A1:A3, 0, -1)', { range: () => cells }), 3);
});

test("a range or array as a criterion gives a figure for each value, never 0", () => {
	const data = { A: ["West", "East", "North"], B: [1, 2, 4] };
	const cells = (from, to) => data[from[0]].slice(Number(from.slice(1)) - 1, Number(to.slice(1)));
	const run = (formula) => evaluateFormulaExpression(formula, { range: cells, reference: (at) => cells(at, at)[0] });
	assert.equal(run("=SUM(SUMIFS(B1:B3,A1:A3,A1:A2))"), 3);
	assert.equal(run('=SUM(SUMIFS(B1:B3,A1:A3,{"West","North"}))'), 5);
	assert.equal(run('=SUM(COUNTIF(A1:A3,{"West";"East"}))'), 2);
	assert.equal(run("=MAX(SUMIFS(B1:B3,A1:A3,A1:A3))"), 4);
	assert.equal(run("=SUMIFS(B1:B3,A1:A3,A2:A2)"), 2, "a range of one cell is that cell");
	// A cell holds one value.
	for (const formula of ["=SUMIFS(B1:B3,A1:A3,A1:A2)", '=COUNTIF(A1:A3,{"West","East"})', "=COUNTIFS(A1:A3,A1:A2,B1:B3,B1:B2)", "={1,2}"]) assert.equal(run(formula), "#VALUE!", formula);
});

test("a range where one value is taken is refused, not read as one text", () => {
	const run = (formula) => evaluateFormulaExpression(formula, { range: () => ["ab", "cd"], reference: () => "ab" });
	for (const formula of ["=LEN(A1:A2)", "=UPPER(A1:A2)", "=IF(A1:A2,1,2)", "=ISBLANK(A1:A2)", "=NOT(A1:A2)", '={"a","b"}&"x"', '={"a","b"}="a"', "=XLOOKUP(A1:A2,A1:A2,A1:A2)", "=IFERROR(LEN(A1:A2),0)"]) assert.equal(run(formula), "#VALUE!", formula);
	assert.equal(evaluateFormulaExpression("=AND(A1:A2)", { range: () => [1, 0] }), false);
	assert.equal(evaluateFormulaExpression("=SUM({1,2,-3;4})"), 4);
	assert.equal(evaluateFormulaExpression("=INDEX({5,6,7},2)"), 6);
});
