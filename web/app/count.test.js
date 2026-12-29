import test from "node:test";
import assert from "node:assert/strict";
import { interpretAsyncCount, pageStatus, rowRangeText, tableShare } from "./count.js";

const base = { pageIndex: 1, pageSize: 250, exactCount: null, approximateRows: 0, unfiltered: true };

test("with no total known the status is just the page", () => {
	assert.equal(pageStatus(base), "Page 1");
	assert.equal(pageStatus({ ...base, pageIndex: 1234 }), "Page 1,234");
});

test("an exact count adds the total number of pages, rounded up", () => {
	assert.equal(pageStatus({ ...base, exactCount: 1248395172 }), "Page 1 of 4,993,581");
	assert.equal(pageStatus({ ...base, exactCount: 250 }), "Page 1 of 1");
	assert.equal(pageStatus({ ...base, exactCount: 251 }), "Page 1 of 2");
	assert.equal(pageStatus({ ...base, exactCount: 0 }), "Page 1 of 1", "an empty table still has one page");
});

test("an approximate count is marked with a tilde, and the exact one wins", () => {
	assert.equal(pageStatus({ ...base, approximateRows: 10000 }), "Page 1 of ~40");
	assert.equal(pageStatus({ ...base, approximateRows: 10000, exactCount: 500 }), "Page 1 of 2");
});

test("no total is shown once a search or filter applies", () => {
	assert.equal(pageStatus({ ...base, exactCount: 1000, unfiltered: false }), "Page 1");
	assert.equal(pageStatus({ ...base, unfiltered: false, matchingRows: 0, lastRow: 30 }), "Page 1", "a count the rows on screen have passed is no total");
	assert.equal(pageStatus({ ...base, pageIndex: 2, unfiltered: false, matchingRows: 200 }), "Page 2");
	assert.equal(pageStatus({ ...base, pageIndex: 2, exactCount: 100, lastRow: 300 }), "Page 2");
	assert.equal(pageStatus({ ...base, approximateRows: 1000, unfiltered: false }), "Page 1");
});

test("the row range names the rows or says there are none", () => {
	assert.equal(rowRangeText(1, 14, "Page 1 of 3"), "Rows 1–14 · Page 1 of 3");
	assert.equal(rowRangeText(1000, 1013, "Page 5"), "Rows 1,000–1,013 · Page 5");
	assert.equal(rowRangeText(0, 0, "Page 1"), "No rows · Page 1");
});

test("a finished count shows the number and when it was updated", () => {
	const result = interpretAsyncCount({ state: "ready", rows: "4242", completedAt: "2026-12-02T10:00:00Z" }, (value) => `at ${value}`);
	assert.equal(result.countState, "ready");
	assert.equal(result.exactCount, 4242);
	assert.deepEqual(result.display, { text: "4,242", title: "4,242 exact rows · updated at 2026-12-02T10:00:00Z" });
	assert.equal(result.poll, null, "a finished count stops polling");
});

test("a finished count without a timestamp omits the update time", () => {
	const result = interpretAsyncCount({ state: "ready", rows: 7 });
	assert.equal(result.display.title, "7 exact rows");
});

test("a ready status with an unusable row count keeps waiting rather than showing nonsense", () => {
	const result = interpretAsyncCount({ state: "ready", rows: "n/a" });
	assert.equal(result.exactCount, null);
	assert.equal(result.display.text, "Counting…");
	assert.deepEqual(result.poll, { request: false, delayMs: 2000 });
});

test("a failed count says so, with the server's reason, and stops polling", () => {
	assert.deepEqual(interpretAsyncCount({ state: "failed", message: "warehouse suspended" }), {
		countState: "failed", exactCount: null,
		display: { text: "Count unavailable", title: "warehouse suspended" }, poll: null,
	});
	assert.equal(interpretAsyncCount({ state: "failed" }).display.title, "The background exact count failed");
});

test("an idle count has not been requested yet, so ask for it after a second", () => {
	assert.deepEqual(interpretAsyncCount({ state: "idle" }), { countState: "idle", exactCount: null, display: null, poll: { request: true, delayMs: 1000 } });
});

test("a response with no state is remembered as idle but shown as counting (long-standing behavior, kept as is)", () => {
	const result = interpretAsyncCount({});
	assert.equal(result.countState, "idle");
	assert.equal(result.display.text, "Counting…");
	assert.deepEqual(result.poll, { request: false, delayMs: 2000 });
});

