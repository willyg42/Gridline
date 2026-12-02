import test from "node:test";
import assert from "node:assert/strict";
import { editHistoryLimit, effectiveChanges, pushAction, sameOverlay } from "./edit-history.js";

test("overlays are the same when their contents are", () => {
	assert.equal(sameOverlay({ kind: "value", value: 1 }, { kind: "value", value: 1 }), true);
	assert.equal(sameOverlay({ kind: "value", value: 1 }, { kind: "value", value: 2 }), false);
	assert.equal(sameOverlay(undefined, undefined), true);
	assert.equal(sameOverlay(null, { kind: "value", value: "" }), false);
});

test("changes that do not alter anything are dropped", () => {
	const changes = [
		{ key: "a", previous: { kind: "value", value: 1 }, next: { kind: "value", value: 1 } },
		{ key: "b", previous: undefined, next: { kind: "value", value: "x" } },
		{ key: "c", previous: { kind: "value", value: "x" }, next: undefined },
	];
	assert.deepEqual(effectiveChanges(changes).map((change) => change.key), ["b", "c"]);
	assert.deepEqual(effectiveChanges([]), []);
});

test("the history keeps only the most recent actions", () => {
	const stack = [];
	for (let index = 0; index < editHistoryLimit + 5; index += 1) pushAction(stack, { label: `edit ${index}` });
	assert.equal(stack.length, editHistoryLimit);
	assert.equal(stack[0].label, "edit 5");
	assert.equal(stack.at(-1).label, `edit ${editHistoryLimit + 4}`);
});

test("a custom limit is honored", () => {
	const stack = [];
	for (const label of ["a", "b", "c"]) pushAction(stack, { label }, 2);
	assert.deepEqual(stack.map((action) => action.label), ["b", "c"]);
});
