// The freshness and cost stamps: how old what you are looking at is, when the
// table last changed, and roughly what the queries have cost. Credits are an
// estimate (query time x the warehouse size's hourly rate), never a bill: the
// warehouse is shared, billed per second with a one-minute minimum when it
// resumes, and exact per-query figures arrive hours later with extra privileges.
import { api, apiHooks } from "./globals.js";
import { scopedFetchFor } from "./connection-scope.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { agoText, number } from "./format.js";
import { coveredSpan, endSpans, knownTableSpans } from "./partial-periods.js";
import { readTableEnd } from "./data-end.js";
import { shownRead } from "./pivot-steps.js";
import { activeConnectedTable, tableReadKey } from "./workbook-access.js";
import { showToast } from "./toast.js";
import { renderChangeNotice } from "./change-notice.js";
import { loadFromServer, sendSpend } from "./spend-sync.js";
import { addSpend, addWorkbookSpend, dayKey, readLedger, readLimit, readWorkbookTallies, shouldAlert, writeLedger, writeLimit, writeWorkbookTallies } from "./spend-ledger.js";

export function creditsFor(elapsedMs, creditsPerHour) {
	if (!Number.isFinite(elapsedMs) || !(creditsPerHour > 0)) return null;
	return (elapsedMs / 3_600_000) * creditsPerHour;
}

// formatCredits writes an amount of credits. `words` go before an estimate
// ("about", "at most", "up to about"); one too small to write is said to be
// less than the least amount written, which needs none of them.
export function formatCredits(credits, words = "") {
	if (credits === null || credits === undefined) return "";
	if (credits === 0) return "0 credits";
	if (credits < 0.0001) return "less than 0.0001 credits";
	return `${words ? `${words} ` : ""}${credits < 0.01 ? credits.toFixed(4) : credits < 1 ? credits.toFixed(3) : credits.toFixed(2)} credits`;
}

export { agoText };

