import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, validation] = await loadBrowserModules(["./state.js", "./validation.js"]);

const status = { key: "status", label: "Status", type: "text" };
const qty = { key: "qty", label: "Qty", type: "number" };

function setUp(rules) {
	fakeActions({ globalRowNumber: (row) => row + 1 });
	state.validations = rules;
}

test("an entry breaking a refusing rule is refused with the rule in words", () => {
	setUp([{ column: "qty", kind: "whole", min: 0, max: 10, onInvalid: "reject" }]);
	assert.throws(() => validation.validateEntry(qty, { kind: "value", value: 12 }), /Not allowed: Qty allows a whole number from 0 to 10/);
	assert.deepEqual(validation.validateEntry(qty, { kind: "value", value: 7 }), { overlay: { kind: "value", value: 7 }, warning: "" });
	// Formulas and clearing a cell are not checked.
	assert.deepEqual(validation.validateEntry(qty, { kind: "formula", value: { expression: "=99" } }).warning, "");
	assert.deepEqual(validation.validateEntry(qty, null), { overlay: null, warning: "" });
	assert.deepEqual(validation.validateEntry(status, { kind: "value", value: "x" }).warning, "", "a column without a rule");
});

test("a warning rule keeps the entry and says why it is marked", () => {
	setUp([{ column: "status", kind: "list", items: ["Open", "Closed"], onInvalid: "warn" }]);
	assert.deepEqual(validation.validateEntry(status, { kind: "value", value: "Lost" }), { overlay: { kind: "value", value: "Lost" }, warning: "Kept, but Status allows one of Open, Closed" });
	assert.deepEqual(validation.validateEntry(status, { kind: "value", value: "closed" }).overlay, { kind: "value", value: "Closed" });
});

test("typed values that break a rule are marked; table values only while circling", () => {
	setUp([{ column: "qty", kind: "whole", max: 10, onInvalid: "warn" }]);
	state.page = { rows: [{ qty: 50 }], columns: [qty] };
	assert.match(validation.invalidMark(qty, 50, true), /Breaks the rule: Qty allows a whole number of at most 10/);
	assert.equal(validation.invalidMark(qty, 50, false), "");
	assert.equal(validation.invalidMark(qty, "#DIV/0!", true), "", "an error is its own mark");
	assert.match(validation.invalidMark(qty, "#123", true), /Breaks the rule/, "typed text starting with # is still checked");
	assert.equal(validation.invalidMark(status, "anything", true), "");
});
