const test = require("node:test");
const assert = require("node:assert/strict");
const { formulaDiagnostic, formulaSuggestions, helpForMode, insertFormulaSuggestion } = require("./formula-authoring.js");

const columns = [{ key: "NET_SALES", label: "Net Sales", type: "currency" }, { key: "GUESTS", label: "Guests", type: "number" }];

test("suggests mode-aware functions and structured columns", () => {
	assert.equal(formulaSuggestions("=SU", 3, "cell")[0].name, "SUM");
	assert.equal(formulaSuggestions("=SUM", 4, "calculated")[0].signature, "SUM(column)", "a calculated column sums the whole column");
	assert.equal(formulaSuggestions("=SUMPRODUCT", 11, "calculated").length, 0);
	assert.equal(formulaSuggestions("=[net", 5, "calculated", columns)[0].label, "[Net Sales]");
	assert.equal(helpForMode(formulaSuggestions("=IF", 3, "calculated")[0], "cell").example, '=IF(A1 > 100, "High", "Standard")');
});

test("inserts a function or column at the active token", () => {
	let suggestion = formulaSuggestions("=RO", 3, "calculated", columns)[0];
	assert.deepEqual(insertFormulaSuggestion("=RO", suggestion), { value: "=ROUND(", caret: 7 });
	suggestion = formulaSuggestions("=[gue", 5, "calculated", columns)[0];
	assert.deepEqual(insertFormulaSuggestion("=[gue", suggestion), { value: "=[Guests]", caret: 9 });
});

test("reports precise incomplete and unsupported formula diagnostics", () => {
	assert.deepEqual(formulaDiagnostic("SUM(A1)", "cell"), { state: "error", position: 0, message: "Formulas must start with =" });
	assert.match(formulaDiagnostic("=IF(A1 > 0", "cell").message, /Complete the function/);
	assert.equal(formulaDiagnostic("=RANK.EQ(A1, A1:A3) + PERCENTILE.INC(A1:A3, 0.5)", "cell").state, "ready", "a dotted name is the function it names");
	assert.match(formulaDiagnostic("=RANK.XX(A1, A1:A3)", "cell").message, /Unsupported function RANK\.XX/);
	assert.match(formulaDiagnostic("=UNSAFE(A1)", "cell").message, /UNSAFE.*character 2/);
	assert.equal(formulaDiagnostic("='Pivot (2)'!B2", "cell").state, "ready", "a quoted sheet name with brackets is not a function");
	assert.equal(formulaDiagnostic("=SUM('Q4 (draft'!B2:B9)", "cell").state, "ready", "an unmatched bracket in a sheet name");
	assert.equal(formulaDiagnostic('=CONCAT("total (", A1)', "cell").state, "ready", "words in quoted text are not functions");
	assert.match(formulaDiagnostic("='Pivot (2)'!B2 + NOPE(1)", "cell").message, /NOPE.*character 19/, "positions are kept");
	assert.match(formulaDiagnostic("=[Missing] + 1", "calculated", columns).message, /Unknown column.*character 2/);
	assert.equal(formulaDiagnostic("=ROUND([Net Sales], 2)", "calculated", columns).state, "ready");
});

test("function names that start with the typed text come before descriptions that mention it", () => {
	const names = formulaSuggestions("=SU", 3, "cell").map((item) => item.name);
	assert.deepEqual(names.slice(0, 6), ["SUM", "SUMIF", "SUMIFS", "SUMPRODUCT", "SUBSTITUTE", "SUBTOTAL"]);
});

test("LOOKUP is offered for calculated columns only", () => {
	assert.equal(formulaSuggestions("=LOOK", 5, "calculated")[0].name, "LOOKUP");
	assert.equal(formulaSuggestions("=LOOK", 5, "cell").some((item) => item.name === "LOOKUP"), false);
});

test("a mistyped function or column name suggests the nearest valid one", () => {
	const columns = [{ key: "net_sales", label: "Net sales" }, { key: "region", label: "Region" }];
	const cell = formulaDiagnostic("=SUMM(A1:A3)", "cell");
	assert.equal(cell.suggestion, "SUM");
	assert.match(cell.message, /Unsupported function SUMM at character 2\. Did you mean SUM\?/);
	const column = formulaDiagnostic("=[Net sale] * 2", "calculated", columns);
	assert.equal(column.suggestion, "Net sales");
	assert.match(column.message, /Did you mean \[Net sales\]\?/);
	assert.equal(formulaDiagnostic("=QWERTYUIOP(1)", "cell").suggestion, "", "nothing close, no suggestion");
	assert.doesNotMatch(formulaDiagnostic("=QWERTYUIOP(1)", "cell").message, /Did you mean/);
});

