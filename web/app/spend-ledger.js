// What the warehouse queries of this browser have cost today, as an estimate
// (query time x the warehouse size's hourly rate), and an optional daily alert.
// It lives in this browser's storage, not in the workbook: it is a habit of the
// person at this computer, not part of what a workbook shares. It never limits
// anything; it only says so when the estimate passes the person's own figure.
const ledgerKey = "gridline:spend:today";
const limitKey = "gridline:spend:daily-alert";

export const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

// freshLedger starts a new day's tally.
export const freshLedger = (day) => ({ day, credits: 0, queries: 0, warned: false });

export function readLedger(storage, day) {
	try {
		const saved = JSON.parse(storage.getItem(ledgerKey) || "null");
		if (saved && saved.day === day && Number.isFinite(saved.credits) && Number.isFinite(saved.queries)) return { day, credits: saved.credits, queries: saved.queries, warned: Boolean(saved.warned) };
	} catch { /* unreadable or unavailable: start the day afresh */ }
	return freshLedger(day);
}

export function writeLedger(storage, ledger) {
	try { storage.setItem(ledgerKey, JSON.stringify(ledger)); } catch { /* not remembered */ }
}

export function readLimit(storage) {
	try {
		const value = Number(storage.getItem(limitKey));
		return Number.isFinite(value) && value > 0 ? value : null;
	} catch { return null; }
}

// writeLimit saves the alert figure, or removes it for null.
export function writeLimit(storage, limit) {
	try {
		if (limit === null) storage.removeItem(limitKey);
		else storage.setItem(limitKey, String(limit));
	} catch { /* not remembered */ }
}

// parseLimit reads what was typed: empty turns the alert off, anything else
// must be a positive number of credits.
export function parseLimit(text, what = "the alert") {
	const trimmed = String(text ?? "").trim();
	if (trimmed === "") return { limit: null };
	const value = Number(trimmed);
	if (!Number.isFinite(value) || value <= 0) return { error: `Enter a number of credits above 0, or leave it empty to turn ${what} off.` };
	return { limit: value };
}

// addSpend adds one query to today's tally (a new day starts a new tally).
// credits is null when the warehouse's rate is not known: the query is counted
// but adds no estimate.
export function addSpend(ledger, day, credits) {
	const base = ledger.day === day ? ledger : freshLedger(day);
	return { ...base, credits: base.credits + (Number.isFinite(credits) ? credits : 0), queries: base.queries + 1 };
}

// ---- Per workbook ------------------------------------------------------
// Beside the day's tally, each workbook keeps its own running estimate, so a
// person can see what one analysis has cost over several days. It is kept in
// this browser only (it is not saved in the workbook or shared), for the most
// recently used workbooks.
const workbooksKey = "gridline:spend:workbooks";
export const maxTrackedWorkbooks = 50;

export function readWorkbookTallies(storage) {
	try {
		const saved = JSON.parse(storage.getItem(workbooksKey) || "{}");
		const tallies = {};
		for (const [key, value] of Object.entries(saved && typeof saved === "object" ? saved : {})) {
			if (value && Number.isFinite(value.credits) && Number.isFinite(value.queries)) tallies[key] = { credits: value.credits, queries: value.queries, since: String(value.since || ""), last: String(value.last || "") };
		}
		return tallies;
	} catch { return {}; }
}

export function writeWorkbookTallies(storage, tallies) {
	try { storage.setItem(workbooksKey, JSON.stringify(tallies)); } catch { /* not remembered */ }
}

// addWorkbookSpend adds one query to a workbook's running tally and drops the
// least recently used workbooks beyond the limit. credits is null when the
// warehouse's rate is not known: the query is counted but adds no estimate.
export function addWorkbookSpend(tallies, key, credits, nowIso) {
	if (!key) return tallies;
	const before = tallies[key] || { credits: 0, queries: 0, since: nowIso, last: nowIso };
	const next = { ...tallies, [key]: { credits: before.credits + (Number.isFinite(credits) ? credits : 0), queries: before.queries + 1, since: before.since || nowIso, last: nowIso } };
	const keys = Object.keys(next);
	if (keys.length <= maxTrackedWorkbooks) return next;
	keys.sort((a, b) => String(next[a].last).localeCompare(String(next[b].last)));
	for (const old of keys.slice(0, keys.length - maxTrackedWorkbooks)) delete next[old];
	return next;
}

// shouldAlert is true once per day, the first time the tally passes the limit.
export const shouldAlert = (ledger, limit) => limit !== null && !ledger.warned && ledger.credits >= limit;
