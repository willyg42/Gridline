// Where workbooks are kept in the browser: IndexedDB, which holds far more than
// local storage (about 5 MB), so a workbook as large as a workbook file can be
// kept. The interface mirrors local storage, made asynchronous. A workbook that
// an earlier version left in local storage is moved here the first time it is
// read. Without IndexedDB (an old browser, a locked-down profile) it falls back
// to local storage.
(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineWorkbookStore = api.createWorkbookStore({ indexedDB: root.indexedDB, localStorage: root.localStorage });
})(typeof window !== "undefined" ? window : globalThis, function () {
	const databaseName = "gridline";
	const storeName = "workbooks";

	function createWorkbookStore({ indexedDB, localStorage }) {
		let opening = null;

		function open() {
			if (!indexedDB) return Promise.resolve(null);
			opening ||= new Promise((resolve) => {
				let request;
				try {
					request = indexedDB.open(databaseName, 1);
				} catch {
					resolve(null);
					return;
				}
				request.onupgradeneeded = () => request.result.createObjectStore(storeName);
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => resolve(null);
				request.onblocked = () => resolve(null);
			});
			return opening;
		}

		function run(database, mode, action) {
			return new Promise((resolve, reject) => {
				const transaction = database.transaction(storeName, mode);
				const request = action(transaction.objectStore(storeName));
				transaction.oncomplete = () => resolve(request.result);
				transaction.onerror = () => reject(transaction.error);
				transaction.onabort = () => reject(transaction.error || new Error("The workbook could not be stored"));
			});
		}

		const legacy = {
			get(key) { try { return localStorage?.getItem(key) ?? null; } catch { return null; } },
			remove(key) { try { localStorage?.removeItem(key); } catch { /* nothing to remove */ } },
		};

		return {
			async getItem(key) {
				const database = await open();
				if (!database) return legacy.get(key);
				const stored = await run(database, "readonly", (store) => store.get(key));
				if (stored !== undefined) return stored;
				const old = legacy.get(key);
				if (old === null) return null;
				await run(database, "readwrite", (store) => store.put(old, key));
				legacy.remove(key);
				return old;
			},
			async setItem(key, value) {
				const database = await open();
				if (!database) {
					localStorage.setItem(key, value);
					return;
				}
				await run(database, "readwrite", (store) => store.put(String(value), key));
			},
			async removeItem(key) {
				legacy.remove(key);
				const database = await open();
				if (database) await run(database, "readwrite", (store) => store.delete(key));
			},
			// clear removes every stored workbook; used by tests that need a fresh start.
			async clear() {
				const database = await open();
				if (database) await run(database, "readwrite", (store) => store.clear());
			},
			usesIndexedDB: async () => Boolean(await open()),
		};
	}

	return { createWorkbookStore };
});
