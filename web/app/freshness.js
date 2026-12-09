// The freshness and cost stamps: how old what you are looking at is, when the
// table last changed, and roughly what the queries have cost. Credits are an
// estimate (query time x the warehouse size's hourly rate), never a bill: the
// warehouse is shared, billed per second with a one-minute minimum when it
// resumes, and exact per-query figures arrive hours later with extra privileges.
import { api, apiHooks } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { number } from "./format.js";
import { activeConnectedTable } from "./workbook-access.js";

export function creditsFor(elapsedMs, creditsPerHour) {
	if (!Number.isFinite(elapsedMs) || !(creditsPerHour > 0)) return null;
	return (elapsedMs / 3_600_000) * creditsPerHour;
}

export function formatCredits(credits) {
	if (credits === null || credits === undefined) return "";
	if (credits === 0) return "0 credits";
	if (credits < 0.0001) return "<0.0001 credits";
	return `${credits < 0.01 ? credits.toFixed(4) : credits < 1 ? credits.toFixed(3) : credits.toFixed(2)} credits`;
}

export function agoText(nowMs, thenMs) {
	if (!Number.isFinite(thenMs)) return "";
	const seconds = Math.max(0, Math.round((nowMs - thenMs) / 1000));
	if (seconds < 45) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `${hours} h ago`;
	return `${Math.round(hours / 24)} d ago`;
}

// freshnessDisplay says how old the data on screen is and when its table changed.
export function freshnessDisplay({ readAt, info, nowMs }) {
	if (!readAt) return { value: "—", detail: "Not queried yet", title: "" };
	const read = Date.parse(readAt);
	const value = `Read ${agoText(nowMs, read)}`;
	const readTitle = `Read from Snowflake at ${new Date(read).toLocaleString()}`;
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

// computeDisplay shows the warehouse, its size, and the estimated cost.
export function computeDisplay({ warehouse, info, lastMs, spend }) {
	const size = info?.warehouseSize || "";
	const rate = info?.creditsPerHour || 0;
	const parts = [size || "Query warehouse"];
	let title = "";
	if (rate > 0) {
		const last = creditsFor(lastMs, rate);
		if (last !== null && lastMs > 0) parts.push(`≈${formatCredits(last)}`);
		const session = creditsFor(spend?.elapsedMs, rate);
		if (session !== null && spend.queries > 0) parts.push(`session ≈${formatCredits(session)}`);
		title = `Estimated from query time × the ${size} warehouse's ${number.format(rate)} credit(s) per hour${info.sample ? " (demo figures)" : ""}. ` +
			`${spend?.queries ? `${number.format(spend.queries)} warehouse queries so far in this session. ` : ""}` +
			"Actual billing is per second with a one-minute minimum when the warehouse resumes, and the warehouse is shared, so treat this as a guide.";
	} else if (info) {
		title = "The warehouse size is not visible to this role, so no cost estimate is shown.";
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
}

const spendUrl = /^\/api\/v1\/(pivot|distinct-values|column-statistics|matching-count|count)(\?|$)/;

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
	const note = pivotCostNote(state.lastPivot, state.source, info?.creditsPerHour || 0);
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
		text: `Last run ≈${formatCredits(credits)}`,
		title: `The last pivot on this table took ${(lastPivot.ms / 1000).toFixed(1)} s of warehouse time. A larger cell limit or more fields can take longer; billing is per second with a one-minute minimum when the warehouse resumes, so treat this as a guide.`,
	};
}

export function renderFreshness() {
	const table = activeConnectedTable();
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const fresh = freshnessDisplay({ readAt: table?.lastRefreshedAt, info, nowMs: Date.now() });
	elements.freshness.textContent = fresh.value;
	elements.freshnessDetail.textContent = fresh.detail;
	elements.freshnessMetric.title = fresh.title;
	elements.freshnessMetric.classList.toggle("stale", Boolean(fresh.stale));
	const spend = state.spend?.source === state.source ? state.spend : null;
	const active = state.pivotResult?.leaf || state.page;
	const compute = computeDisplay({ warehouse: active?.warehouse, info, lastMs: active?.elapsedMs, spend });
	elements.warehouse.textContent = compute.value;
	elements.warehouseDetail.textContent = compute.detail;
	elements.warehouseMetric.title = compute.title;
}

// loadSourceInfo fetches what the stamps need once per source and keeps it for
// the rest of the visit; a refresh asks again so a newer change time shows.
export async function loadSourceInfo(force = false) {
	const source = state.source;
	const recent = state.sourceInfo?.source === source && state.sourceInfo.info && Date.now() - state.sourceInfo.fetchedAt < 120_000;
	if (!source || (!force && recent)) return;
	state.sourceInfoController?.abort();
	const controller = new AbortController();
	state.sourceInfoController = controller;
	try {
		const info = await api(`/api/v1/source-info?${new URLSearchParams({ source })}`, { signal: controller.signal, fallbackMessage: "Source information unavailable" });
		if (controller.signal.aborted || source !== state.source) return;
		state.sourceInfo = { source, info, fetchedAt: Date.now() };
	} catch {
		if (controller.signal.aborted) return;
		// The stamps are a courtesy: without them the grid works as before.
		state.sourceInfo = { source, info: null };
	} finally {
		if (state.sourceInfoController === controller) state.sourceInfoController = null;
		renderFreshness();
	}
}

export function registerFreshnessEvents() {
	apiHooks.onResult = observeResult;
	// "Read 2 min ago" has to keep moving while the page sits open.
	setInterval(renderFreshness, 30_000);
}
