import test, { after } from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, fresh] = await loadBrowserModules(["./state.js", "./freshness.js"]);
const saved = { source: state.source, spend: state.spend };
after(() => { state.source = saved.source; state.spend = saved.spend; });

test("credits follow query time and the size's hourly rate", () => {
	assert.equal(fresh.creditsFor(3_600_000, 1), 1);
	assert.equal(fresh.creditsFor(1800, 4), 0.002);
	assert.equal(fresh.creditsFor(1000, 0), null);
	assert.equal(fresh.creditsFor(Number.NaN, 1), null);
});

test("credits are shown with sensible precision", () => {
	assert.equal(fresh.formatCredits(0), "0 credits");
	assert.equal(fresh.formatCredits(0.00002), "less than 0.0001 credits");
	assert.equal(fresh.formatCredits(0.00002, "at most"), "less than 0.0001 credits", "a bound on a bound says it once");
	assert.equal(fresh.formatCredits(0.00123, "at most"), "at most 0.0012 credits");
	assert.equal(fresh.formatCredits(0.00123), "0.0012 credits");
	assert.equal(fresh.formatCredits(0.456), "0.456 credits");
	assert.equal(fresh.formatCredits(12.345), "12.35 credits");
});

test("ages read as people say them", () => {
	const now = Date.parse("2026-12-04T12:00:00Z");
	assert.equal(fresh.agoText(now, now - 10_000), "just now");
	assert.equal(fresh.agoText(now, now - 5 * 60_000), "5 min ago");
	assert.equal(fresh.agoText(now, now - 3 * 3_600_000), "3 h ago");
	assert.equal(fresh.agoText(now, now - 72 * 3_600_000), "3 d ago");
});

test("a table that changed after it was read is flagged as stale", () => {
	const now = Date.parse("2026-12-04T12:00:00Z");
	const base = { readAt: "2026-12-04T11:00:00Z", nowMs: now };
	const same = fresh.freshnessDisplay({ ...base, info: { type: "BASE TABLE", lastChangedAt: "2026-12-03T10:00:00Z" } });
	assert.equal(same.value, "Read 1 h ago");
	assert.match(same.detail, /^Table changed 26 h ago$/);
	assert.ok(!same.stale);
	const stale = fresh.freshnessDisplay({ ...base, info: { type: "BASE TABLE", lastChangedAt: "2026-12-04T11:30:00Z" } });
	assert.equal(stale.stale, true);
	assert.match(stale.detail, /refresh/i);
});

test("views, unknown change times and unread tables say so", () => {
	const base = { readAt: "2026-12-04T11:59:00Z", nowMs: Date.parse("2026-12-04T12:00:00Z") };
	assert.match(fresh.freshnessDisplay({ ...base, info: { type: "VIEW" } }).detail, /View/);
	assert.match(fresh.freshnessDisplay({ ...base, info: { type: "BASE TABLE" } }).detail, /unavailable/);
	assert.match(fresh.freshnessDisplay({ ...base, info: null }).detail, /Checking/);
	assert.equal(fresh.freshnessDisplay({ readAt: "", info: null, nowMs: 0 }).detail, "Not queried yet");
});

test("compute shows size, this query and the session as estimates", () => {
	const out = fresh.computeDisplay({ warehouse: "WH", info: { warehouseSize: "Small", creditsPerHour: 2 }, lastMs: 1800, spend: { queries: 3, elapsedMs: 3_600_000 } });
	assert.equal(out.value, "WH");
	assert.equal(out.detail, "Small size · last query about 0.0010 credits · this session about 2.00 credits");
	assert.match(out.title, /shared/);
	const hidden = fresh.computeDisplay({ warehouse: "WH", info: { warehouse: "WH" }, lastMs: 100, spend: null });
	assert.equal(hidden.detail, "Query warehouse");
	assert.match(hidden.title, /not visible/);
});

