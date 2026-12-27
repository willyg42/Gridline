// What to show for row counts and page status. Pure functions; the DOM and
// network code that uses them lives in row-count.js.
import { number } from "./format.js";

// tableShare is the matching rows' part of the table to a tenth of a
// percent; a few rows of a billion are "<0.1%", never a misleading 0%.
export function tableShare(rows, tableRows) {
	const share = Math.round((rows / tableRows) * 1000) / 10;
	if (rows > 0 && share < 0.1) return "<0.1%";
	if (rows < tableRows && share >= 100) return ">99.9%";
	return `${number.format(share)}%`;
}

// pageStatus is "Page 3", "Page 3 of 12", or "Page 3 of ~12". A total only
// makes sense while the result is the whole table: once a search or filter
// applies, the table's count no longer describes it. An exact count is
// preferred over the provider's approximate one. Whatever the source answers, a
// total the loaded rows (up to row `lastRow`) have passed is left out.
export function pageStatus({ pageIndex, pageSize, exactCount, approximateRows, unfiltered, matchingRows = null, lastRow = 0 }) {
	let status = `Page ${number.format(pageIndex)}`;
	const total = unfiltered ? exactCount ?? (approximateRows > 0 ? approximateRows : null) : matchingRows;
	if (total !== null && total < Math.max(lastRow, (pageIndex - 1) * pageSize + 1) && (total > 0 || lastRow > 0)) return status;
	if (!unfiltered && matchingRows !== null) {
		status += ` of ${number.format(Math.max(1, Math.ceil(matchingRows / pageSize)))}`;
	} else if (exactCount !== null && unfiltered) {
		status += ` of ${number.format(Math.max(1, Math.ceil(exactCount / pageSize)))}`;
	} else if (approximateRows > 0 && unfiltered) {
		status += ` of ~${number.format(Math.max(1, Math.ceil(approximateRows / pageSize)))}`;
	}
	return status;
}

export function rowRangeText(rowStart, rowEnd, status) {
	return rowStart
		? `Rows ${number.format(rowStart)}–${number.format(rowEnd)} · ${status}`
		: `No rows · ${status}`;
}

const defaultDateTime = (value) => new Date(value).toLocaleString();

// interpretAsyncCount turns the server's background-count status into what the
// UI should do:
//   countState  the state to remember
//   exactCount  the finished count, only when it is ready
//   display     { text, title } for the row-count badge, or null to leave it as is
//   poll        { request, delayMs } for the next request, or null to stop
// "request" means POST (ask the server to start counting) rather than GET.
export function interpretAsyncCount(result, formatDateTime = defaultDateTime) {
	const countState = result.state || "idle";
	if (result.state === "ready" && Number.isFinite(Number(result.rows))) {
		const exactCount = Number(result.rows);
		const updated = result.completedAt ? ` · updated ${formatDateTime(result.completedAt)}` : "";
		return {
			countState, exactCount,
			display: { text: number.format(exactCount), title: `${number.format(exactCount)} exact rows${updated}` },
			poll: null,
		};
	}
	if (result.state === "failed") {
		return {
			countState, exactCount: null,
			display: { text: "Count unavailable", title: result.message || "The background exact count failed" },
			poll: null,
		};
	}
	if (result.state === "idle") {
		// Nothing has asked for this count yet: ask, then keep polling.
		return { countState, exactCount: null, display: null, poll: { request: true, delayMs: 1000 } };
	}
	const retryAfter = Math.max(1000, Math.min(10000, Number(result.retryAfterMs) || 2000));
	return {
		countState, exactCount: null,
		display: {
			text: result.state === "queued" ? "Queued…" : "Counting…",
			title: "The full source table is being counted in the background",
		},
		poll: { request: false, delayMs: retryAfter },
	};
}

// matchingDisplay is what the "Matching rows" tile shows. The tile exists only
// while a search or filter applies, and its number is always the count of
// exactly that definition, never the page or the table.
//   filtered    whether a search or filter applies
//   status      idle | counting | ready | failed
//   rows        the matching count once ready
//   tableRows   the exact table count when known, for a share
//   basis       where a count read from another answer came from
//   seen        on a count the loaded rows passed ("outnumbered"), their number
export function matchingDisplay({ filtered, status, rows = null, seen = 0, tableRows = null, cached = false, elapsedMs = 0, error = "", unique = false, basis = "" }) {
	if (!filtered) return { visible: false };
	// With unique rows the tile counts the combinations, which are not a share of the table's rows.
	if (unique) {
		const display = matchingDisplay({ filtered, status, rows, seen, cached, elapsedMs, error });
		if (status === "ready" && rows !== null) return { ...display, detail: "Exact", title: `${number.format(rows)} unique combinations of the visible columns` };
		return status === "idle" ? { ...display, title: "Count the unique combinations of the visible columns", button: "Count" } : display;
	}
	if (status === "counting") {
		return { visible: true, text: "Counting…", detail: "Counting in Snowflake", title: "Counting the rows that match the search and filters", button: "Stop", buttonTitle: "Stop counting: Snowflake cancels the query", buttonDisabled: false };
	}
	if (status === "ready" && rows !== null) {
		const share = tableRows > 0 && rows <= tableRows ? `${tableShare(rows, tableRows)} of table` : "";
		return {
			visible: true, text: number.format(rows), detail: share || "Exact", button: "Recount", buttonDisabled: false,
			title: `${number.format(rows)} exact matching ${rows === 1 ? "row" : "rows"} · ${basis || (cached ? "from a recent count" : `counted in ${number.format(elapsedMs)} ms`)}`,
		};
	}
	if (status === "outnumbered") {
		return {
			visible: true, text: `At least ${number.format(seen)}`, detail: "Not counted", button: "Count again", buttonDisabled: false,
			title: `The count came back lower than the ${number.format(seen)} matching rows already loaded, so it is not shown. Count again asks once more.`,
		};
	}
	if (status === "failed") {
		return { visible: true, text: "Unavailable", detail: "Could not count", title: error || "The matching count failed", button: "Retry", buttonDisabled: false };
	}
	return { visible: true, text: "—", detail: "Not counted", title: "Count the rows that match the search and filters", button: "Count matches", buttonDisabled: false };
}
