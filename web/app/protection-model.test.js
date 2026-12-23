import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProtection, protectedKinds, protectionRefusal, worksheetLockLabel } from "./protection-model.js";

test("a worksheet is protected or not, with two allowances", () => {
	assert.equal(normalizeProtection(undefined), null);
	assert.equal(normalizeProtection(false), null);
	assert.deepEqual(normalizeProtection({}), { formats: false, calculated: false });
	assert.deepEqual(normalizeProtection({ formats: true, calculated: "yes", password: "x" }), { formats: true, calculated: false });
});

test("an unprotected worksheet allows every change", () => {
	for (const kind of protectedKinds) assert.equal(protectionRefusal(null, kind), "");
});

test("a protected worksheet refuses cells, notes and validation, and says how to unprotect", () => {
	const locked = normalizeProtection({});
	for (const kind of protectedKinds) assert.match(protectionRefusal(locked, kind, "Sales"), /^Sales is protected, so .+ can't be changed\. Right-click its tab and choose Unprotect sheet/);
	assert.match(protectionRefusal(locked, "content", "Sales"), /its cells/);
});

test("formatting and calculated columns can each be left open", () => {
	const open = normalizeProtection({ formats: true, calculated: true });
	assert.equal(protectionRefusal(open, "format"), "");
	assert.equal(protectionRefusal(open, "calculated"), "");
	assert.notEqual(protectionRefusal(open, "content"), "");
	assert.notEqual(protectionRefusal(open, "note"), "");
});

test("the tab says it is protected and what is still allowed", () => {
	assert.equal(worksheetLockLabel(null), "");
	assert.equal(worksheetLockLabel({ formats: false, calculated: false }), "Protected");
	assert.equal(worksheetLockLabel({ formats: true, calculated: true }), "Protected; formatting and calculated columns allowed");
});
