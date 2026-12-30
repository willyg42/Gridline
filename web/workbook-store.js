// Where workbooks are kept in the browser: IndexedDB, which holds far more than
// local storage (about 5 MB), so a workbook as large as a workbook file can be
// kept. The interface mirrors local storage, made asynchronous. A workbook that
// an earlier version left in local storage is moved here the first time it is
// read. Without IndexedDB (an old browser, a locked-down profile) it falls back
// to local storage. IndexedDB writes take a moment, and a page that is closed
// or reloaded meanwhile does not finish them: the last change is then kept in
// local storage, written at once (keepUnfinished), and read back first.
// On a hosted server each person has workbooks of their own (browser-scope.js):
// prefix goes before their names here, and local storage is already theirs.
(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else {
		const scope = root.GridlineBrowserScope;
		root.GridlineWorkbookStore = api.createWorkbookStore({ indexedDB: root.indexedDB, localStorage: root.localStorage, prefix: scope?.prefix });
		// What a version before this kept for everybody (app/earlier-workbook.js).
		if (scope?.prefix) root.GridlineSharedWorkbookStore = api.createWorkbookStore({ indexedDB: root.indexedDB, localStorage: scope.shared });
	}
})(typeof window !== "undefined" ? window : globalThis, function () {
	const databaseName = "gridline";
	const storeName = "workbooks";

	function createWorkbookStore({ indexedDB, localStorage, prefix = "" }) {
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

		// Where the last change is kept when the page goes before it is stored.
		const unfinished = (key) => `${key}:unfinished`;
		// The copy this page kept. An older write that finishes afterwards leaves
		// it; the write of the copy itself, or any on a later visit, removes it.
		const kept = new Map();
		const finished = (key, value) => {
			if (kept.has(key) && kept.get(key) !== String(value)) return;
			kept.delete(key);
			legacy.remove(unfinished(key));
		};
		const legacy = {
			get(key) { try { return localStorage?.getItem(key) ?? null; } catch { return null; } },
			remove(key) { try { localStorage?.removeItem(key); } catch { /* nothing to remove */ } },
		};

		const store = {
			async getItem(key) {
				const database = await open();
				const late = legacy.get(unfinished(key));
				if (late !== null) {
					// Newer than what is stored: storing it removes the copy.
					await store.setItem(key, late).catch(() => {});
					return late;
				}
				if (!database) return legacy.get(key);
				const stored = await run(database, "readonly", (store) => store.get(prefix + key));
				if (stored !== undefined) return stored;
				const old = legacy.get(key);
				if (old === null) return null;
				await run(database, "readwrite", (store) => store.put(old, prefix + key));
				legacy.remove(key);
				return old;
			},
			async setItem(key, value) {
				const database = await open();
				if (!database) {
					localStorage.setItem(key, value);
					finished(key, value);
					return;
				}
				await run(database, "readwrite", (store) => store.put(String(value), prefix + key));
				finished(key, value);
			},
			// keepUnfinished keeps a value whose write has not finished as the page
			// goes, at once. It says whether it could: local storage holds about 5 MB.
			keepUnfinished(key, value) {
				try {
					localStorage.setItem(unfinished(key), String(value));
					kept.set(key, String(value));
					return true;
				} catch {
					kept.delete(key);
					legacy.remove(unfinished(key));
					return false;
				}
			},
			async removeItem(key) {
				kept.delete(key);
				legacy.remove(key);
				legacy.remove(unfinished(key));
				const database = await open();
				if (database) await run(database, "readwrite", (store) => store.delete(prefix + key));
			},
			// clear removes every stored workbook; used by tests that need a fresh start.
			async clear() {
				const database = await open();
				if (database) await run(database, "readwrite", (store) => store.clear());
			},
			usesIndexedDB: async () => Boolean(await open()),
		};
		return store;
	}

	return { createWorkbookStore };
});