test("Enter closes the parentheses a formula left open", () => {
	const { closedFormula } = globalThis.GridlineFormulaAuthoring;
	assert.equal(closedFormula("=SUM(Targets!C:C"), "=SUM(Targets!C:C)");
	assert.equal(closedFormula("=ROUND(SUM(A2:A9), 2"), "=ROUND(SUM(A2:A9), 2)");
	assert.equal(closedFormula("=SUM("), "=SUM(", "an empty function is still being written");
	assert.equal(closedFormula('=COUNTIF(A:A, "x'), '=COUNTIF(A:A, "x', "open quotes stay as they are");
	assert.equal(closedFormula("=SUM(A2))"), "=SUM(A2))", "a stray ) is an error to show");
	assert.equal(closedFormula("=A2+1"), "=A2+1");
});

test("no function suggestions inside a reference or quoted text", () => {
	const { formulaSuggestions } = globalThis.GridlineFormulaAuthoring;
	const after = (text) => formulaSuggestions(text, text.length, "cell").map((item) => item.name);
	assert.deepEqual(after("=SUM(Targets!C:C"), [], "C after a colon is a column");
	assert.deepEqual(after("=SUM(Targets!C"), [], "C after a sheet's ! is a column");
	assert.deepEqual(after("=$B"), []);
	assert.deepEqual(after('=COUNTIF(A:A, "Co'), []);
	assert.ok(after("=SUM(A2, CO").includes("COUNT"), "a name after a comma is still a function");
	assert.deepEqual(after("=LOOKUP("), [], "after a bracket, only the help of LOOKUP shows");
	assert.deepEqual(after("=A1+"), [], "nor after an operator");
	assert.ok(after("=").includes("SUM"), "at the start, the functions are offered");
});

test("a calculated column that does arithmetic on a text column is stopped with the reason", () => {
	const columns = [{ key: "target_sales", label: "Target sales", type: "currency" }, { key: "region", label: "Region", type: "text" }, { key: "business_date", label: "Business date", type: "date" }];
	const check = (formula) => formulaDiagnostic(formula, "calculated", columns);
	const divided = check("=[TARGET_SALES] / [Region]");
	assert.equal(divided.state, "error");
	assert.equal(divided.position, 18);
	assert.match(divided.message, /^Region is text, and \/ needs numbers/);
	assert.match(check("=-[Region]").message, /Region is text, and - needs numbers/);
	assert.match(check("=[Business date] * 2").message, /Business date is a date, and \* needs numbers/);
	for (const fine of ['=[Region] & " - " & [Target sales]', '=IF([Region]="West", [Target sales]*2, 0)', "=[Business date] + 7", "=LEN([Region]) * 2", '="a-[Region]"']) {
		assert.equal(check(fine).state, "ready", fine);
	}
});

test("NTILE is offered in a calculated column, not in a cell", () => {
	assert.equal(formulaDiagnostic("=WITHIN(NTILE([Pay], 4), [Department])", "calculated", [{ key: "pay", label: "Pay", type: "currency" }, { key: "department", label: "Department", type: "text" }]).state, "ready");
	assert.equal(formulaDiagnostic("=NTILE(A1:A9, 4)", "cell").state, "error");
});

test("brackets inside quoted text are text, not columns", () => {
	assert.equal(formulaDiagnostic('=[Net Sales]&" [new]"', "calculated", columns).state, "ready");
	assert.equal(formulaDiagnostic('=[Guests]&" ""[old]"" [new"', "calculated", columns).state, "ready");
	assert.match(formulaDiagnostic('=" [new]"&[Nope]', "calculated", columns).message, /Unknown column \[Nope\] at character 11/);
	assert.deepEqual(formulaSuggestions('=[Guests]&" [n', 14, "calculated", columns), [], "no columns offered inside quotes");
	assert.equal(formulaSuggestions('=" [new]"&[net', 14, "calculated", columns)[0].label, "[Net Sales]");
});