test("queued and running counts show progress and poll without re-requesting", () => {
	const queued = interpretAsyncCount({ state: "queued" });
	assert.equal(queued.display.text, "Queued…");
	assert.deepEqual(queued.poll, { request: false, delayMs: 2000 });
	const running = interpretAsyncCount({ state: "running", retryAfterMs: 4000 });
	assert.equal(running.display.text, "Counting…");
	assert.equal(running.display.title, "The full source table is being counted in the background");
	assert.equal(running.poll.delayMs, 4000);
});

test("the server's retry hint is kept between one and ten seconds", () => {
	assert.equal(interpretAsyncCount({ state: "running", retryAfterMs: 10 }).poll.delayMs, 1000);
	assert.equal(interpretAsyncCount({ state: "running", retryAfterMs: 60000 }).poll.delayMs, 10000);
	assert.equal(interpretAsyncCount({ state: "running", retryAfterMs: "soon" }).poll.delayMs, 2000);
});

import { matchingDisplay } from "./count.js";

test("the matching tile is hidden unless a search or filter applies", () => {
	assert.equal(matchingDisplay({ filtered: false, status: "ready", rows: 5 }).visible, false);
	assert.equal(matchingDisplay({ filtered: true, status: "idle" }).visible, true);
});

test("the matching tile offers a count, shows progress, the answer, or a retry", () => {
	assert.deepEqual(
		(({ text, button, buttonDisabled }) => ({ text, button, buttonDisabled }))(matchingDisplay({ filtered: true, status: "idle" })),
		{ text: "—", button: "Count matches", buttonDisabled: false },
	);
	const counting = matchingDisplay({ filtered: true, status: "counting" });
	assert.equal(counting.buttonDisabled, false, "a running count can be stopped");
	assert.equal(counting.button, "Stop");
	assert.equal(counting.text, "Counting…");
	const ready = matchingDisplay({ filtered: true, status: "ready", rows: 1234567, tableRows: 12345670, elapsedMs: 820 });
	assert.equal(ready.text, "1,234,567");
	assert.equal(ready.detail, "10% of table");
	assert.match(ready.title, /exact matching rows/);
	assert.equal(ready.button, "Recount");
	assert.equal(matchingDisplay({ filtered: true, status: "failed", error: "boom" }).button, "Retry");
});

test("a matching count of zero is shown as zero, not as missing", () => {
	assert.equal(matchingDisplay({ filtered: true, status: "ready", rows: 0 }).text, "0");
});

test("no share of the table is claimed when the table count is unknown or smaller", () => {
	assert.equal(matchingDisplay({ filtered: true, status: "ready", rows: 50, tableRows: null }).detail, "Exact");
	assert.equal(matchingDisplay({ filtered: true, status: "ready", rows: 50, tableRows: 10 }).detail, "Exact");
});

test("a known matching count gives a filtered result its page total", () => {
	assert.equal(pageStatus({ ...base, unfiltered: false, matchingRows: 1000 }), "Page 1 of 4");
	assert.equal(pageStatus({ ...base, unfiltered: false, matchingRows: 0 }), "Page 1 of 1");
	assert.equal(pageStatus({ ...base, unfiltered: false, exactCount: 99999 }), "Page 1", "the table count never describes a filtered result");
	assert.equal(pageStatus({ ...base, unfiltered: true, matchingRows: 1000, exactCount: 500 }), "Page 1 of 2");
});

test("the matching rows' share of the table never reads 0% or 100% when it is not", () => {
	assert.equal(tableShare(15, 1248395172), "<0.1%", "15 rows of 1.2 billion");
	assert.equal(tableShare(0, 1248395172), "0%");
	assert.equal(tableShare(1248395171, 1248395172), ">99.9%");
	assert.equal(tableShare(1248395172, 1248395172), "100%");
	assert.equal(tableShare(1234567, 12345670), "10%");
});

test("a matching count read from another answer says where it came from", () => {
	const display = matchingDisplay({ filtered: true, status: "ready", rows: 1, tableRows: 1000, basis: "every matching row is loaded" });
	assert.equal(display.text, "1");
	assert.equal(display.title, "1 exact matching row · every matching row is loaded");
	assert.match(matchingDisplay({ filtered: true, status: "ready", rows: 5, elapsedMs: 9 }).title, /counted in 9 ms/);
});
