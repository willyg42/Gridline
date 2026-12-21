import test from "node:test";
import assert from "node:assert/strict";
import { controlComparison, decimalText, parseDecimal } from "./control-total.js";

const text = (input) => { const value = parseDecimal(input); return value && decimalText(value); };

test("reads figures the way they are typed or returned", () => {
	assert.equal(text("1,234.50"), "1234.5");
	assert.equal(text("$1,234.50"), "1234.5");
	assert.equal(text("(1,234.50)"), "-1234.5");
	assert.equal(text("-$7"), "-7");
	assert.equal(text("-  7.25"), "-7.25");
	assert.equal(text("+3"), "3");
	assert.equal(text("1234567890123456789.12"), "1234567890123456789.12", "no digit is lost");
	assert.equal(text(".5"), "0.5");
	assert.equal(text("1.2E3"), "1200");
	assert.equal(text("1.25e-2"), "0.0125");
	assert.equal(text(12.5), "12.5");
	for (const bad of ["", "  ", "abc", "1,23", "12,34,567", "1.2.3", "$", "--5", "1e99", "12 000"]) assert.equal(parseDecimal(bad), null, `${JSON.stringify(bad)} is not a number`);
});

test("the difference is exact to the last cent", () => {
	assert.deepEqual(controlComparison("1234567.43", "1,234,567.43"), { status: "match", difference: "0" });
	assert.deepEqual(controlComparison("1234567.43", "1234567.42"), { status: "differs", difference: "0.01" });
	assert.deepEqual(controlComparison("0.30", "0.1"), { status: "differs", difference: "0.2" });
	assert.deepEqual(controlComparison("100", "100.005"), { status: "differs", difference: "-0.005" });
	assert.deepEqual(controlComparison("-50.5", "(50.5)"), { status: "match", difference: "0" });
	assert.deepEqual(controlComparison("5000000000000000.01", "5000000000000000"), { status: "differs", difference: "0.01" });
});

test("nothing typed and a bad figure are told apart", () => {
	assert.equal(controlComparison("10", "").status, "empty");
	assert.equal(controlComparison("10", "ten").status, "invalid");
	assert.equal(controlComparison("not a total", "10").status, "invalid");
});
