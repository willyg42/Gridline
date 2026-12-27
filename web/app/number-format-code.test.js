import test from "node:test";
import assert from "node:assert/strict";
import { adjustCodeDecimals, bracketsNegatives, decimalsOf, formatWithCode, parseFormatCode, presetCodes, presetFor } from "./number-format-code.js";

const pad = "\u2008";
const show = (value, code) => formatWithCode(value, code)?.text;

test("plain digit placeholders round half up and group thousands", () => {
	assert.equal(show(1234567.891, "#,##0"), "1,234,568");
	assert.equal(show(1234567.891, "#,##0.00"), "1,234,567.89");
	assert.equal(show(0.5, "0"), "1");
	assert.equal(show(2.5, "0"), "3");
	assert.equal(show(1.005, "0.00"), "1.01");
	assert.equal(show(0.005, "0.00"), "0.01");
	assert.equal(show(999.995, "0.00"), "1000.00");
	assert.equal(show(12, "#,##0"), "12");
	assert.equal(show(1000, "#,##0"), "1,000");
	assert.equal(show(-1234.5, "#,##0.0"), "-1,234.5");
});

test("zeros, hashes and question marks pad and trim as they do in a spreadsheet", () => {
	assert.equal(show(7, "000"), "007");
	assert.equal(show(5, "??0"), `${pad}${pad}5`);
	assert.equal(show(0.5, "#.00"), ".50");
	assert.equal(show(0.5, "0.00"), "0.50");
	assert.equal(show(1.5, "0.0#"), "1.5");
	assert.equal(show(1.25, "0.0#"), "1.25");
	assert.equal(show(1, "0.0#"), "1.0");
	assert.equal(show(2, "#.##"), "2.");
	assert.equal(show(1234, "0000"), "1234");
	assert.equal(show(1234, "00000"), "01234");
	assert.equal(show(0, "#,##0.00"), "0.00");
});

test("trailing commas show thousands and millions without changing the value", () => {
	assert.equal(show(1234567, "#,##0,"), "1,235");
	assert.equal(show(1234567, "#,##0.0,,"), "1.2");
	assert.equal(show(1500, "0.0,"), "1.5");
	assert.equal(show(1234567890, "#,##0,,"), "1,235");
	assert.equal(show(499, "#,##0,"), "0");
	assert.equal(show(1234567, '#,##0,"K"'), "1,235K");
});

test("percent multiplies by one hundred and keeps the sign", () => {
	assert.equal(show(0.1234, "0.0%"), "12.3%");
	assert.equal(show(0.5, "0%"), "50%");
	assert.equal(show(-0.075, "0.0%"), "-7.5%");
	assert.equal(show(1.5, "0%"), "150%");
});

test("literals, currency symbols and quoted text come out as written", () => {
	assert.equal(show(1234.5, "$#,##0.00"), "$1,234.50");
	assert.equal(show(1234.5, '"USD "#,##0'), "USD 1,235");
	assert.equal(show(5, "\\$0"), "$5");
	assert.equal(show(1234.5, "[$€-407]#,##0.00"), "€1,234.50");
	assert.equal(show(42, '0" units"'), "42 units");
	assert.equal(show(-5, "$#,##0"), "-$5");
});

test("a negative section replaces the automatic minus sign", () => {
	assert.equal(show(-1234, "#,##0;(#,##0)"), "(1,234)");
	assert.equal(show(1234, "#,##0;(#,##0)"), "1,234");
	assert.equal(show(0, "#,##0;(#,##0)"), "0");
	assert.equal(show(-1234, "#,##0_);(#,##0)"), "(1,234)");
	assert.equal(show(1234, "#,##0_);(#,##0)"), `1,234${pad}`);
	assert.equal(show(-5, "0;-0;0"), "-5");
});

test("a third section shows zero, and a section with no digits is just its text", () => {
	assert.equal(show(0, '#,##0;(#,##0);"–"'), "–");
	assert.equal(show(0, presetCodes.accounting), `–${pad}`);
	assert.equal(show(-0, presetCodes.accounting), `–${pad}`);
	assert.equal(show(5, '#,##0;(#,##0);"–"'), "5");
	assert.equal(show(0.0004, '0.00;(0.00);"–"'), "0.00");
});

test("a colour is reported with the text", () => {
	assert.deepEqual(formatWithCode(-5, "#,##0;[Red](#,##0)"), { text: "(5)", color: "red" });
	assert.deepEqual(formatWithCode(5, "#,##0;[Red](#,##0)"), { text: "5", color: null });
	assert.equal(formatWithCode(5, "[Blue]0").color, "blue");
});

