import test from "node:test";
import assert from "node:assert/strict";
import { fromView, loadFromServer, sendCap, sendLimit, sendSpend, store } from "./spend-sync.js";

const memory = () => {
	const data = new Map();
	return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
};
const reply = (body, ok = true) => async () => ({ ok, json: async () => body });
const view = (extra = {}) => ({ day: "2026-12-19", credits: 1.5, queries: 3, warned: false, limit: null, workbooks: {}, ...extra });

test("the server's figures become this browser's shapes", () => {
	const local = fromView(view({ limit: 4, alert: true, workbooks: { w: { credits: 2, queries: 5, since: "a", last: "b" } } }));
	assert.deepEqual(local.ledger, { day: "2026-12-19", credits: 1.5, queries: 3, warned: false });
	assert.equal(local.limit, 4);
	assert.equal(local.alert, true);
	assert.equal(local.tallies.w.queries, 5);
	assert.equal(fromView(view({ limit: null })).limit, null);
});

test("storing the server's figures replaces this browser's copy, and clears a removed alert", () => {
	const storage = memory();
	storage.setItem("gridline:spend:daily-alert", "9");
	store(storage, view());
	assert.equal(storage.getItem("gridline:spend:daily-alert"), null);
	assert.equal(JSON.parse(storage.getItem("gridline:spend:today")).queries, 3);
});

test("loading reads the server's ledger, and says nothing is kept when the server has none", async () => {
	const storage = memory();
	const figures = await loadFromServer(storage, "2026-12-19", reply(view({ limit: 2 })));
	assert.equal(figures.ledger.credits, 1.5);
	assert.equal(storage.getItem("gridline:spend:daily-alert"), "2");
	assert.equal(await loadFromServer(storage, "2026-12-19", reply({ error: "x" }, false)), null);
	assert.equal(await loadFromServer(storage, "2026-12-19", async () => { throw new Error("offline"); }), null);
});

test("an empty server ledger takes this browser's tallies once", async () => {
	const storage = memory();
	storage.setItem("gridline:spend:today", JSON.stringify({ day: "2026-12-19", credits: 2, queries: 4, warned: false }));
	storage.setItem("gridline:spend:daily-alert", "5");
	storage.setItem("gridline:spend:workbooks", JSON.stringify({ w: { credits: 3, queries: 6, since: "a", last: "b" } }));
	const calls = [];
	const fetchFn = async (url, init) => {
		calls.push([url, init?.method || "GET", init?.body]);
		return url.startsWith("/api/v1/spend/import")
			? { ok: true, json: async () => view({ credits: 2, queries: 4, limit: 5, workbooks: { w: { credits: 3, queries: 6, since: "a", last: "b" } } }) }
			: { ok: true, json: async () => view({ credits: 0, queries: 0, limit: null }) };
	};
	const figures = await loadFromServer(storage, "2026-12-19", fetchFn);
	assert.deepEqual(calls.map((call) => call[1]), ["GET", "POST"]);
	const sent = JSON.parse(calls[1][2]);
	assert.deepEqual([sent.today, sent.queries, sent.limit, sent.workbooks.w.queries], ["2026-12-19", 4, 5, 6]);
	assert.equal(figures.ledger.queries, 4);
	// A server that already has figures is not sent anything.
	calls.length = 0;
	await loadFromServer(storage, "2026-12-19", async (url, init) => { calls.push(url); return { ok: true, json: async () => view() }; });
	assert.equal(calls.length, 1);
});

test("a query and an alert figure are sent as small requests", async () => {
	let seen;
	const fetchFn = async (url, init) => { seen = [url, init.method, JSON.parse(init.body)]; return { ok: true, json: async () => view({ alert: true, limit: 1 }) }; };
	const figures = await sendSpend("2026-12-19", "w1", 0.25, fetchFn);
	assert.deepEqual(seen, ["/api/v1/spend", "POST", { day: "2026-12-19", workbook: "w1", credits: 0.25 }]);
	assert.equal(figures.alert, true);
	await sendSpend("2026-12-19", "", null, fetchFn);
	assert.equal(seen[2].credits, 0);
	await sendLimit("2026-12-19", null, fetchFn);
	assert.deepEqual(seen, ["/api/v1/spend/limit", "PUT", { day: "2026-12-19", limit: null }]);
	assert.equal(await sendSpend("d", "w", 1, async () => { throw new Error("offline"); }), null);
});

test("the cap comes back with the figures and is saved with its own request", async () => {
	assert.equal(fromView(view({ cap: 3 })).cap, 3);
	assert.equal(fromView(view()).cap, null);
	let seen;
	const fetchFn = async (url, init) => { seen = [url, init.method, JSON.parse(init.body)]; return { ok: true, json: async () => view({ cap: 2 }) }; };
	const figures = await sendCap("2026-12-19", 2, fetchFn);
	assert.deepEqual(seen, ["/api/v1/spend/cap", "PUT", { day: "2026-12-19", cap: 2 }]);
	assert.equal(figures.cap, 2);
});
