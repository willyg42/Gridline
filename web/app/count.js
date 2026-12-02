// What to show for row counts and page status. Pure functions; the DOM and
// network code that uses them lives in row-count.js.
import { number } from "./format.js";

// pageStatus is "Page 3", "Page 3 of 12", or "Page 3 of ~12". A total only
// makes sense while the result is the whole table: once a search or filter
// applies, the table's count no longer describes it. An exact count is
// preferred over the provider's approximate one.
export function pageStatus({ pageIndex, pageSize, exactCount, approximateRows, unfiltered }) {
	let status = `Page ${number.format(pageIndex)}`;
	if (exactCount !== null && unfiltered) {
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
