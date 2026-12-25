import test from "node:test";
import assert from "node:assert/strict";
import { createValueListCache, valueListKey, valueListLifetimeMs } from "./value-list-cache.js";

const values = (...names) => names.map((value, index) => ({ value, count: 10 - index }));

test("the key leaves out the search and limit, and nothing else", () => {
	const request = { source: "S", column: "region", search: "we", limit: 50, filters: [{ column: "status" }] };
	assert.equal(valueListKey(request), valueListKey({ ...request, search: "", limit: 100 }));
	assert.notEqual(valueListKey(request), valueListKey({ ...request, filters: [] }));
});

test("a menu opened again, or after a sort, reuses the values read", () => {
	const cache = createValueListCache(() => 0);
	cache.remember("k", "", 100, { values: values("West", "East"), truncated: true });
	assert.deepEqual(cache.find("k", "", 100), { values: values("West", "East"), truncated: true, cached: true });
	assert.deepEqual(cache.find("k", "", 50).values.length, 2, "fewer wanted: the same read serves");
	assert.equal(cache.find("k", "we", 100), null, "a cut-short list cannot answer a search");
	assert.equal(cache.find("other", "", 100), null);
});

test("a longer search inside a complete list is narrowed here, ignoring case, as the server matches", () => {
	const cache = createValueListCache(() => 0);
	cache.remember("k", "3", 100, { values: values("39000", "3900", "13", "300"), truncated: false });
	assert.deepEqual(cache.find("k", "390", 100).values.map((item) => item.value), ["39000", "3900"]);
	assert.deepEqual(cache.find("k", "39000", 100).values.map((item) => item.value), ["39000"]);
	cache.remember("k", "", 100, { values: values("North East", "West"), truncated: false });
	assert.deepEqual(cache.find("k", "EAST", 100).values.map((item) => item.value), ["North East"]);
	assert.equal(cache.find("k", "x", 1).truncated, false);
});

test("values are read again once old, and Refresh forgets them", () => {
	let clock = 0;
	const cache = createValueListCache(() => clock);
	cache.remember("k", "", 100, { values: values("West"), truncated: false });
	clock = valueListLifetimeMs + 1;
	assert.equal(cache.find("k", "", 100), null);
	cache.remember("k", "", 100, { values: values("West"), truncated: false });
	cache.clear();
	assert.equal(cache.find("k", "", 100), null);
});
