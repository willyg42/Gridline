import test from "node:test";
import assert from "node:assert/strict";
import { valueOverlayFromText } from "./cell-input.js";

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

test("a blank sheet's general column keeps numbers as numbers and text as text", () => {
	const general = { key: "A", label: "A", type: "general" };
	assert.deepEqual(valueOverlayFromText("$1,250", general), { kind: "value", value: 1250 });
	assert.deepEqual(valueOverlayFromText("Central", general), { kind: "value", value: "Central" });
});
