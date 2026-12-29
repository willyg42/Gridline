import test, { after } from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules, fakeActions } from "./test-env.js";

const [{ elements }, { state }, rowCount] = await loadBrowserModules(["./elements.js", "./state.js", "./row-count.js"]);

class Tile {
	constructor() { this.hidden = true; this.textContent = ""; this.title = ""; this.disabled = false; this.classList = { toggle() {}, add() {}, remove() {}, contains: () => false }; }
	addEventListener() {}
}

// The elements and the state are shared by every test file that runs in this
// process, so put back what this file replaced.
const tileKeys = ["datasetMetrics", "matchingMetric", "matchingCount", "matchingDetail", "matchingCountButton", "rowCount"];
const originals = Object.fromEntries(tileKeys.map((key) => [key, elements[key]]));
const originalFetch = globalThis.fetch;
const stateKeys = ["source", "search", "filters", "calculatedColumns", "exactCount", "matchingCount", "matchingController", "page"];
const originalState = Object.fromEntries(stateKeys.map((key) => [key, state[key]]));
after(() => {
	Object.assign(elements, originals);
	globalThis.fetch = originalFetch;
	Object.assign(state, originalState);
});

function setUp({ search = "", filters = [] } = {}) {
	rowCount.forgetMatchingCounts();
	const calls = fakeActions();
	for (const key of tileKeys) elements[key] = new Tile();
	Object.assign(state, {
		source: "DB.S.T", search, filters, calculatedColumns: [], exactCount: null,
		matchingCount: null, matchingController: null, page: null,
	});
	return calls;
}

function fakeFetch(handler) {
	const requests = [];
	globalThis.fetch = async (url, init) => {
		requests.push({ url, body: init.body ? JSON.parse(init.body) : null });
		return handler(requests.at(-1), init);
	};
	return requests;
}

const answer = (payload, ok = true) => ({ ok, json: async () => payload });
const filter = { column: "REGION", operator: "equals", value: "West" };

test("counting sends the structured definition and shows the exact answer", async () => {
	setUp({ filters: [filter] });
	const requests = fakeFetch((request) => answer(request.body.cachedOnly ? { rows: 0, found: false } : { rows: 42, exact: true, elapsedMs: 9 }));
	rowCount.renderMatchingCount();
	assert.equal(elements.matchingMetric.hidden, false);
	assert.equal(elements.matchingCountButton.textContent, "Count matches");
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(requests.length, 1, "showing the tile looks in the server's cache once");
	assert.equal(requests[0].body.cachedOnly, true);
	assert.equal(elements.matchingCount.textContent, "—", "nothing found there: still uncounted");
	await rowCount.loadMatchingCount();
	assert.equal(requests.length, 2);
	const count = requests[1];
	assert.equal(count.url, "/api/v1/matching-count");
	assert.equal(count.body.cachedOnly, undefined, "Count matches runs the count");
	assert.deepEqual(count.body.filters, [filter]);
	assert.equal(count.body.source, "DB.S.T");
	assert.ok(!JSON.stringify(count.body).toLowerCase().includes("select "), "the browser never sends SQL");
	assert.equal(elements.matchingCount.textContent, "42");
	assert.equal(rowCount.currentMatching().rows, 42);
});

test("a count the server already holds is shown without counting again", async () => {
	setUp({ filters: [{ ...filter, value: "East" }] });
	const requests = fakeFetch((request) => answer(request.body.cachedOnly ? { rows: 7, exact: true, cached: true, elapsedMs: 0, found: true } : { rows: 99 }));
	rowCount.renderMatchingCount();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(elements.matchingCount.textContent, "7");
	assert.equal(rowCount.currentMatching().cached, true);
	rowCount.renderMatchingCount();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(requests.length, 1, "asked once, and never as a count");
});

// scale (round 23): Recount answered from the cache.
test("Recount asks Snowflake again; Count matches may use a recent count", async () => {
	setUp({ filters: [{ ...filter, value: "North" }] });
	const requests = fakeFetch((request) => answer(request.body.cachedOnly ? { found: false } : { rows: 5, exact: true, elapsedMs: 3 }));
	rowCount.renderMatchingCount();
	await new Promise((resolve) => setTimeout(resolve, 0));
	rowCount.countOrStop();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(requests.at(-1).body.fresh, undefined, "the first count may come from a recent one");
	assert.equal(elements.matchingCountButton.textContent, "Recount");
	rowCount.countOrStop();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(requests.at(-1).body.fresh, true, "Recount runs it again");
});

