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
		reused: parts.filter((part) => part.cached && !part.readForThis).length,
	};
}

const readParts = (result) => [result?.leaf, result?.rowTotals, result?.columnTotals, result?.grandTotal, ...(result?.levelTotals || []).flatMap((level) => [level.rows, level.cells])].filter(Boolean);

// stampReads notes on an answer's reused parts when each was read, as the
// answer arrives: an update can ask more than once, and the first answer is
// older by the time the last one is here. It returns the answer.
export function stampReads(result, now = Date.now()) {
	for (const part of readParts(result)) if (Number(part.ageMs) > 0) part.readAt = now - Number(part.ageMs);
	return result;
}

// oldestRead is when the oldest reused part of an answer was read, or null
// when all of it was read for this request.
export function oldestRead(result) {
	const reads = readParts(result).map((part) => part.readAt).filter(Number.isFinite);
	return reads.length ? Math.min(...reads) : null;
}

// readBeforeAsked is when the oldest of a pivot's figures were read, when that
// was before the update that shows them was asked for at `asked`; null when
// all were read for it. A part the same update read already, for another of
// its questions, is no older figure: it is not counted as reused either.
export function readBeforeAsked(result, asked) {
	for (const part of readParts(result)) if (part.cached && !(part.readAt < asked)) part.readForThis = true;
	const reads = [oldestRead(result), oldestRead(result?.sameDays?.result), result?.comparedRead?.readAt].filter((read) => Number.isFinite(read) && read < asked);
	return reads.length ? Math.min(...reads) : null;
}

// heldFromBefore says whether reused figures are old enough to be called
// cached: those read in the last minute, as when a pivot just built is read
// again with more cells, are simply just read (under the same read time).
const justRead = 60_000;
export const heldFromBefore = (readAt, asked) => readAt !== null && asked - readAt >= justRead;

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
	if (ms === null) return { text: reused ? "Cached" : "—", title: reused ? "Every part of this pivot was reused from the cache, so no query ran. Refresh reads it again." : "" };
	const queries = `${ran} ${ran === 1 ? "query" : "queries"}`;
	return { text: `${format(ms)} ms`, title: `${queries} in Snowflake${reused ? `; ${reused} reused from the cache` : ""}.` };
}
