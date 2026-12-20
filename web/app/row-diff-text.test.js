import test from "node:test";
import assert from "node:assert/strict";
import { canCompare, diffSummary, diffWarning, rememberKeys, rememberedKeys } from "./row-diff-text.js";

const memory = () => {
	const data = new Map();
	return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
};

test("key columns are needed, and at most four", () => {
	assert.match(canCompare([]), /Choose the column or columns that identify a row/);
	assert.equal(canCompare(["id"]), "");
	assert.equal(canCompare(["a", "b", "c", "d"]), "");
	assert.match(canCompare(["a", "b", "c", "d", "e"]), /at most 4/);
});

test("the summary says what was added, removed and changed", () => {
	assert.equal(diffSummary({ added: 0, removed: 0, changed: 0 }), "No rows were added, removed or changed since then.");
	assert.equal(diffSummary({ added: 1, removed: 0, changed: 0 }), "1 row added.");
	assert.equal(diffSummary({ added: 1200, removed: 3, changed: 2 }), "1,200 rows added, 3 rows removed, 2 rows changed.");
});

test("duplicate keys are called out as making the result unreliable", () => {
	assert.equal(diffWarning({ duplicateKeys: 0 }), "");
	assert.match(diffWarning({ duplicateKeys: 1 }), /1 row share a key with another row, so these columns do not identify a row on their own/);
});

test("the chosen key columns are remembered per table", () => {
	const storage = memory();
	assert.deepEqual(rememberedKeys(storage, "DB.S.T"), []);
	rememberKeys(storage, "DB.S.T", ["id", "region"]);
	assert.deepEqual(rememberedKeys(storage, "DB.S.T"), ["id", "region"]);
	assert.deepEqual(rememberedKeys(storage, "DB.S.OTHER"), []);
	storage.setItem("gridline:diff-keys:BAD", "not json");
	assert.deepEqual(rememberedKeys(storage, "BAD"), []);
	assert.deepEqual(rememberedKeys(null, "x"), []);
});
