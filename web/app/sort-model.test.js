import test from "node:test";
import assert from "node:assert/strict";
import { describeSort, sortArrow, sortKeys, sortPhrase, sortRank, sortWith, sortWithout } from "./sort-model.js";

const view = (sort, direction, thenBy) => ({ sort, direction, thenBy });

test("shift-click adds keys after the first and reverses an existing one in place", () => {
	let next = sortWith(view("", "asc", []), "a");
	assert.deepEqual(next, view("a", "asc", []));
	next = sortWith(next, "b");
	next = sortWith(next, "c", "desc");
	assert.deepEqual(sortKeys(next).map((key) => `${key.column}:${key.direction}`), ["a:asc", "b:asc", "c:desc"]);
	next = sortWith(next, "b");
	assert.deepEqual(sortKeys(next).map((key) => `${key.column}:${key.direction}`), ["a:asc", "b:desc", "c:desc"]);
	next = sortWith(next, "a");
	assert.equal(next.direction, "desc");
	assert.equal(next.thenBy.length, 2);
});

test("a full list refuses another key", () => {
	const full = view("a", "asc", [{ column: "b", direction: "asc" }, { column: "c", direction: "asc" }, { column: "d", direction: "asc" }]);
	assert.equal(sortWith(full, "e"), null);
	assert.ok(sortWith(full, "d"));
});

test("removing the first key promotes the next", () => {
	const keys = view("a", "desc", [{ column: "b", direction: "asc" }]);
	assert.deepEqual(sortWithout(keys, "a"), view("b", "asc", []));
	assert.deepEqual(sortWithout(view("a", "asc", []), "a"), view("", "asc", []));
});

test("arrows are numbered only when several keys apply", () => {
	assert.equal(sortArrow(view("a", "asc", []), "a"), " ↑");
	const keys = view("a", "asc", [{ column: "b", direction: "desc" }]);
	assert.equal(sortArrow(keys, "a"), " ↑1");
	assert.equal(sortArrow(keys, "b"), " ↓2");
	assert.equal(sortArrow(keys, "c"), "");
	assert.deepEqual(sortRank(keys, "b"), { rank: 2, direction: "desc", count: 2 });
});

test("the sort is described in words", () => {
	assert.equal(describeSort(view("a", "asc", [{ column: "b", direction: "desc" }]), (key) => key.toUpperCase()), "A, then B ↓");
});

test("the sort buttons are named for the column's type, and say which way it leads", async () => {
	const { sortWords, sortedAs } = await import("./sort-model.js");
	assert.deepEqual(sortWords("text"), { asc: "A to Z", desc: "Z to A" });
	assert.deepEqual(sortWords("currency"), { asc: "Smallest to largest", desc: "Largest to smallest" });
	assert.deepEqual(sortWords("date"), { asc: "Oldest to newest", desc: "Newest to oldest" });
	assert.deepEqual(sortWords(undefined), { asc: "A to Z", desc: "Z to A" });
	const view = { sort: "net", direction: "desc", thenBy: [{ column: "region", direction: "asc" }] };
	assert.equal(sortedAs(view, "net"), "desc");
	assert.equal(sortedAs(view, "region"), "", "only the leading key shows as pressed");
	assert.equal(sortedAs({ sort: "", direction: "asc", thenBy: [] }, "net"), "");
});

test("a direction inside a sentence keeps its letters' capitals", () => {
	assert.equal(sortPhrase("number", "desc"), "largest to smallest");
	assert.equal(sortPhrase("text", "asc"), "A to Z");
});
