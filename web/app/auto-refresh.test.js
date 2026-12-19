import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ refreshDue }] = await loadBrowserModules(["./auto-refresh.js"]);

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
