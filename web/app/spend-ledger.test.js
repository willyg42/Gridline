import test from "node:test";
import assert from "node:assert/strict";
import { addSpend, dayKey, freshLedger, parseLimit, readLedger, readLimit, shouldAlert, writeLedger, writeLimit } from "./spend-ledger.js";

const memory = () => {
	const data = new Map();
	return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
};

test("a query adds to today's tally and a new day starts over", () => {
	let ledger = addSpend(freshLedger("2026-12-17"), "2026-12-17", 0.25);
	ledger = addSpend(ledger, "2026-12-17", 0.5);
	assert.deepEqual([ledger.credits, ledger.queries], [0.75, 2]);
	const next = addSpend(ledger, "2026-12-18", 0.1);
	assert.deepEqual([next.day, next.credits, next.queries, next.warned], ["2026-12-18", 0.1, 1, false]);
});

test("a query with no known rate is counted but adds no estimate", () => {
	const ledger = addSpend(freshLedger("d"), "d", null);
	assert.deepEqual([ledger.credits, ledger.queries], [0, 1]);
});

test("the tally survives in storage for the same day only", () => {
	const storage = memory();
	writeLedger(storage, { day: "2026-12-17", credits: 1.5, queries: 4, warned: true });
	assert.deepEqual(readLedger(storage, "2026-12-17"), { day: "2026-12-17", credits: 1.5, queries: 4, warned: true });
	assert.deepEqual(readLedger(storage, "2026-12-18"), freshLedger("2026-12-18"));
	storage.setItem("gridline:spend:today", "not json");
	assert.deepEqual(readLedger(storage, "2026-12-17"), freshLedger("2026-12-17"));
});

test("the alert fires once, when the tally reaches the limit", () => {
	const ledger = { day: "d", credits: 2, queries: 3, warned: false };
	assert.equal(shouldAlert(ledger, 2), true);
	assert.equal(shouldAlert(ledger, 5), false);
	assert.equal(shouldAlert(ledger, null), false);
	assert.equal(shouldAlert({ ...ledger, warned: true }, 2), false);
});

test("the limit is read back, cleared and validated", () => {
	const storage = memory();
	assert.equal(readLimit(storage), null);
	writeLimit(storage, 3.5);
	assert.equal(readLimit(storage), 3.5);
	writeLimit(storage, null);
	assert.equal(readLimit(storage), null);
	assert.deepEqual(parseLimit(" 4 "), { limit: 4 });
	assert.deepEqual(parseLimit(""), { limit: null });
	assert.match(parseLimit("0").error, /above 0/);
	assert.match(parseLimit("abc").error, /above 0/);
	assert.match(dayKey(new Date(2026, 11, 7)), /^2026-12-07$/);
});
