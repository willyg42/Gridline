import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ refreshDue, refreshCostNote }] = await loadBrowserModules(["./auto-refresh.js"]);

test("choosing an interval says how many queries an hour it runs, and about what they cost", () => {
	assert.equal(refreshCostNote(0, 1000, 1), "", "manual refresh costs nothing");
	const priced = refreshCostNote(5, 3_600, 1);
	assert.match(priced, /every 5 min runs 12 queries an hour/);
	assert.match(priced, /about 0\.012 credits an hour at the last run's 0\.0010 credits/);
	assert.match(priced, /billed for at least a minute/);
	assert.match(refreshCostNote(60, 0, 1), /runs 1 query an hour on your warehouse while this page is open and showing\. /, "no run yet: no price");
	assert.doesNotMatch(refreshCostNote(15, 3_600, 0), /credits/, "a rate the role cannot see: no price");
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
