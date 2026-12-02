import test from "node:test";
import assert from "node:assert/strict";
import { interpretAsyncCount, pageStatus, rowRangeText } from "./count.js";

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
