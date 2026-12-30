const test = require("node:test");
const assert = require("node:assert/strict");
const { applyScope, scopedStorage } = require("./browser-scope.js");
const { createWorkbookStore } = require("./workbook-store.js");

function storage(initial = {}) {
	const values = new Map(Object.entries(initial));
	return { values, get length() { return values.size; }, key: (index) => [...values.keys()][index] ?? null, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}
const pageFor = (person, localStorage, sessionStorage = storage()) => ({ localStorage, sessionStorage, document: { querySelector: () => (person ? { content: person } : null) } });

test("each person has a storage of their own", () => {
	const shared = storage({ kept: "before" });
	const ana = pageFor("ANA", shared), ben = pageFor("BEN", shared);
	assert.equal(applyScope(ana).shared, shared);
	applyScope(ben);
	ana.localStorage.setItem("recent", "PAY");
	assert.equal(ana.localStorage.getItem("recent"), "PAY");
	assert.equal(ben.localStorage.getItem("recent"), null);
	assert.equal(ben.localStorage.getItem("kept"), null, "what was kept for everybody is not anybody's");
	ben.localStorage.setItem("recent", "SALES");
	assert.deepEqual([ben.localStorage.length, ben.localStorage.key(0), ben.localStorage.key(1)], [1, "recent", null]);
	ben.localStorage.clear();
	assert.equal(ana.localStorage.getItem("recent"), "PAY", "clearing one person's leaves the others'");
});

test("no name can reach into another's storage", () => {
	const shared = storage();
	const names = ["ANA", "ANA:B", "ANA%3AB", "ana", "A\"NA", "ANÄ"];
	names.forEach((name) => { const page = pageFor(name, shared); applyScope(page); page.localStorage.setItem("B:x", name); });
	assert.equal(shared.values.size, names.length);
});

test("a local run uses the browser's storage as it is", () => {
	const shared = storage({ kept: "here" });
	const page = pageFor("", shared);
	assert.deepEqual(applyScope(page), { person: "", prefix: "", shared: null });
	assert.equal(page.localStorage, shared);
});

test("storage that is turned off stays off", () => {
	const page = { document: { querySelector: () => ({ content: "ANA" }) }, get localStorage() { throw new Error("denied"); }, sessionStorage: null };
	assert.equal(applyScope(page).shared, null);
	assert.throws(() => page.localStorage, /denied/);
});

test("the last change is read back by the person who made it", async () => {
	const shared = storage();
	const storeFor = (person) => createWorkbookStore({ localStorage: scopedStorage(shared, `${person}:`), prefix: `${person}:` });
	storeFor("ANA").keepUnfinished("workbook", "Ana's");
	assert.equal(await storeFor("BEN").getItem("workbook"), null);
	assert.equal(await storeFor("ANA").getItem("workbook"), "Ana's");
});
