// Sends the query history to the server, which keeps it for the person signed
// in after the page closes (query_history.go), and reads it back. Entries wait
// a moment and go together; one brought up to date meanwhile goes once. A
// server without a history (a hosted deployment) leaves the session's own.
const url = "/api/v1/query-history";
const settleMs = 500;
const batchLimit = 100;

const waiting = new Map();
let timer = null;
// The sending under way, for a clear to wait for.
let sending = null;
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
export function sendHistory(options = {}) {
	clearTimeout(timer);
	timer = null;
	const mine = Promise.all([sending, sendWaiting(options)]).then(() => {
		if (sending === mine) sending = null;
	});
	sending = mine;
	return mine;
}

async function sendWaiting({ closing = false, fetchFn = (...args) => fetch(...args) }) {
	// What arrives meanwhile waits for its own turn.
	for (let left = waiting.size; keeping && left > 0; left -= batchLimit) {
		const entries = [...waiting.values()].slice(0, Math.min(left, batchLimit));
		if (!entries.length) return;
		for (const { id } of entries) waiting.delete(id);
		try {
			const response = await fetchFn(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entries }), keepalive: closing });
			if (response.status === 404) keeping = false;
		} catch {
			return;
		}
	}
}

const dropQueries = () => {
	for (const [id, entry] of waiting) if (entry.kind !== "change") waiting.delete(id);
};

// clearHistory deletes this person's queries from the server and from what
// waits to be sent; the changes they made stay. It says whether the server
// keeps a history (and so notes that it was cleared), and throws when it could
// not clear it: what waited then still goes.
export async function clearHistory(fetchFn = (...args) => fetch(...args)) {
	if (!keeping) return false;
	// What is on its way arrives first, so it is there to be deleted.
	await sending;
	const response = await fetchFn(url, { method: "DELETE" });
	if (response.status === 404) keeping = false;
	else if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "The history could not be cleared.");
	dropQueries();
	return keeping;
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