// freshnessDisplay says how old the data on screen is and when its table changed.
// latestDataNote says where the data ends when that is more than a month
// before today, from the date spans a pivot reads ("Latest data Oct 27, 2026 ·
// 59 days ago", or "Latest data Oct 2026 · 60 days ago" for monthly figures,
// counted from the month's last day), so "last month" is not read as data that
// is not there. Empty when the data is recent or no date field is used.
export function latestDataNote(spans, nowMs) {
	const [span] = (spans || []).map(coveredSpan).filter((each) => /^\d{4}-\d{2}-\d{2}/.test(String(each?.last || "")))
		.sort((left, right) => String(right.last).localeCompare(String(left.last)));
	if (!span) return "";
	const last = String(span.last).slice(0, 10);
	const ends = Date.parse(`${last}T00:00:00`);
	// Calendar days, from today's local date: elapsed hours would count a
	// day an hour early across a clock change (59 days at 11 PM read as 60).
	const today = new Date(nowMs);
	const [year, month, day] = last.split("-").map(Number);
	const days = Math.round((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(year, month - 1, day)) / 86_400_000);
	if (!(days > 31)) return "";
	const shown = new Date(ends).toLocaleDateString("en-US", span.monthStarts ? { month: "short", year: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
	return `Latest data ${shown} · ${days} days ago`;
}

// `reused` says that "all" or "some" of a pivot's figures came from the
// server's cache: read at readAt, not when the pivot was asked for.
export function freshnessDisplay({ readAt, info, nowMs, reused = "" }) {
	if (!readAt) return { value: "—", detail: "Not queried yet", title: "" };
	const read = Date.parse(readAt);
	const value = `Read ${agoText(nowMs, read)}`;
	const readTitle = `${reused === "some" ? "Some of these figures were read" : "Read"} from Snowflake at ${new Date(read).toLocaleString()}${reused ? " and reused (answers are kept for up to 5 minutes); Refresh reads them again" : ""}`;
	if (!info) return { value, detail: "Checking the source…", title: readTitle };
	const type = String(info.type || "").toUpperCase();
	if (info.lastChangedAt) {
		const changed = Date.parse(info.lastChangedAt);
		const stale = changed > read;
		return {
			value,
			detail: stale ? "Table changed since — refresh" : `Table changed ${agoText(nowMs, changed)}`,
			title: `${readTitle}. Table last changed ${new Date(changed).toLocaleString()}.${stale ? " Refresh to see the newer data." : ""}`,
			stale,
		};
	}
	if (type.includes("VIEW")) return { value, detail: "View · current when read", title: `${readTitle}. A view reads its tables' current data each time it is queried.` };
	return { value, detail: info.sample ? "Demo data" : "Change time unavailable", title: readTitle };
}

// warehouseStateText says what the warehouse is doing when it is not simply
// ready: a suspended one is resumed, and billed, by the next query.
export function warehouseStateText(info) {
	const state = String(info?.warehouseState || "").toUpperCase();
	if (state === "SUSPENDED") return { label: "Suspended", note: "The warehouse is suspended; the next query resumes it, and a resume is billed for at least one minute. " };
	if (state === "RESUMING" || state === "STARTING") return { label: "Resuming", note: "The warehouse is starting up. " };
	if (state === "SUSPENDING") return { label: "Suspending", note: "" };
	const seconds = Number(info?.autoSuspendSeconds) || 0;
	if (state === "STARTED" && seconds > 0) return { label: "", note: `The warehouse suspends after ${seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${seconds} seconds`} idle. ` };
	return { label: "", note: "" };
}

// warehouseSizeNote explains the warehouse's size (X-Small), where it is shown
// or in place of it.
const warehouseSizeNote = (size) => (size ? `${size} is this warehouse's size: a larger one answers faster and costs more per hour. ` : "");

// computeDisplay shows the warehouse, its size and state, and the estimated cost.
export function computeDisplay({ warehouse, info, lastMs, spend, today = null, limit = null, workbook = null, shared = false, cap = null }) {
	const size = info?.warehouseSize || "";
	const rate = info?.creditsPerHour || 0;
	const idle = warehouseStateText(info);
	// In plain words: "X-Small · last query about 0.0010 credits · today about 1.50 credits".
	const parts = [size ? `${size} size` : "Query warehouse"];
	if (idle.label) parts.unshift(idle.label);
	let title = idle.note;
	// The demo's figures are made up and nothing is charged: said so, with no estimate.
	if (info?.sample) {
		parts.splice(parts.length - 1, 1, "demo data, no charge");
		title += warehouseSizeNote(size) + "This is demo data: nothing is charged. On your own Snowflake account this shows an estimate of the credits (Snowflake's unit of billing) your queries use, from their time and the warehouse's hourly rate.";
		return { value: warehouse || info?.warehouse || "—", detail: parts.join(" · "), title };
	}
	if (rate > 0) {
		const last = creditsFor(lastMs, rate);
		if (last !== null && lastMs > 0) parts.push(`last query ${formatCredits(last, "about")}`);
		const session = creditsFor(spend?.elapsedMs, rate);
		if (today && today.queries > 0) parts.push(`today ${formatCredits(today.credits, "about")}`);
		else if (session !== null && spend.queries > 0) parts.push(`this session ${formatCredits(session, "about")}`);
		// The workbook's own running figure, once it says more than today's does.
		if (workbook && workbook.queries > 0 && workbook.credits > (today?.credits || 0) + 0.00005) parts.push(`this workbook ${formatCredits(workbook.credits, "about")}`);
		title += `${warehouseSizeNote(size)}Estimated from query time × the ${size} warehouse's ${number.format(rate)} credit(s) per hour${info.sample ? " (demo figures)" : ""}. ` +
			`${spend?.queries ? `${number.format(spend.queries)} warehouse queries so far in this session. ` : ""}` +
			`${workbook?.queries ? `This workbook ${shared ? "for you" : "in this browser"}: ${formatCredits(workbook.credits, "about")} over ${number.format(workbook.queries)} queries since ${new Date(workbook.since).toLocaleDateString()}. ` : ""}` +
			`${today?.queries ? `Today ${shared ? "for you" : "in this browser"}: ${formatCredits(today.credits, "about")} over ${number.format(today.queries)} queries${limit ? `, against your alert at ${formatCredits(limit)}` : ""}. ` : ""}` +
			`${cap ? `Queries stop for the day at ${formatCredits(cap)}${today && today.credits >= cap ? " and have stopped" : ""}. ` : ""}` +
			"Actual billing is per second with a one-minute minimum when the warehouse resumes, and the warehouse is shared, so treat this as a guide.";
	} else if (info) {
		title += "The warehouse size is not visible to this role, so no cost estimate is shown.";
	}
	return { value: warehouse || info?.warehouse || "—", detail: parts.join(" · "), title };
}

// recordSpend adds one warehouse query's time to this session's tally. The
// tally belongs to one source and is not saved with the workbook.
export function recordSpend(elapsedMs) {
	if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return;
	if (!state.spend || state.spend.source !== state.source) state.spend = { source: state.source, queries: 0, elapsedMs: 0 };
	state.spend.queries += 1;
	state.spend.elapsedMs += elapsedMs;
	recordToday(elapsedMs);
}

// The day's tally is read once and kept; the browser's copy is rewritten as it grows.
let ledger = null;

// recordToday adds the query to today's estimate and, once a day, says so when
// the person's own alert figure is reached.
export function recordToday(elapsedMs, storage = globalThis.localStorage, now = new Date()) {
	if (!storage) return;
	const day = dayKey(now);
	if (!ledger || ledger.day !== day) ledger = readLedger(storage, day);
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	ledger = addSpend(ledger, day, creditsFor(elapsedMs, info?.creditsPerHour || 0));
	const limit = readLimit(storage);
	// With the ledger on the server, the server says when the alert is due.
	if (!serverLedger && shouldAlert(ledger, limit)) {
		ledger = { ...ledger, warned: true };
		showToast(`Today's estimated warehouse use reached ${formatCredits(limit)}, your alert figure. It is an estimate; Gridline does not stop queries.`);
	}
	writeLedger(storage, ledger);
	recordWorkbook(storage, now, creditsFor(elapsedMs, info?.creditsPerHour || 0));
	if (serverLedger) shareSpend(storage, day, creditsFor(elapsedMs, info?.creditsPerHour || 0));
}

// The figure at which the server stops running queries today, or null.
let serverCap = null;
export const currentCap = () => serverCap;
export function setServerCap(cap) {
	serverCap = cap;
	renderFreshness();
}

// True once the server has answered with this person's ledger.
let serverLedger = false;
let sentCount = 0;
let appliedCount = 0;

// shareSpend adds the query to the person's ledger on the server and takes back
// the totals, which include what other browsers have counted. An answer that
// arrives after a later one is ignored.
function shareSpend(storage, day, credits) {
	const sent = ++sentCount;
	sendSpend(day, workbookKey(), credits).then((figures) => {
		if (!figures || sent < appliedCount) return;
		appliedCount = sent;
		const wasCapped = serverCap !== null && ledger && ledger.credits >= serverCap;
		applyServerFigures(storage, figures);
		if (figures.cap !== null && figures.ledger.credits >= figures.cap && !wasCapped) showToast(`Today's estimated warehouse use reached your cap of ${formatCredits(figures.cap)}. Queries are paused until you raise the cap in File › Daily credit alert… or tomorrow.`);
		if (figures.alert) showToast(`Today's estimated warehouse use reached ${formatCredits(figures.limit)}, your alert figure. It is an estimate; Gridline does not stop queries.`);
		renderFreshness();
	});
}

function applyServerFigures(storage, figures) {
	ledger = figures.ledger;
	workbookTallies = figures.tallies;
	writeLedger(storage, figures.ledger);
	writeWorkbookTallies(storage, figures.tallies);
	writeLimit(storage, figures.limit);
	serverCap = figures.cap;
}

// useServerLedger asks the server for the person's ledger. When it keeps one,
// the figures here follow it from then on.
export async function useServerLedger(storage = globalThis.localStorage, now = new Date()) {
	if (!storage) return false;
	const figures = await loadFromServer(storage, dayKey(now));
	if (!figures) return false;
	serverLedger = true;
	ledger = figures.ledger;
	workbookTallies = figures.tallies;
	serverCap = figures.cap;
	renderFreshness();
	return true;
}

export const usingServerLedger = () => serverLedger;

// stopServerLedger goes back to this browser's own tally (used by tests).
export function stopServerLedger() {
	serverLedger = false;
	serverCap = null;
	ledger = null;
	workbookTallies = null;
}

// The running tally of the open workbook, kept with this browser.
let workbookTallies = null;

export function workbookKey() {
	return state.worksheets?.[0]?.id || "";
}

function recordWorkbook(storage, now, credits) {
	const key = workbookKey();
	if (!key) return;
	workbookTallies = addWorkbookSpend(workbookTallies || readWorkbookTallies(storage), key, credits, now.toISOString());
	writeWorkbookTallies(storage, workbookTallies);
}

// workbookSpend is the open workbook's running tally, or null when it has none.
export function workbookSpend(storage = globalThis.localStorage) {
	if (!storage) return null;
	workbookTallies = workbookTallies || readWorkbookTallies(storage);
	return workbookTallies[workbookKey()] || null;
}

// todaySpend is today's tally, or null when nothing has run today.
export function todaySpend(storage = globalThis.localStorage, now = new Date()) {
	if (!storage) return null;
	const day = dayKey(now);
	if (!ledger || ledger.day !== day) ledger = readLedger(storage, day);
	return ledger.queries > 0 ? ledger : null;
}

const spendUrl = /^\/api\/v1\/(pivot|distinct-values|column-statistics|matching-count|count|row-diff)(\?|$)/;

// observeResult counts the warehouse time in a successful API response, once,
// and never for an answer served from a cache.
export function observeResult(url, payload) {
	if (!spendUrl.test(String(url)) || !payload || payload.cached) return;
	const parts = payload.leaf ? [payload.leaf, payload.rowTotals, payload.columnTotals, payload.grandTotal] : [payload];
	let pivotMs = 0;
	for (const part of parts) {
		if (part && !part.cached && Number.isFinite(part.elapsedMs)) {
			recordSpend(part.elapsedMs);
			pivotMs += part.elapsedMs;
		}
	}
	if (payload.leaf && pivotMs > 0) {
		state.lastPivot = { source: state.source, ms: pivotMs };
		renderPivotCost();
	}
}

// renderPivotCost writes the note beside the pivot cell limit.
export function renderPivotCost() {
	if (!elements.pivotCost) return;
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	// Demo data costs nothing, so there is no estimate to give.
	const note = info?.sample ? { text: "", title: "" } : pivotCostNote(state.lastPivot, state.source, info?.creditsPerHour || 0);
	elements.pivotCost.textContent = note.text;
	elements.pivotCost.title = note.title;
}

// pivotCostNote is the short note beside the cell limit: what the last pivot on
// this table cost, as a guide to the next. Empty when there is nothing honest
// to say (another table, or a warehouse size the role cannot see).
export function pivotCostNote(lastPivot, source, creditsPerHour) {
	const credits = lastPivot && lastPivot.source === source ? creditsFor(lastPivot.ms, creditsPerHour) : null;
	if (credits === null) return { text: "", title: "" };
	return {
		text: `Last run ${formatCredits(credits, "about")}`,
		title: `The last pivot on this table took ${(lastPivot.ms / 1000).toFixed(1)} s of warehouse time. A larger cell limit or more fields can take longer; billing is per second with a one-minute minimum when the warehouse resumes, so treat this as a guide.`,
	};
}

// What the server said of each table shown this visit, by connection and
// table. Switching sheets goes back to the table's own answer at once: without
// it the table counted as not described yet until the next look, a minute
// later, and the demo asked about credits it does not use.
const describedSources = new Map();
const describedKey = (source) => JSON.stringify([activeConnectedTable()?.connection || "", source]);
let describing = "";

// describedSource is what the server said this visit of any table, on screen
// or not: null when it had nothing to say, undefined when it was not asked.
export function describedSource(source, connection = "") {
	const key = JSON.stringify([connection, source]);
	if (state.sourceInfo?.source === source && state.sourceInfo.key === key && state.sourceInfo.info) return state.sourceInfo.info;
	return describedSources.get(key)?.info;
}

// describeSource asks about a table no sheet has shown yet, such as one only
// formulas read. It reads metadata, never rows, and is asked once at a time.
const describingOthers = new Map();
export function describeSource(source, connection = "") {
	const key = JSON.stringify([connection, source]);
	if (!describingOthers.has(key)) {
		describingOthers.set(key, scopedFetchFor({ connection })(`/api/v1/source-info?${new URLSearchParams({ source })}`)
			.then((response) => (response.ok ? response.json() : null), () => null).catch(() => null)
			.then((info) => {
				describingOthers.delete(key);
				if (info || !describedSources.has(key)) describedSources.set(key, { source, key, info, fetchedAt: Date.now() });
				return info;
			}));
	}
	return describingOthers.get(key);
}
// describes says state.sourceInfo is of this table on its own connection: two
// connections can have a table of the same name.
const describes = (source, key) => state.sourceInfo?.source === source && (state.sourceInfo.key ?? key) === key;

// recallSourceInfo makes state.sourceInfo that of the table on screen, asking
// for it when this visit has not had it.
export function recallSourceInfo() {
	const { source } = state;
	if (!source || isBlankSheetSource(source)) return;
	const key = describedKey(source);
	if (describes(source, key)) return;
	const known = describedSources.get(key);
	if (known) state.sourceInfo = known;
	if (describing !== key) loadSourceInfo();
}

export function renderFreshness() {
	recallSourceInfo();
	const table = activeConnectedTable();
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const read = shownRead(table);
	const fresh = freshnessDisplay({ readAt: read.at, info, nowMs: Date.now(), reused: read.before });
	// Data that ends well before today says so in place of the change time.
	// The rows of the grid go by what a pivot or the column's statistics have
	// read of the whole table.
	const spans = state.pivotResult ? endSpans(state.pivotResult, tableReadKey(state.pivotResult)) : knownTableSpans(tableReadKey(null));
	const ends = isBlankSheetSource(state.source) ? "" : latestDataNote(spans, Date.now());
	if (!isBlankSheetSource(state.source) && !state.pivotResult) readTableEnd(info, renderFreshness);
	elements.freshness.textContent = fresh.value;
	elements.freshnessDetail.textContent = ends || fresh.detail;
	elements.freshnessMetric.title = ends ? `${fresh.title}. The newest date in this table is more than a month before today, so the latest months are not in the data.` : fresh.title;
	elements.freshnessMetric.classList.toggle("stale", Boolean(fresh.stale || ends));
	renderChangeNotice();
	const spend = state.spend?.source === state.source ? state.spend : null;
	const active = state.pivotResult?.leaf || state.page;
	const compute = computeDisplay({ warehouse: active?.warehouse, info, lastMs: active?.elapsedMs, spend, today: todaySpend(), workbook: workbookSpend(), shared: serverLedger, cap: serverLedger ? serverCap : null, limit: globalThis.localStorage ? readLimit(globalThis.localStorage) : null });
	elements.warehouse.textContent = compute.value;
	elements.warehouseDetail.textContent = compute.detail;
	// The strip may shorten it with an ellipsis; the whole text stays at hand.
	elements.warehouseDetail.title = compute.detail;
	elements.warehouseMetric.title = compute.title;
}

// loadSourceInfo fetches what the stamps need once per source and keeps it for
// the rest of the visit; a refresh asks again so a newer change time shows.
export async function loadSourceInfo(force = false) {
	const source = state.source;
	const key = describedKey(source);
	const recent = describes(source, key) && state.sourceInfo.info && Date.now() - state.sourceInfo.fetchedAt < 120_000;
	// A blank sheet has no table to ask about.
	if (!source || isBlankSheetSource(source) || (!force && recent)) return;
	state.sourceInfoController?.abort();
	const controller = new AbortController();
	state.sourceInfoController = controller;
	describing = key;
	try {
		const info = await api(`/api/v1/source-info?${new URLSearchParams({ source })}`, { signal: controller.signal, fallbackMessage: "Source information unavailable" });
		if (controller.signal.aborted) return;
		// Kept under its own table, whichever is on screen by now.
		const described = { source, key, info, fetchedAt: Date.now() };
		describedSources.set(key, described);
		if (key === describedKey(state.source)) state.sourceInfo = described;
	} catch {
		if (controller.signal.aborted) return;
		// The stamps are a courtesy: without them the grid works as before. A
		// failed look-again keeps what was known rather than blanking it.
		if (key === describedKey(state.source) && (!describes(source, key) || !state.sourceInfo.info)) state.sourceInfo = { source, key, info: null };
	} finally {
		if (state.sourceInfoController === controller) {
			state.sourceInfoController = null;
			describing = "";
		}
		renderFreshness();
	}
}

export function registerFreshnessEvents() {
	apiHooks.onResult = observeResult;
	useServerLedger();
	// "Read 2 min ago" has to keep moving while the page sits open.
	setInterval(renderFreshness, 30_000);
	// A warehouse suspends while the page sits idle, so look again when the
	// window comes back and once a minute while it is showing.
	const lookAgain = () => { if (!document.hidden) loadSourceInfo(true); };
	document.addEventListener("visibilitychange", lookAgain);
	setInterval(lookAgain, 60_000);
}
