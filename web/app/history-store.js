// Sends the query history to the server, which keeps it for the person signed
// in after the page closes (query_history.go), and reads it back. Entries wait
// a moment and go together; one brought up to date meanwhile goes once. A
// server without a history (a hosted deployment) leaves the session's own.
const url = "/api/v1/query-history";
const settleMs = 500;
const batchLimit = 100;

const waiting = new Map();
let timer = null;
// Off until the panel is registered, and for good once the server has none.
let keeping = false;

export function startKeepingHistory() {
	keeping = true;
}

export function keepEntry(entry) {
	if (!keeping || !entry?.id) return;
	// Taken out first, so entries go in the order they were last changed.
	waiting.delete(entry.id);
	waiting.set(entry.id, entry);
	timer ??= setTimeout(() => sendHistory(), settleMs);
}

// sendHistory sends what is waiting now; `closing` lets it outlive the page.
export async function sendHistory({ closing = false, fetchFn = (...args) => fetch(...args) } = {}) {
	clearTimeout(timer);
	timer = null;
	while (keeping && waiting.size) {
		const entries = [...waiting.values()].slice(0, batchLimit);
		for (const { id } of entries) waiting.delete(id);
		try {
			const response = await fetchFn(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entries }), keepalive: closing });
			if (response.status === 404) keeping = false;
		} catch {
			return;
		}
	}
}

// loadHistory is { entries, who } as the server keeps them, with what was
// waiting sent first; empty where it keeps none.
export async function loadHistory(fetchFn = (...args) => fetch(...args)) {
	if (!keeping) return { entries: [], who: "" };
	await sendHistory({ fetchFn });
	try {
		const response = await fetchFn(url);
		if (response.status === 404) keeping = false;
		const payload = response.ok ? await response.json() : {};
		return { entries: Array.isArray(payload.entries) ? payload.entries : [], who: payload.who || "" };
	} catch {
		return { entries: [], who: "" };
	}
}
