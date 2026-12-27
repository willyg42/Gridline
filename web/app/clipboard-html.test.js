import assert from "node:assert/strict";
import test from "node:test";
import { blockHtml, cellFormatCode, styleFormat } from "./clipboard-html.js";
import { inDollars, presetCodes } from "./number-format-code.js";

// readStyle undoes the style's escapes as a reader of it does.
const readStyle = (style) => style.replace(/\\(.)/gu, "$1");

test("a copied number keeps its value, with its format in the cell's style", () => {
	// marketing (round 27): $704,930.4M pasted as 704930379235.
	const millions = { numberFormat: "custom", code: '"$"#,##0.0,,"M"' };
	assert.equal(blockHtml([[{ value: 704930379235, format: millions }]]), `<table><tr><td style='mso-number-format:"$\\#\\,\\#\\#0\\.0\\,\\,\\\\M"'>704930379235</td></tr></table>`);
	assert.equal(blockHtml([[{ value: 0.123, format: { numberFormat: "percent" } }, { value: 14.617197 }]]), `<table><tr><td style='mso-number-format:"0\\.0%"'>0.123</td><td>14.617197</td></tr></table>`);
	assert.match(blockHtml([[{ value: 0.1 + 0.2 }]]), />0\.3</, "to 15 significant digits");
});

test("a format's quoted text and sections survive the style", () => {
	assert.equal(readStyle(styleFormat(inDollars(presetCodes.billions))), "$#,##0.0,,,\\B_);($#,##0.0,,,\\B);\\–_)", "B, a hexadecimal digit too, stays a letter");
	assert.equal(readStyle(styleFormat("#,##0;[Red]-#,##0")), "#,##0;[Red]-#,##0");
	assert.equal(readStyle(styleFormat('0" o\'clock"')), "0\\ \\o\\'\\c\\l\\o\\c\\k");
	assert.ok(!/[<>']/.test(/style='([^']*)'/.exec(blockHtml([[{ value: 1, format: { numberFormat: "custom", code: '0"\'<"' } }]]))[1]), "nothing closes the attribute");
});

test("a format code follows the cell's decimals", () => {
	assert.equal(cellFormatCode({ numberFormat: "currency" }), '"$"#,##0.00');
	assert.equal(cellFormatCode({ numberFormat: "currency", decimals: 0 }), '"$"#,##0');
	assert.equal(cellFormatCode({ numberFormat: "percent", decimals: 3 }), "0.000%");
	assert.equal(cellFormatCode({ numberFormat: "number", decimals: 1 }), "#,##0.0");
	assert.equal(cellFormatCode({ numberFormat: "date" }), "");
	assert.equal(cellFormatCode(null), "");
});

test("text is escaped and keeps its line breaks in the cell", () => {
	assert.equal(blockHtml([["Region", { value: "<West>" }], [{ value: "" }, { value: "a\nb" }]]), "<table><tr><td>Region</td><td>&lt;West&gt;</td></tr><tr><td></td><td>a<br style='mso-data-placement:same-cell'>b</td></tr></table>");
});