test("on demo data the compute tile says nothing is charged, with no estimate", () => {
	const out = fresh.computeDisplay({ warehouse: "DEMO_WH", info: { warehouseSize: "X-Small", creditsPerHour: 1, sample: true }, lastMs: 1800, spend: { queries: 3, elapsedMs: 3_600_000 }, today: { credits: 0.5, queries: 4 } });
	assert.equal(out.value, "DEMO_WH");
	assert.equal(out.detail, "demo data, no charge");
	assert.match(out.title, /^X-Small is this warehouse's size: a larger one answers faster and costs more per hour\. This is demo data: nothing is charged\. On your own Snowflake account this shows an estimate/);
});

test("the session tally counts uncached warehouse time once and restarts per source", () => {
	state.source = "A";
	state.spend = null;
	fresh.observeResult("/api/v1/distinct-values", { elapsedMs: 100 });
	fresh.observeResult("/api/v1/distinct-values", { elapsedMs: 100, cached: true });
	fresh.observeResult("/api/v1/counts?source=A", { elapsedMs: 999 });
	fresh.observeResult("/api/v1/pivot", { leaf: { elapsedMs: 10 }, rowTotals: { elapsedMs: 20, cached: true }, columnTotals: { elapsedMs: 30 }, grandTotal: { elapsedMs: 40 } });
	assert.deepEqual({ queries: state.spend.queries, ms: state.spend.elapsedMs }, { queries: 4, ms: 180 });
	state.source = "B";
	fresh.recordSpend(5);
	assert.deepEqual({ source: state.spend.source, queries: state.spend.queries, ms: state.spend.elapsedMs }, { source: "B", queries: 1, ms: 5 });
});

test("the cell limit shows what the last pivot cost, as a guide to the next", () => {
	state.source = "S";
	state.spend = null;
	state.lastPivot = null;
	fresh.observeResult("/api/v1/pivot", { leaf: { elapsedMs: 1000 }, rowTotals: { elapsedMs: 500 }, columnTotals: null, grandTotal: { elapsedMs: 500 } });
	assert.equal(state.lastPivot.ms, 2000, "every warehouse query of one pivot counts");
	const note = fresh.pivotCostNote(state.lastPivot, "S", 4);
	assert.match(note.text, /^Last run about 0\.0022 credits$/);
	assert.match(note.title, /2\.0 s/);
	assert.equal(fresh.pivotCostNote(state.lastPivot, "OTHER", 4).text, "", "another table's cost says nothing");
	assert.equal(fresh.pivotCostNote(state.lastPivot, "S", 0).text, "", "no size, no estimate");
	assert.equal(fresh.pivotCostNote(null, "S", 4).text, "");
	fresh.observeResult("/api/v1/pivot", { cached: true, leaf: { elapsedMs: 5 } });
	assert.equal(state.lastPivot.ms, 2000, "a cached answer cost nothing and does not replace the figure");
});

test("a suspended warehouse is said to be suspended and the next query to resume it", () => {
	const suspended = fresh.computeDisplay({ warehouse: "WH", info: { warehouseSize: "Small", creditsPerHour: 2, warehouseState: "SUSPENDED" }, lastMs: 0, spend: null });
	assert.match(suspended.detail, /^Suspended · Small/);
	assert.match(suspended.title, /resumes it.*at least one minute/);
	const resuming = fresh.warehouseStateText({ warehouseState: "RESUMING" });
	assert.equal(resuming.label, "Resuming");
	const running = fresh.warehouseStateText({ warehouseState: "STARTED", autoSuspendSeconds: 300 });
	assert.equal(running.label, "");
	assert.match(running.note, /suspends after 5 minutes idle/);
	assert.deepEqual(fresh.warehouseStateText(null), { label: "", note: "" });
});

test("today's estimate replaces the session figure and names the alert", () => {
	const out = fresh.computeDisplay({
		warehouse: "WH", info: { warehouseSize: "Small", creditsPerHour: 2 }, lastMs: 0,
		spend: { queries: 1, elapsedMs: 1000 }, today: { credits: 1.5, queries: 12 }, limit: 3,
	});
	assert.equal(out.detail, "Small size · today about 1.50 credits");
	assert.match(out.title, /Today in this browser: about 1\.50 credits over 12 queries, against your alert at 3\.00 credits/);
});

test("a query is added to today's tally, and the alert speaks once when the figure is reached", () => {
	const store = new Map([["gridline:spend:daily-alert", "0.5"]]);
	const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
	state.source = "A";
	state.sourceInfo = { source: "A", info: { creditsPerHour: 1 } };
	const day = new Date(2031, 0, 5);
	fresh.recordToday(3_600_000 * 0.3, storage, day);
	assert.equal(fresh.todaySpend(storage, day).queries, 1);
	fresh.recordToday(3_600_000 * 0.3, storage, day);
	fresh.recordToday(3_600_000 * 0.3, storage, day);
	const saved = JSON.parse(store.get("gridline:spend:today"));
	assert.equal(saved.queries, 3);
	assert.ok(Math.abs(saved.credits - 0.9) < 1e-9);
	assert.equal(saved.warned, true);
	assert.equal(fresh.todaySpend(storage, new Date(2031, 0, 6)), null, "a new day starts with nothing");
});

test("the workbook's running figure is shown once it says more than today's", () => {
	const info = { warehouseSize: "Small", creditsPerHour: 2 };
	const today = { queries: 2, credits: 0.1 };
	const more = fresh.computeDisplay({ warehouse: "WH", info, lastMs: 0, spend: null, today, workbook: { queries: 9, credits: 0.6, since: "2026-12-10T09:00:00Z" } });
	assert.match(more.detail, /today about 0\.100 credits · this workbook about 0\.600 credits/);
	assert.match(more.title, /This workbook in this browser: about 0\.600 credits over 9 queries since /);
	const same = fresh.computeDisplay({ warehouse: "WH", info, lastMs: 0, spend: null, today, workbook: { queries: 2, credits: 0.1, since: "2026-12-19T09:00:00Z" } });
	assert.doesNotMatch(same.detail, /workbook/);
});

test("figures from the server say they are the person's, not this browser's", () => {
	const out = fresh.computeDisplay({ warehouse: "WH", info: { warehouseSize: "Small", creditsPerHour: 2 }, lastMs: 0, spend: null, today: { credits: 1, queries: 2 }, shared: true });
	assert.match(out.title, /Today for you: about 1\.00 credits/);
});

test("with the server's ledger, a query is sent and the totals come back, with the alert once", async () => {
	const store = new Map();
	const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
	state.source = "A";
	state.sourceInfo = { source: "A", info: { creditsPerHour: 1 } };
	state.worksheets = [{ id: "wk1" }];
	const day = new Date(2032, 0, 5);
	const sent = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		sent.push([url, init?.method || "GET", init?.body && JSON.parse(init.body)]);
		const body = url.startsWith("/api/v1/spend?")
			? { day: "2032-01-05", credits: 4, queries: 9, warned: false, limit: 5, workbooks: { wk1: { credits: 4, queries: 9, since: "a", last: "b" } } }
			: { day: "2032-01-05", credits: 5.1, queries: 10, warned: true, limit: 5, alert: true, workbooks: { wk1: { credits: 5.1, queries: 10, since: "a", last: "b" } } };
		return { ok: true, json: async () => body };
	};
	try {
		assert.equal(await fresh.useServerLedger(storage, day), true);
		assert.equal(fresh.usingServerLedger(), true);
		assert.equal(fresh.todaySpend(storage, day).queries, 9, "the server's figure, not this browser's");
		fresh.recordToday(3_600_000 * 0.1, storage, day);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const post = sent.find((call) => call[1] === "POST");
		assert.equal(post[2].workbook, "wk1");
		assert.equal(post[2].day, "2032-01-05");
		assert.ok(Math.abs(post[2].credits - 0.1) < 1e-9);
		assert.equal(fresh.todaySpend(storage, day).queries, 10, "the server's total replaces the local count");
		assert.equal(fresh.workbookSpend(storage).queries, 10);
	} finally {
		fresh.stopServerLedger();
		globalThis.fetch = realFetch;
	}
});