test("a calculated column may use INDEX around TEXTSPLIT, and nowhere else", () => {
	const columns = [{ key: "campaign", label: "Campaign" }];
	assert.equal(formulaDiagnostic('=INDEX(TEXTSPLIT([Campaign], "_"), 2)', "calculated", columns).state, "ready");
	assert.equal(formulaDiagnostic('=UPPER(index( textsplit([Campaign], "_"), 2))', "calculated", columns).state, "ready");
	assert.match(formulaDiagnostic("=INDEX([Campaign], 2)", "calculated", columns).message, /INDEX at character 2 works only around TEXTSPLIT/);
});

test("UNIQUE is taken only where its values are counted", () => {
	assert.equal(formulaDiagnostic("=COUNTA( unique(C:C))", "cell").state, "ready");
	assert.equal(formulaDiagnostic("=COUNTUNIQUE(C:C)", "cell").state, "ready");
	assert.match(formulaDiagnostic("=SUM(UNIQUE(C:C))", "cell").message, /UNIQUE at character 6 works only inside COUNTA/);
	assert.equal(formulaDiagnostic("=COUNTUNIQUE([Net Sales])", "calculated", columns).state, "error");
});

test("FILTER, SORT and UNIQUE say what to use instead", () => {
	assert.match(formulaDiagnostic("=FILTER(A1:A9, B1:B9>1)", "cell").message, /list of rows.*column filters/);
	assert.match(formulaDiagnostic("=SORT(A1:A9)", "cell").message, /Sort the sheet from a column's heading/);
	assert.match(formulaDiagnostic("=UNIQUE(A1:A9)", "cell").message, /Unique rows/);
});

test("conditional functions a calculated column does not take say to use WITHIN", () => {
	for (const name of ["AVERAGEIFS", "SUMIFS"]) assert.match(formulaDiagnostic(`=${name}([Net Sales],[Net Sales],">1")`, "calculated", columns).message, /use WITHIN, such as WITHIN\(/, name);
});

test("on a blank sheet a list function is a whole formula to enter", () => {
	assert.equal(formulaDiagnostic("=SORT(UNIQUE('Worksheet 1'!C:C))", "cell", [], { lists: true }).state, "ready");
	assert.equal(formulaDiagnostic("=TAKE(SORT(Orders!A:B, 2, -1), 5)", "cell", [], { lists: true }).state, "ready");
	assert.equal(formulaDiagnostic("=SORT(Orders!A:A)", "cell").state, "error");
	assert.equal(formulaDiagnostic("=FILTER(Orders!A:A", "cell", [], { lists: true }).state, "incomplete");
});

test("a whole list named by its first cell (A5#) is refused, saying why", () => {
	// A conditional total takes one as its criteria, one figure for each value.
	assert.equal(formulaDiagnostic("=COUNTIF(Orders!A:A, A5#)", "cell", [], { lists: true }).state, "ready");
	const found = formulaDiagnostic("=LEN(A5#)", "cell", [], { lists: true });
	assert.equal(found.state, "error");
	assert.match(found.message, /A5# .*read by SUM.*only.*such as A5/);
	assert.equal(formulaDiagnostic('=COUNTIF(A1:A4, "A5#")', "cell").state, "ready");
});

test("SUM, ROWS and the like take a list of another worksheet, written in them or by its first cell", () => {
	for (const formula of ["=SUM(TAKE(SORT(FILTER('Worksheet 1'!E:E,'Worksheet 1'!C:C=\"West\"),1,-1),10))", "=ROWS(UNIQUE(Orders!C:C))", "=COUNTA(FILTER(Orders!A:A, Orders!E:E>1))", "=AVERAGE(A1#)", "=ROUND(SUM(C1#), 2)"]) {
		assert.equal(formulaDiagnostic(formula, "cell", [], { lists: true }).state, "ready", formula);
	}
	for (const formula of ["=A1#+1", "=SUM(A1#*2)", "=LEN(FILTER(Orders!A:A, Orders!E:E>1))", "=INDEX(FILTER(A1:A9, B1:B9>1), 1)"]) {
		assert.equal(formulaDiagnostic(formula, "cell", [], { lists: true }).state, "error", formula);
	}
});
