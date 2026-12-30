// A hosted server keeps what the browser remembers apart by person, so whoever
// signs in next on the same computer sees nothing of the last one's: not their
// workbook, its typed cells, the server workbook it was bound to, nor the
// tables they opened. The server names the person in the page it sends. This
// script runs before any other reads storage, and replaces the page's
// localStorage and sessionStorage with views that hold that person's items
// only, so a module cannot forget to keep its own apart. A local run names
// nobody, and storage is used as it is.
(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineBrowserScope = api.applyScope(root);
})(typeof window !== "undefined" ? window : globalThis, function () {
	const prefixFor = (person) => (person ? `gridline-person:${encodeURIComponent(person)}:` : "");

	// scopedStorage is a person's own part of a browser storage.
	function scopedStorage(storage, prefix) {
		const names = () => Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((name) => name.startsWith(prefix));
		return {
			getItem: (key) => storage.getItem(prefix + key),
			setItem: (key, value) => storage.setItem(prefix + key, value),
			removeItem: (key) => storage.removeItem(prefix + key),
			clear: () => { for (const name of names()) storage.removeItem(name); },
			key: (index) => names()[index]?.slice(prefix.length) ?? null,
			get length() { return names().length; },
		};
	}

	// applyScope gives the page its person's storage, and says who that is and
	// what their items are named with. shared is the storage nobody's name is on:
	// what a version before this one kept, whoever it belonged to.
	function applyScope(root) {
		const person = root.document?.querySelector('meta[name="gridline-person"]')?.content || "";
		const prefix = prefixFor(person);
		let shared = null;
		for (const name of person ? ["localStorage", "sessionStorage"] : []) {
			let storage = null;
			// Storage that is turned off throws when it is read, and stays off.
			try { storage = root[name]; } catch { continue; }
			if (!storage) continue;
			if (name === "localStorage") shared = storage;
			Object.defineProperty(root, name, { value: scopedStorage(storage, prefix), configurable: true });
		}
		return { person, prefix, shared };
	}

	return { applyScope, prefixFor, scopedStorage };
});
