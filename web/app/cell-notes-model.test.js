import test from "node:test";
import assert from "node:assert/strict";
import { applyNoteChanges, cleanNote, noteLimit, notePreview } from "./cell-notes-model.js";

test("a note is trimmed, keeps its lines, and is cut at the limit", () => {
	assert.equal(cleanNote("  Checked with finance \r\n refund pending  "), "Checked with finance \n refund pending");
	assert.equal(cleanNote("   "), "");
	assert.equal(cleanNote(null), "");
	assert.equal(cleanNote("x".repeat(noteLimit + 50)).length, noteLimit);
});

test("note changes go either way, and an empty note removes the entry", () => {
	const notes = { a: "old" };
	const changes = [{ key: "a", previous: "old", next: "new" }, { key: "b", previous: null, next: "added" }, { key: "c", previous: "gone", next: "" }];
	applyNoteChanges(notes, changes, "next");
	assert.deepEqual(notes, { a: "new", b: "added" });
	applyNoteChanges(notes, changes, "previous");
	assert.deepEqual(notes, { a: "old", c: "gone" });
});

test("a preview is the first line, shortened", () => {
	assert.equal(notePreview("First line\nsecond"), "First line");
	assert.equal(notePreview("abcdefghij", 5), "abcd…");
});
