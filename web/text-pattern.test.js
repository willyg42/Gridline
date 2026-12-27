const test = require("node:test");
const assert = require("node:assert/strict");
const { extract, limits, matches, replace } = require("./text-pattern.js");
const { evaluateFormulaExpression } = require("./formula-engine.js");

const run = (expression) => evaluateFormulaExpression(expression, { reference: () => "summer_2026_email_US", range: () => ["a", "b", "c"] });

test("patterns match as the warehouse's do", () => {
	assert.equal(matches("AB-120", "^[A-Z]+-\\d+$"), true);
	assert.equal(matches("ab-120", "^[A-Z]+-\\d+$"), false, "case is respected");
	assert.equal(extract("order 1042 of 77", "\\d+"), "1042");
	assert.equal(extract("utm_source=mail&x=1", "utm_source=([^&]*)"), "mail", "the first group, when there is one");
	assert.equal(extract("abcd", "a|ab|abcd"), "a", "the first choice that matches, not the longest");
	assert.equal(extract("aXbXc", ".*X"), "aXbX", "repeats take as much as they can");
	assert.equal(extract("a", "(b)?a"), "", "a group left out is empty");
	assert.equal(extract("none", "\\d"), null);
	assert.equal(extract("a cat sat", "\\bs\\w{2}\\b"), "sat");
	assert.equal(extract("😀x", "^.x"), "😀x", "a character is one character");
	assert.equal(matches("a\nb", "a.b"), false, "a dot stops at a line's end");
	assert.equal(extract("x]y-z", "[\\]-]"), "]");
	assert.equal(replace("2026-10-05", "(\\d+)-(\\d+)-(\\d+)", "$2/$3/$1"), "10/05/2026");
	assert.equal(replace("a.b.c", "\\.", "$$"), "a$b$c");
	assert.equal(replace("a1b22", "[^0-9]+", ""), "122");
	assert.equal(replace("baaac", "a*", "x"), "xbxcx", "an empty match right after another is passed over");
	assert.equal(replace("cost 5", "\\d", "$ off"), "cost $ off");
});

test("a pattern outside what the warehouse reads is refused", () => {
	for (const pattern of ["", "(", ")", "a)", "[", "[]", "[z-a]", "[a[b]", "[\\w-.]", "*a", "a**", "a+?", "a{", "a{2,1}", "a{101}", "^*", "\\", "\\1", "\\q", "(?:a)", "(?=a)", "((((((((((a))))))))))", "((a{50}){50}){50}", "a".repeat(limits.pattern + 1)]) {
		assert.throws(() => matches("a", pattern), /#VALUE!/, pattern);
	}
	assert.throws(() => replace("a", "a", "$1"), /#VALUE!/, "a group the pattern does not have");
	assert.throws(() => matches("x".repeat(limits.text + 1), "x"), /#VALUE!/);
});

test("no pattern can hold the browser up", () => {
	const started = Date.now();
	const text = "a".repeat(limits.text);
	for (const pattern of ["(a+)+b", "(a|a)*b", "(a*)*b", "a{0,100}a{0,100}b"]) {
		// Past the work one cell may take it stops with an error.
		try { matches(text, pattern); } catch (error) { assert.equal(error.message, "#VALUE!"); }
		try { replace(text, `${pattern}|a`, "b"); } catch (error) { assert.equal(error.message, "#VALUE!"); }
	}
	assert.ok(Date.now() - started < 20_000, `${Date.now() - started} ms`);
	assert.equal(matches("a".repeat(5000), "(a+)+b"), false);
});

test("the pattern and split functions work in cells", () => {
	assert.equal(run('=REGEXMATCH(A1, "_US$")'), true);
	assert.equal(run('=REGEXEXTRACT(A1, "[0-9]{4}")'), "2026");
	assert.equal(run('=REGEXEXTRACT(A1, "x")'), "#N/A");
	assert.equal(run('=IFERROR(REGEXEXTRACT(A1, "x"), "none")'), "none");
	assert.equal(run('=REGEXREPLACE(A1, "_+", " ")'), "summer 2026 email US");
	assert.equal(run('=REGEXMATCH(A1, "(")'), "#VALUE!");
	assert.equal(run("=REGEXMATCH(A1)"), "#FORMULA!");
	assert.equal(run('=INDEX(TEXTSPLIT(A1, "_"), 3)'), "email");
	assert.equal(run('=INDEX(TEXTSPLIT(A1, "_"), 5)'), "#N/A");
	assert.equal(run('=INDEX(TEXTSPLIT(A1, "_"), 0)'), "#VALUE!");
	assert.equal(run('=IFERROR(INDEX(TEXTSPLIT(A1, "_"), 9), "-") & "!"'), "-!");
	assert.equal(run('=TEXTSPLIT(A1, "_")'), "#VALUE!", "a cell holds one value");
	assert.equal(run('=INDEX(A1:A3, TEXTSPLIT(A1, "_"))'), "#VALUE!");
	assert.equal(run("=INDEX(A1:A3, 2)"), "b");
});
