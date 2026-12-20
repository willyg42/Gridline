import test from "node:test";
import assert from "node:assert/strict";
import { highlightCell, searchesColumn, splitMatches } from "./search-highlight.js";

test("every occurrence is flagged, ignoring case", () => {
	assert.deepEqual(splitMatches("Northeast and northwest", "NORTH"), [
		{ text: "North", match: true }, { text: "east and ", match: false }, { text: "north", match: true }, { text: "west", match: false },
	]);
});

test("no term or no match leaves nothing to mark", () => {
	assert.deepEqual(splitMatches("West", ""), []);
	assert.deepEqual(splitMatches("West", "  "), []);
	assert.deepEqual(splitMatches("West", "east"), []);
	assert.deepEqual(splitMatches(null, "a"), []);
});

test("an empty column choice searches every column", () => {
	assert.equal(searchesColumn([], "a"), true);
	assert.equal(searchesColumn(["b"], "a"), false);
	assert.equal(searchesColumn(["a", "b"], "a"), true);
});

test("a plain cell gets marks, and a cell with its own markup is left alone", () => {
	const make = () => ({ className: "", textContent: "" });
	const cell = { textContent: "R1001", children: [], replaceChildren(...kids) { this.children = kids; } };
	highlightCell(cell, "100", make);
	assert.equal(cell.children.length, 3);
	assert.equal(cell.children[0], "R");
	assert.equal(cell.children[1].textContent, "100");
	assert.equal(cell.children[1].className, "search-match");
	const badge = { textContent: "On plan", children: [{}], replaceChildren() { throw new Error("should not run"); } };
	highlightCell(badge, "plan", make);
});
