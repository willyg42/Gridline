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
