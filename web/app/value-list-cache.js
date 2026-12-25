// The values a filter offers for a column are read with a warehouse query
// (List of values). They do not change with the grid's sort, the page shown
// or a menu opened again, so they are kept for a while and reused; and once a
// search has every match (the list is not cut short), a longer search that
// contains it is narrowed here, as the server would, with no query at all.
// Refresh forgets them, so values read again after the data changes.

export const valueListLifetimeMs = 10 * 60_000;
const maximumEntries = 60;

// valueListKey is what the values depend on, apart from the search and limit:
// the table, column, other filters, the grid's search and calculated columns.
export function valueListKey(request) {
	const { search, limit, ...rest } = request;
	return JSON.stringify(rest);
}

// createValueListCache keeps results by key. now() is the clock, for tests.
export function createValueListCache(now = () => Date.now()) {
	const entries = new Map();
	return {
		// find is the result for a search: one read for it (with at least as
		// many values), or one narrowed from a complete list of a search it
		// contains. The server matches values containing the search, ignoring
		// case, on the same text it returns.
		find(key, search, limit) {
			const list = entries.get(key) || [];
			const fresh = list.filter((entry) => now() - entry.at < valueListLifetimeMs);
			if (fresh.length !== list.length) entries.set(key, fresh);
			const wanted = search.toLowerCase();
			const exact = fresh.find((entry) => entry.search === search && (entry.limit >= limit || !entry.truncated));
			if (exact) return { values: exact.values.slice(0, limit), truncated: exact.truncated || exact.values.length > limit, cached: true };
			const complete = fresh.find((entry) => !entry.truncated && wanted.includes(entry.search.toLowerCase()));
			if (!complete) return null;
			const values = complete.values.filter((item) => String(item.value ?? "").toLowerCase().includes(wanted));
			return { values: values.slice(0, limit), truncated: values.length > limit, cached: true };
		},
		remember(key, search, limit, result) {
			const list = (entries.get(key) || []).filter((entry) => !(entry.search === search && entry.limit <= limit));
			list.push({ search, limit, values: result.values || [], truncated: Boolean(result.truncated), at: now() });
			entries.delete(key);
			entries.set(key, list.slice(-8));
			while (entries.size > maximumEntries) entries.delete(entries.keys().next().value);
		},
		clear() {
			entries.clear();
		},
	};
}

export const valueListCache = createValueListCache();
