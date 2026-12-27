import test from "node:test";
import assert from "node:assert/strict";
import { defaultSearch, hiddenColumnCount, maximumSearchColumns, pruneSearchColumns, searchCostNote, searchableColumns, searchPlaceholder, searchScopeNote, toggleSearchColumn } from "./search-scope.js";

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
	assert.match(searchScopeNote([]), /default columns\. Tick/);
	// firstrun (round 32): it said text columns only, and numbers matched.
	const own = [{ key: "a", label: "Region" }, { key: "b", label: "Net sales" }];
	assert.match(searchScopeNote([], defaultSearch(["a", "b"], [...own, { key: "c", calculated: true }])), /^Searching every column, numbers and dates included\./);
	assert.match(searchScopeNote([], defaultSearch(["a"], own)), /default columns: Region\. Tick/);
	assert.equal(defaultSearch(undefined, own), null);
	assert.match(searchScopeNote(["a", "b"]), /2 columns/);
});

const sample = [{ key: "name", type: "text" }, { key: "state", type: "status" }, { key: "amount", type: "number" }, { key: "day", type: "date" }];

test("the picker offers text columns, plus chosen ones, unless asked for all", () => {
	assert.deepEqual(searchableColumns(sample, [], false).map((c) => c.key), ["name", "state"]);
	assert.deepEqual(searchableColumns(sample, ["amount"], false).map((c) => c.key), ["name", "state", "amount"]);
	assert.equal(searchableColumns(sample, [], true).length, 4);
	assert.equal(hiddenColumnCount(sample, []), 2);
	assert.equal(hiddenColumnCount(sample, ["day"]), 1);
});

test("a cost note appears only for a wide search on a very large table", () => {
	const four = ["a", "b", "c", "d"];
	assert.match(searchCostNote(four, 2_500_000_000), /4 columns over about 2\.5B rows/);
	assert.equal(searchCostNote(["a", "b", "c"], 2_500_000_000), "");
	assert.equal(searchCostNote(four, 5_000_000), "");
	assert.equal(searchCostNote(four, undefined), "");
	assert.equal(searchCostNote(four, 0), "");
});