test("the tile says where the cap is, and when it has stopped queries", () => {
	const base = { warehouse: "WH", info: { warehouseSize: "Small", creditsPerHour: 2 }, lastMs: 0, spend: null };
	const under = fresh.computeDisplay({ ...base, today: { credits: 1, queries: 2 }, cap: 3 });
	assert.match(under.title, /Queries stop for the day at 3\.00 credits\. /);
	const over = fresh.computeDisplay({ ...base, today: { credits: 3.2, queries: 9 }, cap: 3 });
	assert.match(over.title, /at 3\.00 credits and have stopped\. /);
	assert.doesNotMatch(fresh.computeDisplay({ ...base, today: { credits: 1, queries: 2 } }).title, /Queries stop/);
});

test("data that ends more than a month before today says where it ends", () => {
	const now = Date.parse("2026-12-25T12:00:00");
	const spans = [{ column: "business_date", first: "2025-10-28", last: "2026-10-27" }, { column: "ship_date", first: "2025-11-01", last: "2026-10-20T00:00:00Z" }];
	assert.equal(fresh.latestDataNote(spans, now), "Latest data Oct 27, 2026 · 59 days ago", "the latest of the date fields");
	assert.equal(fresh.latestDataNote([{ column: "d", first: "2026-12-01", last: "2026-12-20" }], now), "", "recent data needs no note");
	assert.equal(fresh.latestDataNote([], now), "");
	assert.equal(fresh.latestDataNote([{ column: "d", first: "2025-01-01", last: "2026-10-01", monthStarts: true }], Date.parse("2026-12-30T12:00:00")), "Latest data Oct 2026 · 60 days ago", "monthly figures end with their month");
	assert.equal(fresh.latestDataNote(undefined, now), "");
	// Counted in calendar days: late in the evening, after a clock change, it
	// is still 59 days, and 60 from local midnight.
	assert.match(fresh.latestDataNote(spans, Date.parse("2026-12-25T23:30:00")), /59 days ago$/);
	assert.match(fresh.latestDataNote(spans, Date.parse("2026-12-26T00:30:00")), /60 days ago$/);
});

