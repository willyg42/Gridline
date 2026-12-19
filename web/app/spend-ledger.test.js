import test from "node:test";
import assert from "node:assert/strict";
import { addSpend, addWorkbookSpend, dayKey, freshLedger, maxTrackedWorkbooks, parseLimit, readLedger, readLimit, readWorkbookTallies, shouldAlert, writeLedger, writeLimit, writeWorkbookTallies } from "./spend-ledger.js";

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

test("a workbook keeps a running tally across days", () => {
	let tallies = addWorkbookSpend({}, "wb1", 0.5, "2026-12-17T10:00:00Z");
	tallies = addWorkbookSpend(tallies, "wb1", 0.25, "2026-12-19T09:00:00Z");
	tallies = addWorkbookSpend(tallies, "wb2", null, "2026-12-19T09:30:00Z");
	assert.deepEqual(tallies.wb1, { credits: 0.75, queries: 2, since: "2026-12-17T10:00:00Z", last: "2026-12-19T09:00:00Z" });
	assert.equal(tallies.wb2.queries, 1, "an unknown rate still counts the query");
	assert.equal(tallies.wb2.credits, 0);
	assert.equal(addWorkbookSpend(tallies, "", 1, "x"), tallies, "no workbook, no tally");
});

test("only the most recently used workbooks are kept", () => {
	let tallies = {};
	for (let index = 0; index < maxTrackedWorkbooks + 3; index += 1) tallies = addWorkbookSpend(tallies, `wb${index}`, 1, `2026-12-19T09:${String(index).padStart(2, "0")}:00Z`);
	assert.equal(Object.keys(tallies).length, maxTrackedWorkbooks);
	assert.equal(tallies.wb0, undefined);
	assert.ok(tallies[`wb${maxTrackedWorkbooks + 2}`]);
});

test("workbook tallies are saved and read back, and junk is ignored", () => {
	const storage = memory();
	writeWorkbookTallies(storage, { wb1: { credits: 1.5, queries: 4, since: "a", last: "b" } });
	assert.deepEqual(readWorkbookTallies(storage), { wb1: { credits: 1.5, queries: 4, since: "a", last: "b" } });
	storage.setItem("gridline:spend:workbooks", JSON.stringify({ bad: { credits: "x" }, wb2: null }));
	assert.deepEqual(readWorkbookTallies(storage), {});
	storage.setItem("gridline:spend:workbooks", "not json");
	assert.deepEqual(readWorkbookTallies(storage), {});
});

test("the cap's figure is checked with its own wording", () => {
	assert.deepEqual(parseLimit("", "the cap"), { limit: null });
	assert.match(parseLimit("-1", "the cap").error, /turn the cap off\./);
	assert.match(parseLimit("x").error, /turn the alert off\./);
});
