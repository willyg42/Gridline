// Keeps the spend ledger (spend-ledger.js) on the server too, when the server
// offers it, so the day's estimate, each workbook's running estimate and the
// daily alert follow a person across browsers and the desktop window. This
// browser's storage stays as the working copy and the fallback: when the server
// has no ledger (a hosted deployment, or an older server), nothing changes.
import { readLedger, readLimit, readWorkbookTallies, writeLedger, writeLimit, writeWorkbookTallies } from "./spend-ledger.js";

const json = { "Content-Type": "application/json" };

async function call(fetchFn, url, init) {
	try {
		const response = await fetchFn(url, init);
		return response.ok ? await response.json() : null;
	} catch {
		return null;
	}
}

// fromView turns the server's answer into this browser's shapes.
export function fromView(view) {
	return {
		ledger: { day: view.day, credits: Number(view.credits) || 0, queries: Number(view.queries) || 0, warned: Boolean(view.warned) },
		tallies: view.workbooks && typeof view.workbooks === "object" ? view.workbooks : {},
		limit: Number.isFinite(view.limit) && view.limit > 0 ? view.limit : null,
		cap: Number.isFinite(view.cap) && view.cap > 0 ? view.cap : null,
		alert: Boolean(view.alert),
	};
}

// store copies the server's figures into this browser's storage.
export function store(storage, view) {
	const local = fromView(view);
	writeLedger(storage, local.ledger);
	writeWorkbookTallies(storage, local.tallies);
	writeLimit(storage, local.limit);
	return local;
}

// loadFromServer reads the person's ledger. When the server has none yet, this
// browser's own tallies are handed over once so nothing counted so far is lost.
// It returns null when the server does not keep a ledger.
export async function loadFromServer(storage, day, fetchFn = globalThis.fetch) {
	let view = await call(fetchFn, `/api/v1/spend?day=${encodeURIComponent(day)}`);
	if (!view) return null;
	const empty = !view.queries && view.limit === null && Object.keys(view.workbooks || {}).length === 0;
	if (empty) {
		const ledger = readLedger(storage, day);
		const tallies = readWorkbookTallies(storage);
		const limit = readLimit(storage);
		if (ledger.queries > 0 || limit !== null || Object.keys(tallies).length > 0) {
			const body = { today: day, ...ledger, limit: limit ?? 0, workbooks: tallies };
			view = (await call(fetchFn, "/api/v1/spend/import", { method: "POST", headers: json, body: JSON.stringify(body) })) || view;
		}
	}
	return store(storage, view);
}

// sendSpend adds one query on the server and returns the new figures, or null.
export async function sendSpend(day, workbook, credits, fetchFn = globalThis.fetch) {
	const view = await call(fetchFn, "/api/v1/spend", { method: "POST", headers: json, body: JSON.stringify({ day, workbook, credits: Number.isFinite(credits) ? credits : 0 }) });
	return view ? fromView(view) : null;
}

// sendCap saves the figure at which the server stops running queries for the
// day (null removes it) and returns the figures, or null.
export async function sendCap(day, cap, fetchFn = globalThis.fetch) {
	const view = await call(fetchFn, "/api/v1/spend/cap", { method: "PUT", headers: json, body: JSON.stringify({ day, cap }) });
	return view ? fromView(view) : null;
}

// sendLimit saves the alert figure (null turns it off) and returns the figures, or null.
export async function sendLimit(day, limit, fetchFn = globalThis.fetch) {
	const view = await call(fetchFn, "/api/v1/spend/limit", { method: "PUT", headers: json, body: JSON.stringify({ day, limit }) });
	return view ? fromView(view) : null;
}
