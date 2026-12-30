(function initializeQuerySessionClient(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineQuerySessions = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function querySessionClientFactory() {
	"use strict";

	function queryFingerprint(query) {
		return JSON.stringify(query);
	}

	function sessionDefinition(query) {
		return {
			source: query.source,
			limit: query.pageSize,
			sort: query.sort,
			direction: query.direction,
			thenBy: query.thenBy,
			search: query.search,
			...(query.searchColumns?.length ? { searchColumns: query.searchColumns } : {}),
			filters: query.filters,
			columns: query.columns,
			calculatedColumns: query.calculatedColumns,
			...(query.unique ? { unique: true } : {}),
			...(query.sortOrders?.length ? { sortOrders: query.sortOrders } : {}),
		};
	}

	async function responseError(response, fallback) {
		try {
			return (await response.json()).error || fallback;
		} catch {
			return fallback;
		}
	}

	function createQuerySessionClient({ fetchImpl, getSession, setSession, isCurrent }) {
		if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl is required");
		const currentSession = typeof getSession === "function" ? getSession : () => null;
		const rememberSession = typeof setSession === "function" ? setSession : () => {};
		const requestIsCurrent = typeof isCurrent === "function" ? isCurrent : () => true;

		async function ensure(query, signal, epoch) {
			const fingerprint = queryFingerprint(query);
			const existing = currentSession();
			if (existing?.fingerprint === fingerprint) {
				if (existing.id) return existing.id;
				if (existing.promise) return existing.promise;
			}
			const request = fetchImpl("/api/v1/query-sessions", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(sessionDefinition(query)),
				signal,
			}).then(async (response) => {
				if (!response.ok) throw new Error(await responseError(response, "Could not create query session"));
				const session = await response.json();
				if (requestIsCurrent(epoch) && currentSession()?.fingerprint === fingerprint) {
					rememberSession({ fingerprint, id: session.id, expiresAt: session.expiresAt, promise: null });
				}
				return session.id;
			});
			rememberSession({ fingerprint, id: "", expiresAt: "", promise: request });
			try {
				return await request;
			} catch (error) {
				if (currentSession()?.promise === request) rememberSession(null);
				throw error;
			}
		}

		async function requestPage(query, params, signal, epoch, fallback) {
			let sessionID = await ensure(query, signal, epoch);
			let response = await fetchImpl(`/api/v1/query-sessions/${encodeURIComponent(sessionID)}/pages?${params}`, { signal });
			if (response.status === 410) {
				rememberSession(null);
				sessionID = await ensure(query, signal, epoch);
				response = await fetchImpl(`/api/v1/query-sessions/${encodeURIComponent(sessionID)}/pages?${params}`, { signal });
			}
			if (!response.ok) throw new Error(await responseError(response, fallback));
			return response.json();
		}

		// askSession posts a question about the session's whole result. A view the
		// provider cannot answer for gives null.
		async function askSession(query, path, body, signal, epoch, fallback) {
			const ask = async () => fetchImpl(`/api/v1/query-sessions/${encodeURIComponent(await ensure(query, signal, epoch))}/${path}`, {
				method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
			});
			let response = await ask();
			if (response.status === 410) {
				rememberSession(null);
				response = await ask();
			}
			if (response.status === 501) return null;
			if (!response.ok) throw new Error(await responseError(response, fallback));
			return response.json();
		}

		return {
			ensure,
			page(query, cursor, signal, epoch) {
				const params = new URLSearchParams();
				if (cursor) params.set("cursor", cursor);
				return requestPage(query, params, signal, epoch, "Query failed");
			},
			pageAtRow(query, row, signal, epoch) {
				return requestPage(query, new URLSearchParams({ row: String(row) }), signal, epoch, "Could not go to that row");
			},
			// dataEdge asks where Ctrl with Up or Down lands beyond the loaded
			// rows: { row, exact, rows }, or null when this view cannot say.
			dataEdge(query, edge, signal, epoch) {
				return askSession(query, "data-edge", edge, signal, epoch, "Could not find the end of the data");
			},
			// findNext asks for the next row beyond the loaded rows with a cell
			// that contains the text: { row, found, exact, rows }, or null when
			// this view cannot say.
			findNext(query, find, signal, epoch) {
				return askSession(query, "find", find, signal, epoch, "Could not search the whole table");
			},
			// totals asks for the selection summary of whole columns over every
			// row, or null when this view cannot say.
			// rank asks what conditional formatting's ranking rules need from
			// every row: { rules: [{ available, low, high }] }, or null.
			rank(query, rules, signal, epoch) {
				return askSession(query, "rank", { rules }, signal, epoch, "Could not rank the whole column");
			},
			totals(query, columns, signal, epoch, when = null, rows = null, want = null) {
				// want asks too for the value that part of the column's numbers
				// are at or below (0.5 is the median), for how spread out they
				// are ({ spread }), or for the nth of them from an end alone
				// ({ nth, largest }). `each` asks for the totals under several
				// sets of conditions at once, answered in `each`.
				const wanted = want === null ? {} : typeof want === "number" ? { percentiles: [want] } : want.times ? { times: want.times } : want.each ? { each: want.each } : want.distinct ? { distinct: true } : want.spread ? { spread: true } : { nth: { count: want.nth, largest: want.largest === true } };
				return askSession(query, "totals", { columns, ...(when ? { when } : {}), ...(rows ? { rows } : {}), ...wanted }, signal, epoch, "Could not total the whole column");
			},
			// lookup finds the first row whose column equals a value, for XLOOKUP
			// and VLOOKUP over whole columns; with `values`, for each of them,
			// answered in `each`.
			lookup(query, question, signal, epoch) {
				return askSession(query, "lookup", question, signal, epoch, "Could not look the value up");
			},
			clear() { rememberSession(null); },
		};
	}

	return { createQuerySessionClient, queryFingerprint, sessionDefinition };
});