test("a count below the rows already loaded is never shown as fact, and can be asked again", async (t) => {
	setUp({ search: "ORD-00004" });
	const kept = { pageSegments: state.pageSegments, pageRowNumbers: state.pageRowNumbers };
	t.after(() => Object.assign(state, kept));
	state.pageSegments = [{ pageIndex: 7, page: { rows: [{}], nextCursor: "more" } }];
	state.pageRowNumbers = [1500, 1750];
	rowCount.noteLoadedEnd();
	let answered = 0;
	const requests = fakeFetch((request) => answer(request.body.cachedOnly ? { found: false } : { rows: answered, exact: true, elapsedMs: 3 }));
	await rowCount.loadMatchingCount();
	assert.equal(elements.matchingCount.textContent, "At least 1,750");
	assert.equal(elements.matchingDetail.textContent, "Not counted");
	assert.equal(elements.matchingCountButton.textContent, "Count again");
	assert.equal(rowCount.matchingText(), "", "nor is it spoken");
	assert.equal(rowCount.currentMatching().rows, null, "nor used by exports and printing");
	answered = 1750;
	rowCount.countOrStop();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(requests.at(-1).body.fresh, true, "Count again does not answer from the cache");
	assert.equal(elements.matchingCount.textContent, "At least 1,750", "more rows follow row 1,750");
	answered = 100000;
	rowCount.countOrStop();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(elements.matchingCount.textContent, "100,000");
});

test("nothing is counted while no search or filter applies, and the tile is hidden", async () => {
	setUp();
	const requests = fakeFetch(() => answer({ rows: 1 }));
	await rowCount.loadMatchingCount();
	rowCount.renderMatchingCount();
	assert.equal(requests.length, 0);
	assert.equal(elements.matchingMetric.hidden, true);
});

test("changing a filter discards the number it counted", async () => {
	setUp({ filters: [filter] });
	fakeFetch(() => answer({ rows: 42, exact: true, elapsedMs: 1 }));
	await rowCount.loadMatchingCount();
	state.filters = [{ ...filter, value: "East" }];
	rowCount.renderMatchingCount();
	assert.equal(rowCount.currentMatching().status, "idle");
	assert.equal(elements.matchingCount.textContent, "—");
	assert.equal(elements.matchingCountButton.textContent, "Count matches");
});

test("an answer that arrives after the definition changed is dropped", async () => {
	setUp({ filters: [filter] });
	let release;
	fakeFetch(() => new Promise((resolve) => { release = () => resolve(answer({ rows: 999, exact: true, elapsedMs: 1 })); }));
	const pending = rowCount.loadMatchingCount();
	assert.equal(elements.matchingCountButton.textContent, "Stop", "a running count offers Stop");
	state.filters = [{ ...filter, value: "East" }];
	release();
	await pending;
	rowCount.renderMatchingCount();
	assert.equal(rowCount.currentMatching().status, "idle", "the old count must not describe the new filter");
	assert.notEqual(elements.matchingCount.textContent, "999");
});

test("a failure shows Unavailable, offers a retry, and tells the person", async () => {
	const calls = setUp({ filters: [filter] });
	fakeFetch(() => answer({ error: "Snowflake request failed" }, false));
	await rowCount.loadMatchingCount();
	assert.equal(elements.matchingCount.textContent, "Unavailable");
	assert.equal(elements.matchingCountButton.textContent, "Retry");
	assert.ok(calls.some(([name]) => name === "showToast"));
});

test("the table count is a separate figure and is not touched", async () => {
	setUp({ filters: [filter] });
	state.exactCount = 1000;
	fakeFetch(() => answer({ rows: 250, exact: true, elapsedMs: 1 }));
	await rowCount.loadMatchingCount();
	assert.equal(state.exactCount, 1000);
	assert.equal(elements.matchingDetail.textContent, "25% of table");
});

test("the matching count depends on calculated columns only when the filters, search or unique rows read one", () => {
	const calculatedKeys = ["__calculated__ticket"];
	const { countReadsCalculated } = rowCount;
	assert.equal(countReadsCalculated({ filters: [{ column: "region" }], calculatedKeys }), false, "a filter on Region counts the same rows whatever the calculated columns");
	assert.equal(countReadsCalculated({ filters: [{ column: "__calculated__ticket" }], calculatedKeys }), true);
	assert.equal(countReadsCalculated({ search: "west", searchColumns: [], calculatedKeys }), true, "a search of every column covers the calculated ones");
	assert.equal(countReadsCalculated({ search: "west", searchColumns: ["region"], calculatedKeys }), false);
	assert.equal(countReadsCalculated({ search: "west", searchColumns: ["__calculated__ticket"], calculatedKeys }), true);
	assert.equal(countReadsCalculated({ unique: true, calculatedKeys }), true);
	assert.equal(countReadsCalculated({ filters: [{ column: "__calculated__ticket" }], calculatedKeys: [] }), false);
});

