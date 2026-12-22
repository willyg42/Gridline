import test from "node:test";
import assert from "node:assert/strict";
import { findMatches, findStatus, matchAfter, maximumFindMatches, stepMatch, wholeTableStatus } from "./find-model.js";

const grid = [["Alpha", "beta", null], ["gamma", "ALPHA", "delta"], ["x", "y", "alphabet"]];
const textAt = (row, column) => grid[row][column];
const find = (query) => findMatches({ rowCount: 3, columnCount: 3, textAt, query });

test("matches are found in reading order, ignoring case and blank cells", () => {
	assert.deepEqual(find("alpha").matches, [{ row: 0, column: 0 }, { row: 1, column: 1 }, { row: 2, column: 2 }]);
	assert.deepEqual(find("  ").matches, []);
	assert.deepEqual(find("nothing").matches, []);
});

test("the list stops at the maximum and says so", () => {
	const result = findMatches({ rowCount: maximumFindMatches + 10, columnCount: 1, textAt: () => "hit", query: "hit" });
	assert.equal(result.matches.length, maximumFindMatches);
	assert.equal(result.capped, true);
});

test("next and previous wrap around, from a match or from any other cell", () => {
	const { matches } = find("alpha");
	assert.equal(stepMatch(matches, { row: 0, column: 0 }, 1), 1);
	assert.equal(stepMatch(matches, { row: 2, column: 2 }, 1), 0, "wraps to the first");
	assert.equal(stepMatch(matches, { row: 0, column: 0 }, -1), 2, "wraps to the last");
	assert.equal(stepMatch(matches, { row: 1, column: 0 }, 1), 1, "from a plain cell, the next match after it");
	assert.equal(stepMatch(matches, { row: 1, column: 0 }, -1), 0);
	assert.equal(stepMatch([], { row: 0, column: 0 }, 1), -1);
});

test("the status says where you are, or why nothing is shown", () => {
	assert.equal(findStatus({ query: "", count: 0, index: -1 }), "Loaded rows first, then Enter searches the whole table");
	assert.equal(findStatus({ query: "z", count: 0, index: -1 }), "No matches in the loaded rows");
	assert.equal(findStatus({ query: "a", count: 12, index: 2 }), "3 of 12");
	assert.equal(findStatus({ query: "a", count: 5000, index: 0, capped: true }), "1 of 5000+");
});

test("the next match without wrapping, and the wording after a search of the whole table", () => {
	const matches = [{ row: 1, column: 0 }, { row: 3, column: 2 }];
	assert.equal(matchAfter(matches, { row: 1, column: 0 }, 1), 1);
	assert.equal(matchAfter(matches, { row: 3, column: 2 }, 1), -1, "nothing further down");
	assert.equal(matchAfter(matches, { row: 1, column: 0 }, -1), -1, "nothing further up");
	assert.equal(matchAfter(matches, { row: 3, column: 2 }, -1), 0);
	assert.equal(wholeTableStatus({ found: true, row: 1234567 }), "Row 1,234,567");
	assert.equal(wholeTableStatus({ found: true, row: 9, wrapped: "top" }), "Row 9, from the top again");
	assert.equal(wholeTableStatus({ found: false, exact: false, scanned: 100000 }), "No match in the next 100,000 rows. Enter keeps looking");
	assert.equal(wholeTableStatus({ found: false, exact: true }), "No matches in the whole table");
});