test("the named presets show accounting, thousands and millions", () => {
	assert.equal(show(1234567, presetCodes.accounting), `1,234,567${pad}`);
	assert.equal(show(-1234567, presetCodes.accounting), "(1,234,567)");
	assert.equal(show(1234567, presetCodes.thousands), `1,235K${pad}`);
	assert.equal(show(-1234567, presetCodes.thousands), "(1,235K)");
	assert.equal(show(1234567, presetCodes.millions), `1.2M${pad}`);
	assert.equal(show(-2500000, presetCodes.millions), "(2.5M)");
	assert.equal(show(0, presetCodes.millions), `–${pad}`);
	assert.equal(show(505418700000, presetCodes.billions), `505.4B${pad}`);
	assert.equal(show(-2500000000, presetCodes.billions), "(2.5B)");
	for (const [name, code] of Object.entries(presetCodes)) assert.equal(presetFor(code), name);
	assert.equal(presetFor('#,##0.0,,_);(#,##0.0,,);"–"_)'), "millions", "a code saved before the M is still Millions");
	for (const none of [undefined, "", null]) assert.equal(presetFor(none), "", "no code is no preset");
	assert.equal(presetFor("0.00"), "");
	for (const code of Object.values(presetCodes)) assert.equal(bracketsNegatives(code), true);
	assert.equal(bracketsNegatives("#,##0.00"), false);
	assert.equal(bracketsNegatives('0;-0'), false);
	assert.equal(bracketsNegatives('0;"("0'), false, "a bracket in quoted text is not one");
});

test("values that are not numbers are left to the caller", () => {
	assert.equal(formatWithCode("abc", "0.00"), null);
	assert.equal(formatWithCode("", "0.00"), null);
	assert.equal(formatWithCode(null, "0.00"), null);
	assert.equal(formatWithCode(Infinity, "0.00"), null);
	assert.equal(formatWithCode("1234.5", "#,##0.00").text, "1,234.50");
	assert.equal(formatWithCode(5, "not a code"), null);
});

test("codes that cannot be used are refused with a reason", () => {
	for (const [code, reason] of [
		["", /Enter a format code/],
		["abc", /needs quotes/],
		["yyyy-mm-dd", /needs quotes/],
		["0.0.0", /one decimal point/],
		["0;0;0;@;0", /at most four sections/],
		['0"open', /not closed/],
		["[>100]0", /not supported/],
		["0.00E+00", /Scientific/],
		["x".repeat(101), /limited to 100/],
	]) {
		const parsed = parseFormatCode(code);
		assert.equal(parsed.ok, false, code);
		assert.match(parsed.error, reason, code);
	}
	assert.equal(parseFormatCode("#,##0.00").ok, true);
	assert.equal(parseFormatCode('#,##0;[Red](#,##0);"–"').ok, true);
});

test("adding and removing decimals edits every numeric section", () => {
	assert.equal(adjustCodeDecimals("#,##0", 1), "#,##0.0");
	assert.equal(adjustCodeDecimals("#,##0.0", 1), "#,##0.00");
	assert.equal(adjustCodeDecimals("#,##0.00", -1), "#,##0.0");
	assert.equal(adjustCodeDecimals("#,##0.0", -1), "#,##0");
	assert.equal(adjustCodeDecimals("#,##0", -1), "#,##0");
	assert.equal(adjustCodeDecimals(presetCodes.accounting, 1), '#,##0.0_);(#,##0.0);"–"_)');
	assert.equal(adjustCodeDecimals(presetCodes.millions, 1), '#,##0.00,,"M"_);(#,##0.00,,"M");"–"_)');
	assert.equal(adjustCodeDecimals(presetCodes.millions, -1), '#,##0,,"M"_);(#,##0,,"M");"–"_)');
	assert.equal(adjustCodeDecimals("0.0%", 1), "0.00%");
	assert.equal(adjustCodeDecimals("not a code", 1), "not a code");
	assert.equal(decimalsOf("#,##0.00"), 2);
	assert.equal(decimalsOf(presetCodes.accounting), 0);
	assert.equal(decimalsOf("nonsense"), 0);
});

test("money in thousands or millions keeps its dollar sign", async () => {
	const { inDollars, presetCodes, formatWithCode } = await import("./number-format-code.js");
	const code = inDollars(presetCodes.millions);
	assert.equal(formatWithCode(503214900000, code).text.replace(/\u2008/g, "").trim(), "$503,214.9M");
	assert.equal(formatWithCode(-9785100000, code).text.replace(/\u2008/g, "").trim(), "($9,785.1M)");
	assert.equal(inDollars(code), code, "a code already in dollars is left as it is");
	assert.equal(formatWithCode(505418700000, inDollars(presetCodes.billions)).text.replace(/\u2008/g, "").trim(), "$505.4B");
});

test("a number that rounds to nothing is shown as a zero, not a negative one", () => {
	const text = (value, code) => formatWithCode(value, code).text;
	assert.equal(text(-0.0004, "0.0%"), "0.0%");
	assert.equal(text(-0.2, "#,##0"), "0");
	assert.equal(text(-0.2, "#,##0;(#,##0)"), "0");
	assert.equal(text(-2, "#,##0;(#,##0)"), "(2)");
	assert.equal(text(-0.2, "0.00;-0.0"), "-0.2");
	assert.equal(text(-0.2, "0.00;[Red]-0"), "-0", "the code's own positive section would show 0.20");
});