test("coming back to a counted definition shows its count without asking again", async () => {
	setUp({ filters: [filter] });
	const requests = fakeFetch((request) => answer(request.body.cachedOnly ? { found: false } : { rows: 42, exact: true, elapsedMs: 1 }));
	await rowCount.loadMatchingCount();
	state.filters = [{ ...filter, value: "East" }];
	rowCount.renderMatchingCount();
	assert.equal(rowCount.currentMatching().status, "idle", "another sheet's definition is not counted");
	const asked = requests.length;
	state.filters = [filter];
	rowCount.renderMatchingCount();
	assert.equal(rowCount.currentMatching().rows, 42);
	assert.equal(elements.matchingCount.textContent, "42");
	assert.equal(requests.filter((request) => !request.body.cachedOnly).length, 1, "counted once");
	assert.equal(requests.length, asked, "no new request on coming back");
	rowCount.forgetMatchingCounts();
	state.matchingCount = null;
	assert.equal(rowCount.currentMatching().status, "idle", "a refresh forgets it");
});

test("Stop cancels a running count and the tile goes back to Not counted", async () => {
	const calls = setUp({ filters: [filter] });
	let signal = null;
	fakeFetch((request, init) => {
		if (request.body.cachedOnly) return answer({ found: false });
		signal = init.signal;
		return new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
	});
	const running = rowCount.loadMatchingCount();
	assert.equal(elements.matchingCountButton.textContent, "Stop");
	assert.equal(elements.matchingCountButton.ariaDisabled ?? null, null, "Stop can be pressed");
	rowCount.countOrStop();
	await running;
	assert.equal(signal.aborted, true, "the request is dropped, so the server cancels its query");
	assert.equal(rowCount.currentMatching().status, "idle");
	assert.equal(elements.matchingCountButton.textContent, "Count matches");
	assert.ok(calls.some(([name, message]) => name === "showToast" && message === "Count stopped"));
});

test("counting on a very large table asks first, and Cancel counts nothing", async (t) => {
	setUp({ filters: [filter] });
	const dialog = elements.scanDialog;
	const kept = { scanApproved: state.scanApproved, exactCount: state.exactCount };
	t.after(() => { elements.scanDialog = dialog; Object.assign(state, kept); });
	Object.assign(state, { scanApproved: new Set(), exactCount: 2_000_000_000 });
	let answer = "cancel";
	const questions = [];
	const listeners = new Set();
	elements.scanDialog = {
		open: false, returnValue: "", querySelector: () => ({ focus() {} }),
		addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener),
		showModal() { questions.push(elements.scanDialogText.textContent); queueMicrotask(() => { this.returnValue = answer; for (const listener of [...listeners]) listener({}); }); },
	};
	const requests = fakeFetch(() => ({ ok: true, json: async () => ({ rows: 7, elapsedMs: 1 }) }));
	const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
	const counts = () => requests.filter((request) => !request.body.cachedOnly).length;
	rowCount.countOrStop();
	await settled();
	assert.equal(questions.length, 1);
	assert.equal(counts(), 0);
	answer = "confirm";
	rowCount.countOrStop();
	await settled();
	assert.deepEqual([questions.length, counts()], [2, 1]);
	rowCount.countOrStop();
	await settled();
	assert.deepEqual([questions.length, counts()], [2, 2], "agreed once for this tab");
});

// scale (round 28): after agreeing to counts for the tab, each new filter still said Not counted.
test("once counts of a very large table are agreed to, the next filter is counted by itself", async (t) => {
	const { scanApprovalKey, countingRead } = await import("./scan-rules.js");
	const kept = { scanApproved: state.scanApproved, exactCount: state.exactCount };
	const showModal = elements.scanDialog?.showModal;
	t.after(() => {
		Object.assign(state, kept);
		if (elements.scanDialog) elements.scanDialog.showModal = showModal;
	});
	elements.scanDialog.showModal ||= () => {};
	setUp({ filters: [{ ...filter, value: "Auto" }] });
	state.exactCount = 1_248_395_172;
	state.scanApproved = new Set([scanApprovalKey(state.source, countingRead)]);
	const requests = fakeFetch((request) => answer(request.body.cachedOnly ? { found: false } : { rows: 17, exact: true, elapsedMs: 9 }));
	const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
	rowCount.renderMatchingCount();
	await settle();
	assert.equal(elements.matchingCount.textContent, "17");
	rowCount.renderMatchingCount();
	await settle();
	assert.equal(requests.filter((request) => !request.body.cachedOnly).length, 1, "counted once");
	// Not agreed to: the tile waits to be asked.
	state.scanApproved = new Set();
	setUp({ filters: [{ ...filter, value: "Asked" }] });
	state.exactCount = 1_248_395_172;
	const waiting = fakeFetch(() => answer({ found: false }));
	rowCount.renderMatchingCount();
	await settle();
	assert.equal(waiting.length, 1);
	assert.equal(elements.matchingCount.textContent, "—");
});
