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

// pivotTimeText is the header's Query time for a pivot, and its tooltip.
export function pivotTimeText(result, format = (value) => value.toLocaleString("en-US")) {
	const { ms, ran, reused } = pivotTiming(result);
	if (ms === null) return { text: reused ? "Cached" : "—", title: reused ? "Every part of this pivot was reused from the cache, so no query ran." : "" };
	const queries = `${ran} ${ran === 1 ? "query" : "queries"}`;
	return { text: `${format(ms)} ms`, title: `${queries} in Snowflake${reused ? `; ${reused} reused from the cache` : ""}.` };
}
