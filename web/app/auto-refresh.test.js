import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ refreshDue, refreshCostNote }] = await loadBrowserModules(["./auto-refresh.js"]);

test("choosing an interval says how many queries an hour it runs, and about what they cost", () => {
	assert.equal(refreshCostNote(0, 1000, 1), "", "manual refresh costs nothing");
	const priced = refreshCostNote(5, 3_600, 1);
	assert.match(priced, /every 5 min runs 12 queries an hour/);
	// A short query is still billed a minute each time the warehouse wakes.
	assert.match(priced, /up to about 0\.200 credits an hour, as each run that wakes the warehouse is billed for at least a minute/);
	assert.doesNotMatch(refreshCostNote(15, 3_600, 0), /credits/, "a rate the role cannot see: no price");
	// An interval no longer than the auto-suspend keeps the warehouse up all hour.
	assert.match(refreshCostNote(5, 3_600, 1, 600), /keeps the warehouse from suspending \(it waits 10 min idle first\), so it runs the whole hour: about 1\.00 credits an hour/);
	// A longer interval wakes it each time, for the query and the idle time after.
	assert.match(refreshCostNote(15, 3_600, 1, 60), /up to about 0\.071 credits an hour, as each run wakes the warehouse, which then stays up 1 min before it suspends/);
});

const minute = 60_000;
const read = Date.parse("2026-12-19T09:00:00Z");
const table = { source: "S", autoRefreshMinutes: 5, lastRefreshedAt: "2026-12-19T09:00:00Z" };
const idle = { hidden: false, editing: false, busy: false };

test("a table refreshes once its interval has passed", () => {
	assert.equal(refreshDue({ table, nowMs: read + 4 * minute, ...idle }), false);
	assert.equal(refreshDue({ table, nowMs: read + 5 * minute, ...idle }), true);
	assert.equal(refreshDue({ table: { ...table, lastRefreshedAt: "" }, nowMs: read, ...idle }), true);
});

test("it waits while the window is hidden, a cell is being edited, or a read is running", () => {
	const later = read + 10 * minute;
	assert.equal(refreshDue({ table, nowMs: later, ...idle, hidden: true }), false);
	assert.equal(refreshDue({ table, nowMs: later, ...idle, editing: true }), false);
	assert.equal(refreshDue({ table, nowMs: later, ...idle, busy: true }), false);
});

test("it never runs when off, without a table, or for a table pinned to a time", () => {
	const later = read + 90 * minute;
	assert.equal(refreshDue({ table: { ...table, autoRefreshMinutes: 0 }, nowMs: later, ...idle }), false);
	assert.equal(refreshDue({ table: { ...table, source: "" }, nowMs: later, ...idle }), false);
	assert.equal(refreshDue({ table: { ...table, asOf: "2026-12-19T08:00:00Z" }, nowMs: later, ...idle }), false);
	assert.equal(refreshDue({ table: null, nowMs: later, ...idle }), false);
});

test("the refresh time says how many queries an hour a table refreshing by itself runs", async () => {
	const { autoRefreshText } = await import("./connected-table-header.js");
	assert.equal(autoRefreshText(5), " · 12 queries an hour");
	assert.equal(autoRefreshText(60), " · 1 query an hour");
	assert.equal(autoRefreshText(0), "");
});
