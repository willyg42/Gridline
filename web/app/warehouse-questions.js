// Every question Gridline asks Snowflake about a table, other than reading
// rows or building a pivot, passes through observedFetch: a count, column
// statistics, a whole-column total, a lookup. It times the question and hands
// what came back (its query ID, its warehouse time) to the Query history, or
// the message of one that failed. The answer itself is read from a copy, so
// callers see the response untouched.
import { questionFor } from "./run-history-model.js";

export const questionHooks = { onQuestion: null };

const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());

// basisOf says where a count came from: a query (its ID is the query ID), an
// earlier count, the table's metadata, or a background count finished at
// completedAt.
export function basisOf(payload) {
	if (["query", "earlier", "metadata"].includes(payload?.basis)) return { basis: payload.basis };
	if (payload?.state === "ready" && payload?.completedAt) return { basis: "background", countedAt: payload.completedAt };
	return {};
}

// askedScope is the search and filters a column profile's request names, which
// for a whole-table total are none, whatever the view is narrowed to; null when
// the request cannot be read.
export function askedScope(init) {
	try {
		const body = JSON.parse(init.body);
		return { search: body.search || "", searchColumns: body.searchColumns || [], filters: body.filters || [] };
	} catch {
		return null;
	}
}

// askedColumns are the column keys a total or a profile asks about, from its request body,
// so its history entry can name them; [] when it names none.
export function askedColumns(init) {
	try {
		const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
		return (Array.isArray(body?.columns) ? [...body.columns, ...(body.times || [])] : [body?.column]).map((column) => (typeof column === "string" ? column : column?.key)).filter((key) => typeof key === "string" && key).slice(0, 5);
	} catch {
		return [];
	}
}

// askedRows is the stretch of rows a total covers, { from, to }, or null for
// whole columns.
export function askedRows(init) {
	try {
		const { rows } = JSON.parse(init.body);
		return Number.isFinite(rows?.from) && Number.isFinite(rows?.to) ? { from: rows.from, to: rows.to } : null;
	} catch {
		return null;
	}
}

// askedConditions are a total's conditions ([{ column, criterion }], as SUMIFS
// has them) and what else it asks of the numbers: the share of them at or below
// a median or percentile, how spread out they are, the nth from an end, or how
// many are different. A request for `several` totals at once names the columns
// its conditions are on.
export function askedConditions(init) {
	try {
		const { when, percentiles, spread, nth, distinct, each } = JSON.parse(init.body);
		return {
			...(Array.isArray(each) && each.length ? { several: each.length, by: [...new Set(each.flat().map((condition) => condition.column))].slice(0, 5) } : {}),
			...(distinct === true ? { distinct } : {}),
			...(Array.isArray(when) && when.length ? { when: when.map(({ column, criterion }) => ({ column, criterion })) } : {}),
			...(Array.isArray(percentiles) && percentiles.length ? { share: percentiles[0] } : {}),
			...(spread === true ? { spread } : {}),
			...(Number.isFinite(nth?.count) ? { nth: { count: nth.count, largest: nth.largest === true } } : {}),
		};
	} catch {
		return {};
	}
}

// askedValues is how many values one lookup asks for, and in which column.
export function askedValues(init) {
	try {
		const { column, values } = JSON.parse(init.body);
		return { ...(Array.isArray(values) ? { several: values.length } : {}), ...(typeof column === "string" ? { by: [column] } : {}) };
	} catch {
		return {};
	}
}

// Searches that go on over a long table ask again and again: one entry.
const gatheredQuestions = ["Find"];

// `readFrom` tells of the other worksheet's table a formula reads: its name,
// source, columns and view, for the history to name them by.
export function observedFetch(fetchImpl, url, init, readFrom = null) {
	const question = questionFor(url);
	if (!question) return fetchImpl(url, init);
	const profile = question === "Column statistics";
	const columns = question === "Whole-column total" || profile ? askedColumns(init) : [];
	const asked = profile ? askedScope(init) : null;
	const range = question === "Whole-column total" ? askedRows(init) : null;
	const about = { ...(columns.length ? { columns } : {}), ...(range ? { range } : {}), ...(asked ? { asked } : {}), ...(question === "Whole-column total" ? askedConditions(init) : question === "Lookup" ? askedValues(init) : {}), ...(gatheredQuestions.includes(question) ? { gathered: true } : {}), ...(readFrom ? { of: readFrom() } : {}) };
	const started = now();
	return Promise.resolve(fetchImpl(url, init)).then((response) => {
		if (response?.ok && typeof response.clone === "function") {
			const waited = Math.max(0, Math.round(now() - started));
			response.clone().json().then((payload) => {
				// A look in the server's cache that found nothing asked Snowflake nothing.
				// A lookup that found nothing did read the table.
				if (payload?.found === false && question !== "Lookup") return;
				// Nor did a total this view cannot give.
				if (payload?.unavailable === true) return;
				// A background count still under way has no answer yet.
				if (payload?.state === "queued" || payload?.state === "running" || payload?.state === "idle") return;
				// The warehouse's own time where the answer says it, else the wait.
				const elapsedMs = Number.isFinite(payload?.elapsedMs) ? payload.elapsedMs : waited;
				questionHooks.onQuestion?.({ question, elapsedMs, queryId: payload?.queryId || "", cached: payload?.cached === true, ...basisOf(payload), ...about });
			}, () => {});
		} else if (response && !response.ok && typeof response.clone === "function") {
			const fallback = `Snowflake answered ${response.status || "with an error"}`;
			response.clone().json().then((payload) => (typeof payload?.error === "string" && payload.error) || fallback, () => fallback)
				.then((message) => questionHooks.onQuestion?.({ question, failed: message, ...about }));
		}
		return response;
	});
}
