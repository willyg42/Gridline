const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkbookStore } = require("./workbook-store.js");

// A small in-memory stand-in for the parts of IndexedDB the store uses.
function fakeIndexedDB() {
	const data = new Map();
	const later = (callback) => setImmediate(callback);
	const database = {
		createObjectStore() {},
		transaction() {
			const transaction = {
				objectStore: () => ({
					get: (key) => request(() => data.get(key)),
					put: (value, key) => request(() => { data.set(key, value); }),
					delete: (key) => request(() => { data.delete(key); }),
					clear: () => request(() => data.clear()),
				}),
			};
			function request(run) {
				const result = { result: undefined };
				later(() => { result.result = run(); later(() => transaction.oncomplete?.()); });
				return result;
			}
			return transaction;
		},
	};
	return {
		data,
		open() {
			const request = {};
			later(() => { request.result = database; request.onupgradeneeded?.call(null); request.onsuccess?.(); });
			return request;
		},
	};
}

function memoryStorage(initial = {}) {
	const values = new Map(Object.entries(initial));
	return { values, getItem: (key) => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}

test("a workbook larger than local storage allows is stored and read back", async () => {
	const indexedDB = fakeIndexedDB();
	const store = createWorkbookStore({ indexedDB, localStorage: memoryStorage() });
	const large = "x".repeat(15 * 1024 * 1024);
	await store.setItem("wb", large);
	assert.equal((await store.getItem("wb")).length, large.length);
	assert.equal(await store.getItem("missing"), null);
});

test("a workbook left in local storage moves to the store on first read", async () => {
	const indexedDB = fakeIndexedDB();
	const localStorage = memoryStorage({ wb: "old" });
	const store = createWorkbookStore({ indexedDB, localStorage });
	assert.equal(await store.getItem("wb"), "old");
	assert.equal(indexedDB.data.get("wb"), "old");
	assert.equal(localStorage.getItem("wb"), null, "the local-storage copy is freed after the move");
	await store.setItem("wb", "new");
	assert.equal(await store.getItem("wb"), "new");
});

test("removing and clearing delete workbooks from both places", async () => {
	const indexedDB = fakeIndexedDB();
	const localStorage = memoryStorage({ legacy: "1" });
	const store = createWorkbookStore({ indexedDB, localStorage });
	await store.setItem("a", "1");
	await store.removeItem("a");
	await store.removeItem("legacy");
	assert.equal(await store.getItem("a"), null);
	assert.equal(localStorage.getItem("legacy"), null);
	await store.setItem("b", "2");
	await store.clear();
	assert.equal(await store.getItem("b"), null);
});

test("without IndexedDB the store uses local storage", async () => {
	const localStorage = memoryStorage();
	const store = createWorkbookStore({ localStorage });
	await store.setItem("wb", "text");
	assert.equal(localStorage.getItem("wb"), "text");
	assert.equal(await store.getItem("wb"), "text");
	assert.equal(await store.usesIndexedDB(), false);
});

// firstrun (round 29): a change made just before a reload was lost, because the
// page went while it was being written.
test("a change kept as the page goes is read first on the next visit, and then stored", async () => {
	const indexedDB = fakeIndexedDB();
	const localStorage = memoryStorage();
	const page = createWorkbookStore({ indexedDB, localStorage });
	await page.setItem("wb", "first");
	assert.equal(page.keepUnfinished("wb", "last"), true);
	const next = createWorkbookStore({ indexedDB, localStorage });
	assert.equal(await next.getItem("wb"), "last");
	assert.equal(indexedDB.data.get("wb"), "last");
	assert.equal(localStorage.getItem("wb:unfinished"), null, "the copy is gone once it is stored");
	await next.setItem("wb", "newer");
	assert.equal(await createWorkbookStore({ indexedDB, localStorage }).getItem("wb"), "newer");
});

test("an older write that finishes late does not remove the kept change, but its own write does", async () => {
	const indexedDB = fakeIndexedDB();
	const localStorage = memoryStorage();
	const page = createWorkbookStore({ indexedDB, localStorage });
	const older = page.setItem("wb", "older");
	page.keepUnfinished("wb", "last");
	await older;
	assert.equal(localStorage.getItem("wb:unfinished"), "last");
	await page.setItem("wb", "last");
	assert.equal(localStorage.getItem("wb:unfinished"), null);
});

test("a change too large to keep at once leaves what is stored alone", async () => {
	const indexedDB = fakeIndexedDB();
	const localStorage = { ...memoryStorage(), setItem() { throw new Error("quota"); } };
	const page = createWorkbookStore({ indexedDB, localStorage });
	await page.setItem("wb", "stored");
	assert.equal(page.keepUnfinished("wb", "large"), false);
	assert.equal(await page.getItem("wb"), "stored");
	const removing = memoryStorage();
	const store = createWorkbookStore({ indexedDB, localStorage: removing });
	store.keepUnfinished("wb", "x");
	await store.removeItem("wb");
	assert.equal(removing.getItem("wb:unfinished"), null);
});

test("each person's workbook has a name of its own in the shared database", async () => {
	const indexedDB = fakeIndexedDB();
	const ana = createWorkbookStore({ indexedDB, localStorage: memoryStorage(), prefix: "ana:" });
	const ben = createWorkbookStore({ indexedDB, localStorage: memoryStorage(), prefix: "ben:" });
	await ana.setItem("workbook", "Ana's");
	assert.equal(await ben.getItem("workbook"), null);
	await ben.removeItem("workbook");
	assert.equal(await ana.getItem("workbook"), "Ana's");
	assert.deepEqual([...indexedDB.data.keys()], ["ana:workbook"]);
});