// steward (round 30): an answer the server held was said to be read just now.
test("a reused answer says when it was read and that Refresh reads it again", () => {
	const now = Date.parse("2026-12-04T12:00:00Z");
	const shown = (reused) => fresh.freshnessDisplay({ readAt: new Date(now - 4 * 60_000).toISOString(), info: null, nowMs: now, reused });
	assert.match(shown("all").value, /4 min ago/);
	assert.match(shown("all").title, /^Read from Snowflake at .* and reused \(answers are kept for up to 5 minutes\); Refresh reads them again/);
	assert.match(shown("some").title, /^Some of these figures were read from Snowflake at /);
	assert.doesNotMatch(shown("").title, /reused/);
});

// hr (round 32): back on the demo's big table from another sheet, a total asked
// about warehouse credits, as nothing had said yet that the table is a sample.
test("a table described once is known again as soon as its sheet is shown", async (t) => {
	const kept = { sourceInfo: state.sourceInfo, source: state.source, worksheets: state.worksheets, activeWorksheetId: state.activeWorksheetId };
	const { fetch } = globalThis;
	t.after(() => { Object.assign(state, kept); globalThis.fetch = fetch; });
	const asked = [];
	let answers = true;
	globalThis.fetch = async (url) => {
		const source = new URL(url, "http://x").searchParams.get("source");
		asked.push(source);
		return answers ? { ok: true, json: async () => ({ source, sample: true }) } : { ok: false, json: async () => ({ error: "no" }) };
	};
	const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
	const show = (source, connection = "") => {
		Object.assign(state, { source, activeWorksheetId: "w", worksheets: [{ id: "w", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source, connection }] }] });
		fresh.recallSourceInfo();
	};
	show("DEMO.S.ONE");
	await settled();
	show("DEMO.S.TWO");
	await settled();
	assert.equal(state.sourceInfo.source, "DEMO.S.TWO", "a new table is asked about at once");
	show("DEMO.S.ONE");
	assert.deepEqual([state.sourceInfo.source, state.sourceInfo.info.sample], ["DEMO.S.ONE", true], "and one seen before is known without waiting");
	assert.deepEqual(asked, ["DEMO.S.ONE", "DEMO.S.TWO"]);
	// A failed look is not the word of the demo.
	answers = false;
	show("DEMO.S.THREE");
	await settled();
	assert.deepEqual([state.sourceInfo.source, state.sourceInfo.info], ["DEMO.S.THREE", null]);
	// Nor is a table of the same name on another connection, which is asked
	// about once and not over and over.
	show("DEMO.S.ONE");
	asked.length = 0;
	show("DEMO.S.ONE", "finance");
	await settled();
	assert.deepEqual([state.sourceInfo.info, asked], [null, ["DEMO.S.ONE"]]);
});
