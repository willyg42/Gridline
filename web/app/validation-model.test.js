import test from "node:test";
import assert from "node:assert/strict";
import { checkValue, describeValidation, listItems, listValue, normalizeValidation, normalizeValidations } from "./validation-model.js";

test("list text splits on commas and lines, without blanks or repeats", () => {
	assert.deepEqual(listItems("Open, Closed\n open ,,Pending\n"), ["Open", "Closed", "Pending"]);
});

test("a rule is checked as typed, and a bad one says what to fix", () => {
	assert.deepEqual(normalizeValidation({ column: "status", kind: "list", items: "Open, Closed", onInvalid: "warn" }), { column: "status", kind: "list", items: ["Open", "Closed"], onInvalid: "warn" });
	assert.deepEqual(normalizeValidation({ column: "qty", kind: "whole", min: "0", max: "" }), { column: "qty", kind: "whole", min: 0, onInvalid: "reject" });
	assert.throws(() => normalizeValidation({ column: "status", kind: "list", items: " , " }), /allowed values/);
	assert.throws(() => normalizeValidation({ column: "qty", kind: "whole", min: "1.5" }), /whole number/);
	assert.throws(() => normalizeValidation({ column: "qty", kind: "decimal", min: "9", max: "1" }), /lowest/);
	assert.throws(() => normalizeValidation({ column: "day", kind: "date", min: "12/1/2026" }), /YYYY-MM-DD/);
	assert.deepEqual(normalizeValidations([{ column: "a", kind: "nonsense" }, { column: "b", kind: "length", max: 3 }, { column: "b", kind: "length", max: 5 }]), [{ column: "b", kind: "length", max: 5, onInvalid: "reject" }]);
});

test("each kind accepts what it says, and a blank always", () => {
	const list = { kind: "list", items: ["Open", "Closed"] };
	assert.equal(checkValue(list, "open"), true);
	assert.equal(checkValue(list, "Lost"), false);
	assert.equal(checkValue(list, ""), true);
	const whole = { kind: "whole", min: 0, max: 100 };
	assert.deepEqual([checkValue(whole, 5), checkValue(whole, "50"), checkValue(whole, 2.5), checkValue(whole, 101), checkValue(whole, "abc")], [true, true, false, false, false]);
	assert.equal(checkValue({ kind: "decimal", max: 1 }, 0.25), true);
	assert.equal(checkValue({ kind: "decimal" }, "1,234.5"), true);
	const date = { kind: "date", min: "2026-01-01", max: "2026-12-31" };
	assert.deepEqual([checkValue(date, "2026-06-30"), checkValue(date, "2027-01-01"), checkValue(date, "soon")], [true, false, false]);
	assert.deepEqual([checkValue({ kind: "length", max: 3 }, "abc"), checkValue({ kind: "length", max: 3 }, "abcd")], [true, false]);
});

test("rules read as words, and a list entry takes the list's spelling", () => {
	assert.equal(describeValidation({ kind: "whole", min: 0, max: 1000 }), "a whole number from 0 to 1,000");
	assert.equal(describeValidation({ kind: "decimal", min: 0 }), "a number of at least 0");
	assert.equal(describeValidation({ kind: "length", max: 20 }), "text of at most 20 characters");
	assert.equal(describeValidation({ kind: "list", items: ["a", "b", "c", "d", "e", "f", "g", "h"] }), "one of a, b, c, d, e, f and 2 more");
	assert.equal(listValue({ kind: "list", items: ["West"] }, " west "), "West");
	assert.equal(listValue({ kind: "whole" }, "5"), "5");
});
