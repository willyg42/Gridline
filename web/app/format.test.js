import test from "node:test";
import assert from "node:assert/strict";
import { compactNumber, formatDateValue, formatNumericValue, formatSummaryNumber } from "./format.js";

test("formats currency, percent, and plain numbers", () => {
	assert.equal(formatNumericValue(1234.5, "currency"), "$1,234.50");
	assert.equal(formatNumericValue(0.256, "percent"), "25.6%");
	assert.equal(formatNumericValue(1234567.891, "number"), "1,234,567.891");
	assert.equal(formatNumericValue(-42, "currency"), "-$42.00");
});

test("explicit decimals override the defaults for every kind", () => {
	assert.equal(formatNumericValue(1234.5, "currency", 0), "$1,235");
	assert.equal(formatNumericValue(0.256, "percent", 0), "26%");
	assert.equal(formatNumericValue(3, "number", 2), "3.00");
	assert.equal(formatNumericValue(3.14159, "number", 3), "3.142");
});

test("non-integer decimals are ignored", () => {
	assert.equal(formatNumericValue(0.256, "percent", 1.5), "25.6%");
	assert.equal(formatNumericValue(2.5, "number", undefined), "2.5");
});

test("formats dates from compact, ISO, and timestamp strings as MM/DD/YYYY", () => {
	assert.equal(formatDateValue("20261027"), "10/27/2026");
	assert.equal(formatDateValue("2026-10-27"), "10/27/2026");
	assert.equal(formatDateValue("2026-10-27T23:59:59Z"), "10/27/2026");
	assert.equal(formatDateValue("  2026-01-05 "), "01/05/2026");
});

test("dates are rendered in UTC so the day never shifts with the viewer's timezone", () => {
	assert.equal(formatDateValue("2026-03-01"), "03/01/2026");
	assert.equal(formatDateValue("20260101"), "01/01/2026");
});

test("values that are not dates format as an empty string", () => {
	assert.equal(formatDateValue("not a date"), "");
	assert.equal(formatDateValue(""), "");
	assert.equal(formatDateValue(undefined), "");
});

test("automatic numbers are not rounded", () => {
	assert.equal(formatNumericValue(0.00001234, "number"), "0.00001234");
	assert.equal(formatNumericValue("1234.56789", "number"), "1,234.56789");
	assert.equal(formatNumericValue("12345678901234567.89", "number"), "12,345,678,901,234,567.89");
	assert.equal(formatNumericValue("1234.50", "number"), "1,234.5");
	assert.equal(formatNumericValue(0.1 + 0.2, "number"), "0.3");
	assert.equal(formatNumericValue("1234.56789", "number", 2), "1,234.57");
});

test("summary numbers keep six decimals and never turn a small value into zero", () => {
	assert.equal(formatSummaryNumber(1234.56789123), "1,234.567891");
	assert.equal(formatSummaryNumber(0.0000000123), "0.0000000123");
	assert.equal(formatSummaryNumber(10), "10");
	assert.equal(formatSummaryNumber(0.1 + 0.2), "0.3");
});

test("compact numbers abbreviate thousands, millions, and billions", () => {
	assert.equal(compactNumber(950), "950");
	assert.equal(compactNumber(12500), "12.5K");
	assert.equal(compactNumber(3400000), "3.4M");
	assert.equal(compactNumber(1248395172), "1.25B");
});

test("a calculated result rounds to two decimals unless decimals are chosen", () => {
	assert.equal(formatNumericValue(22.5609756097561, "number", undefined, true), "22.56");
	assert.equal(formatNumericValue(5, "number", undefined, true), "5");
	assert.equal(formatNumericValue(22.5609756097561, "number", 4, true), "22.5610");
	assert.equal(formatNumericValue(22.5609756097561, "number"), "22.5609756097561", "a stored value keeps its digits");
});

test("a status bar figure keeps to 15 significant digits", () => {
	assert.equal(formatSummaryNumber(50321491482.370056), "50,321,491,482.3701");
	assert.equal(formatSummaryNumber(1056751321130.1702), "1,056,751,321,130.17");
	assert.equal(formatSummaryNumber(0.1 + 0.2), "0.3");
	assert.equal(formatSummaryNumber(1234.5), "1,234.5", "a short figure is unchanged");
});

// supply (round 29): the status bar said "-0.0%" where the cell said "0.0%".
test("a number that rounds to nothing has no minus sign", () => {
	assert.equal(formatNumericValue(-0.0004, "percent"), "0.0%");
	assert.equal(formatNumericValue(-0.001, "currency"), "$0.00");
	assert.equal(formatNumericValue(-0, "number"), "0");
	assert.equal(formatNumericValue(-0.4, "number", 0), "0");
	assert.equal(formatNumericValue(-0.02, "percent"), "-2.0%");
	assert.equal(formatSummaryNumber(-0.0000001 / 1e300 / 1e300), "0");
	assert.equal(compactNumber(-0.0001), "0");
});
