import test from "node:test";
import assert from "node:assert/strict";
import { maximumSearchColumns, pruneSearchColumns, searchPlaceholder, searchScopeNote, toggleSearchColumn } from "./search-scope.js";

test("ticking adds in order, unticking removes, and a repeat changes nothing", () => {
	let { columns } = toggleSearchColumn([], "b", true);
	({ columns } = toggleSearchColumn(columns, "a", true));
	assert.deepEqual(columns, ["b", "a"]);
	assert.deepEqual(toggleSearchColumn(columns, "b", true).columns, ["b", "a"]);
	assert.deepEqual(toggleSearchColumn(columns, "b", false).columns, ["a"]);
});

test("a seventeenth column is refused with a reason", () => {
	const full = Array.from({ length: maximumSearchColumns }, (_, index) => `c${index}`);
	const result = toggleSearchColumn(full, "extra", true);
	assert.equal(result.columns.length, maximumSearchColumns);
	assert.match(result.refused, /at most 16/);
});

test("columns the table no longer has are dropped", () => {
	assert.deepEqual(pruneSearchColumns(["a", "gone", "b"], [{ key: "a" }, { key: "b" }]), ["a", "b"]);
	assert.deepEqual(pruneSearchColumns(undefined, []), []);
});

test("the placeholder and note say how many columns are searched", () => {
	assert.equal(searchPlaceholder([]), "Search rows");
	assert.equal(searchPlaceholder(["a"]), "Search 1 column");
	assert.equal(searchPlaceholder(["a", "b"]), "Search 2 columns");
	assert.match(searchScopeNote([]), /default columns/);
	assert.match(searchScopeNote(["a", "b"]), /2 columns/);
});
