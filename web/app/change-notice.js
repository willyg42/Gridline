// "What changed since you last looked": after a table is read again (on open,
// on Refresh, or by automatic refresh), say so when Snowflake reports that the
// table changed after the previous read, and offer to count the difference.
// The comparison is two row counts (then and now, the "then" through time
// travel); it never compares row by row, and it runs only when asked.
import { api } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { activeConnectedTable } from "./workbook-access.js";

// The read time of each table before this visit or the latest refresh, by table id.
const baselines = new Map();
// What the person has dismissed or counted, by table id.
const dismissed = new Set();
const counted = new Map();

const when = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// changeNotice decides what to say. It speaks only when the table's change time
// is later than the previous read, for a table read live (a pinned table does
// not change under the person).
export function changeNotice({ baselineAt, info, asOf }) {
	if (asOf || !baselineAt || !info?.lastChangedAt) return null;
	const since = Date.parse(baselineAt);
	const changed = Date.parse(info.lastChangedAt);
	if (!Number.isFinite(since) || !Number.isFinite(changed) || changed <= since) return null;
	return { since: baselineAt, changedAt: info.lastChangedAt, text: `This table changed after you last looked (${when(baselineAt)}); it last changed ${when(info.lastChangedAt)}.` };
}

// changeText says what a count comparison found.
export function changeText(change, formatNumber = number.format.bind(number)) {
	const difference = change.now - change.then;
	const sign = difference > 0 ? "+" : difference < 0 ? "−" : "";
	const size = formatNumber(Math.abs(difference));
	const summary = difference === 0 ? "the row count is unchanged" : `${sign}${size} ${Math.abs(difference) === 1 ? "row" : "rows"}`;
	return `Since ${when(change.since)}: ${summary} (${formatNumber(change.then)} → ${formatNumber(change.now)}). Edits to existing rows do not change the count.`;
}

// captureBaseline remembers when a table was last read, before a read replaces it.
export function captureBaseline(table) {
	if (table?.id && !baselines.has(table.id)) baselines.set(table.id, table.lastRefreshedAt || "");
}

function forgetBaseline(table) {
	if (!table?.id) return;
	baselines.set(table.id, table.lastRefreshedAt || "");
	dismissed.delete(table.id);
	counted.delete(table.id);
}

export function renderChangeNotice() {
	const strip = elements.changeNotice;
	if (!strip) return;
	const table = activeConnectedTable();
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const notice = table && !dismissed.has(table.id) ? changeNotice({ baselineAt: baselines.get(table.id), info, asOf: table.asOf }) : null;
	strip.hidden = !notice;
	if (!notice) return;
	const result = counted.get(table.id);
	elements.changeNoticeText.textContent = result?.text || notice.text;
	elements.changeNoticeCount.hidden = Boolean(result?.text);
	setUnavailable(elements.changeNoticeCount, result?.busy ? "Counting the changed rows in Snowflake…" : "");
	elements.changeNoticeCount.textContent = result?.busy ? "Counting…" : "Count the difference";
	elements.changeNotice.dataset.since = notice.since;
}

async function countDifference() {
	const table = activeConnectedTable();
	const since = elements.changeNotice.dataset.since;
	if (!table || !since) return;
	counted.set(table.id, { busy: true });
	renderChangeNotice();
	try {
		const change = await api("/api/v1/source-changes", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ source: table.source, since }),
			fallbackMessage: "The row counts could not be compared",
		});
		counted.set(table.id, { text: changeText({ since: change.since, then: change.then, now: change.now }) });
	} catch (error) {
		// Snowflake keeps history for a limited time; say what it said.
		counted.delete(table.id);
		elements.changeNoticeText.textContent = error.message;
	}
	if (counted.has(table.id)) renderChangeNotice();
	else {
		setUnavailable(elements.changeNoticeCount, "");
		elements.changeNoticeCount.textContent = "Count the difference";
	}
}

export function registerChangeNoticeEvents() {
	// Every table starts the visit remembering when it was last read before.
	for (const sheet of state.worksheets || []) {
		for (const object of sheet.objects || []) if (object.type === "connectedTable") captureBaseline(object);
	}
	// A new read is about to replace the read time; keep the old one first.
	elements.refresh?.addEventListener("click", () => {
		const table = activeConnectedTable();
		if (table) forgetBaseline(table);
	});
	elements.changeNoticeCount?.addEventListener("click", countDifference);
	elements.changeNoticeDismiss?.addEventListener("click", () => {
		const table = activeConnectedTable();
		if (table) dismissed.add(table.id);
		renderChangeNotice();
	});
}
