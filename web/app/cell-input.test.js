import test from "node:test";
import assert from "node:assert/strict";
import { typedDate, typedFormat, valueOverlayFromText } from "./cell-input.js";

const number = { type: "number", label: "Transactions" };
const currency = { type: "currency", label: "Net sales" };
const percent = { type: "percent", label: "Labor %" };
const text = { type: "text", label: "Region" };

test("text columns keep what was typed", () => {
	assert.deepEqual(valueOverlayFromText("Central", text), { kind: "value", value: "Central" });
	assert.deepEqual(valueOverlayFromText("  padded ", text), { kind: "value", value: "  padded " });
	assert.deepEqual(valueOverlayFromText("12", text), { kind: "value", value: "12" }, "numbers typed into text columns stay text");
});

test("number and currency columns accept separators and a dollar sign", () => {
	assert.deepEqual(valueOverlayFromText("1,234.5", number), { kind: "value", value: 1234.5 });
	assert.deepEqual(valueOverlayFromText("$1,234.50", currency), { kind: "value", value: 1234.5 });
	assert.deepEqual(valueOverlayFromText("-7", number), { kind: "value", value: -7 });
	assert.deepEqual(valueOverlayFromText(" 42 ", number), { kind: "value", value: 42 });
});

test("non-numeric input to a number column is rejected with the column's name", () => {
	assert.throws(() => valueOverlayFromText("abc", number), /Transactions requires a numeric value/);
	assert.throws(() => valueOverlayFromText("12 apples", currency), /Net sales requires a numeric value/);
	assert.throws(() => valueOverlayFromText("Infinity", number), /requires a numeric value/);
});

test("percent columns read a trailing percent sign as hundredths and a bare number as is", () => {
	assert.deepEqual(valueOverlayFromText("25%", percent), { kind: "value", value: 0.25 });
	assert.deepEqual(valueOverlayFromText("12.5 %", percent), { kind: "value", value: 0.125 }, "a space before the sign is tolerated");
	assert.deepEqual(valueOverlayFromText("0.25", percent), { kind: "value", value: 0.25 });
	assert.deepEqual(valueOverlayFromText("1,000%", percent), { kind: "value", value: 10 });
	assert.throws(() => valueOverlayFromText("lots", percent), /Labor % requires a percentage value/);
});

test("blank input is an empty value, or no change when blanks should be skipped", () => {
	assert.deepEqual(valueOverlayFromText("", number), { kind: "value", value: "" });
	assert.deepEqual(valueOverlayFromText("", text, true), { kind: "value", value: "" });
	assert.equal(valueOverlayFromText("", text, false), null);
	assert.deepEqual(valueOverlayFromText("x", text, false), { kind: "value", value: "x" });
});

test("a typed $ or % brings its format to a blank sheet's cell, as in a spreadsheet", () => {
	const general = { type: "general" };
	const read = (text, column = general) => typedFormat(text, column);
	assert.deepEqual(["$1,200", "$1,200.5", "($40)", "10%", "10.5%"].map((text) => read(text)), [
		{ numberFormat: "currency", decimals: 0 }, { numberFormat: "currency", decimals: 2 }, { numberFormat: "currency", decimals: 0 }, { numberFormat: "percent", decimals: 0 }, { numberFormat: "percent", decimals: 2 },
	]);
	assert.deepEqual(["1,200", "West", "100% sure", "$ per head", "", "=A1*10%"].map((text) => read(text)), [null, null, null, null, null, null]);
	assert.equal(read("$5", { type: "currency" }), null, "a table's column has its own");
});

test("a blank sheet's general column keeps numbers as numbers and text as text", () => {
	const general = { key: "A", label: "A", type: "general" };
	assert.deepEqual(valueOverlayFromText("$1,250", general), { kind: "value", value: 1250 });
	assert.deepEqual(valueOverlayFromText("Central", general), { kind: "value", value: "Central" });
});

test("a date column takes a date in the usual forms and refuses text", () => {
	const date = { type: "date", label: "Business date" };
	for (const typed of ["2026-10-27", "2026/10/27", "10/27/2026", "10/27/26", "Oct 27, 2026", "October 27 2026", "27 Oct 2026", " oct. 27, 2026 "]) {
		assert.deepEqual(valueOverlayFromText(typed, date), { kind: "value", value: "2026-10-27" }, typed);
	}
	assert.equal(typedDate("2/29/2028"), "2028-02-29", "a leap day");
	for (const wrong of ["Test", "2026-02-30", "13/01/2026", "Smarch 3, 2026", "2026-10"]) {
		assert.equal(typedDate(wrong), "", wrong);
	}
	assert.throws(() => valueOverlayFromText("Test", date), /Business date requires a date, such as 2026-10-27/);
	assert.deepEqual(valueOverlayFromText("", date), { kind: "value", value: "" }, "clearing still works");
});
