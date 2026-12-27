// A pivot's warehouse time: its four queries (cells, row, column and grand
// totals), counting only those that ran. A part reused from the cache took no
// time now, so its earlier time is left out, in the header as in Query history.

// pivotTiming is { ms, ran, reused }: the time of the parts that ran (null when
// none did), how many ran and how many were reused.
export function pivotTiming(result) {
	const parts = [result?.leaf, result?.rowTotals, result?.columnTotals, result?.grandTotal].filter(Boolean);
	const ran = parts.filter((part) => !part.cached && Number.isFinite(Number(part.elapsedMs)));
	return {
		ms: ran.length ? ran.reduce((total, part) => total + Number(part.elapsedMs), 0) : null,
		ran: ran.length,
		reused: parts.filter((part) => part.cached).length,
	};
}

// noteWait keeps, with a result, how long it took from asking until it was on
// screen, so the header does not pass the queries' time off as the whole wait.
const waits = new WeakMap();
export function noteWait(result, ms) {
	waits.set(result, ms);
}

// The rest of a wait (sending the cells, drawing them) is mentioned from here.
const worthSaying = 1000;

// pivotTimeText is the header's Query time for a pivot, and its tooltip.
export function pivotTimeText(result, format = (value) => value.toLocaleString("en-US")) {
	const { ms } = pivotTiming(result);
	const wait = waits.get(result) || 0;
	if (wait - (ms || 0) >= worthSaying) {
		const inAll = `${(wait / 1000).toFixed(1)} s`;
		const queries = queryTimeText(result, format);
		return { text: `${queries.text} · ${inAll} in all`, title: `${queries.title} On screen ${inAll} after it was asked for: sending the cells and drawing them took the rest.`.trim() };
	}
	return queryTimeText(result, format);
}

function queryTimeText(result, format) {
	const { ms, ran, reused } = pivotTiming(result);
	if (ms === null) return { text: reused ? "Cached" : "—", title: reused ? "Every part of this pivot was reused from the cache, so no query ran." : "" };
	const queries = `${ran} ${ran === 1 ? "query" : "queries"}`;
	return { text: `${format(ms)} ms`, title: `${queries} in Snowflake${reused ? `; ${reused} reused from the cache` : ""}.` };
}
