const test = require("node:test");
const assert = require("node:assert/strict");
const { formulaDiagnostic, formulaSuggestions, helpForMode, insertFormulaSuggestion } = require("./formula-authoring.js");

const columns = [{ key: "NET_SALES", label: "Net Sales", type: "currency" }, { key: "GUESTS", label: "Guests", type: "number" }];

test("suggests mode-aware functions and structured columns", () => {
	assert.equal(formulaSuggestions("=SU", 3, "cell")[0].name, "SUM");
	assert.equal(formulaSuggestions("=SUM", 4, "calculated").length, 0);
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
	assert.deepEqual(names.slice(0, 5), ["SUM", "SUMIF", "SUMIFS", "SUMPRODUCT", "SUBSTITUTE"]);
	assert.ok(names.indexOf("IFERROR") > names.indexOf("SUBSTITUTE"));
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
