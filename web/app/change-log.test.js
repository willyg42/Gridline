import test from "node:test";
import assert from "node:assert/strict";
import { cellChange, changeHooks, noteChange } from "./change-log.js";

const key = (row, column) => `${row}\u001f${column}`;
const typed = (row, value, previous = undefined) => ({ key: key(row, "pay"), previous, next: value === undefined ? undefined : { kind: "value", value } });
const say = (domain, changes, step) => cellChange({ domain, changes, place: "C4", labelOf: () => "Pay", step })?.text;

test("a typed value is named by its cell and column, never by what was typed", () => {
	assert.equal(say("content", [typed("a", "123456")]), "Typed a value in C4 (Pay)");
	assert.equal(say("content", [{ key: key("a", "pay"), next: { kind: "formula", expression: "=SECRET" } }]), "Typed a formula in C4 (Pay)");
	assert.equal(say("content", [typed("a", "1"), typed("b", "2")]), "Typed values in C4 (Pay)");
	assert.equal(say("content", [typed("a", "")]), "Blanked C4 (Pay)");
	assert.equal(say("content", [typed("a", undefined, { kind: "value", value: "1" })]), "Cleared what was typed in C4 (Pay)");
	assert.equal(say("content", [typed("a", "123456")], "undone"), "Cleared what was typed in C4 (Pay), by undo");
	assert.equal(say("content", [typed("a", "123456")], "redone"), "Typed a value in C4 (Pay), by redo");
});

test("a note says it was added, changed or deleted, never its words", () => {
	const note = (previous, next) => [{ key: key("a", "pay"), previous, next }];
	assert.equal(say("note", note(undefined, "secret words")), "Added a note on C4 (Pay)");
	assert.equal(say("note", note("old", "secret words")), "Changed the note on C4 (Pay)");
	assert.equal(say("note", note("old", undefined)), "Deleted the note on C4 (Pay)");
	assert.equal(say("format", note(undefined, "x")), undefined, "a format is not logged");
});

test("a change goes to whoever keeps the history", (t) => {
	t.after(() => { changeHooks.onChange = null; });
	noteChange({ action: "lift", text: "nobody listens" });
	const heard = [];
	changeHooks.onChange = (change) => heard.push(change.text);
	noteChange({ action: "restrict", text: "Restricted Pay" });
	noteChange(null);
	assert.deepEqual(heard, ["Restricted Pay"]);
});
