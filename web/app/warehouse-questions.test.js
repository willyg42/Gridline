import test from "node:test";
import assert from "node:assert/strict";
import { observedFetch, questionHooks } from "./warehouse-questions.js";

const response = (payload, ok = true) => ({ ok, clone: () => ({ json: async () => payload }) });

test("a warehouse question is timed and reported, and its response passed on untouched", async () => {
	const seen = [];
	questionHooks.onQuestion = (entry) => seen.push(entry);
	const answer = response({ queryId: "01b2", elapsedMs: 840 });
	assert.equal(await observedFetch(async () => answer, "/api/v1/column-statistics", {}), answer);
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual(seen, [{ question: "Column statistics", elapsedMs: 840, queryId: "01b2", cached: false }]);
	seen.length = 0;
	await observedFetch(async () => response({ sum: 3 }), "/api/v1/query-sessions/s1/totals", {});
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(seen[0].question, "Whole-column total");
	assert.ok(Number.isFinite(seen[0].elapsedMs), "without the warehouse's own time, the wait is used");
	seen.length = 0;
	await observedFetch(async () => response({ rows: [] }), "/api/v1/query-sessions/s1/pages", {});
	await observedFetch(async () => response({ rows: 0, found: false }), "/api/v1/matching-count", {});
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual(seen, [], "row reads and cache looks that found nothing are not listed");
	await observedFetch(async () => ({ ...response({ error: "Warehouse DEMO_WH is suspended" }, false), status: 503 }), "/api/v1/matching-count", {});
	await observedFetch(async () => ({ ok: false, status: 502, clone: () => ({ json: async () => { throw new Error("not JSON"); } }) }), "/api/v1/column-statistics", {});
	await new Promise((resolve) => setTimeout(resolve, 0));
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual(seen, [
		{ question: "Count of matching rows", failed: "Warehouse DEMO_WH is suspended" },
		{ question: "Column statistics", failed: "Snowflake answered 502" },
	], "a failed question is listed with the server's message");
	questionHooks.onQuestion = null;
});

test("a count's basis comes through, and an unfinished background count is no answer", async () => {
	const { basisOf } = await import("./warehouse-questions.js");
	assert.deepEqual(basisOf({ rows: 5, basis: "metadata" }), { basis: "metadata" });
	assert.deepEqual(basisOf({ rows: 5, basis: "query", queryId: "q" }), { basis: "query" });
	assert.deepEqual(basisOf({ state: "ready", rows: 5, completedAt: "2026-12-22T10:02:00Z" }), { basis: "background", countedAt: "2026-12-22T10:02:00Z" });
	assert.deepEqual(basisOf({ basis: "made up" }), {});
	assert.deepEqual(basisOf(null), {});
});

test("a total's columns are read from its request", async () => {
	const { askedColumns } = await import("./warehouse-questions.js");
	assert.deepEqual(askedColumns({ body: JSON.stringify({ columns: ["net_sales", { key: "transactions" }] }) }), ["net_sales", "transactions"]);
	assert.deepEqual(askedColumns({ body: "not json" }), []);
	assert.deepEqual(askedColumns(undefined), []);
});

test("a column profile is reported with the column, search and filters its request named", async () => {
	const seen = [];
	questionHooks.onQuestion = (entry) => seen.push(entry);
	await observedFetch(async () => response({ elapsedMs: 5 }), "/api/v1/column-statistics", { body: JSON.stringify({ column: "net_sales", search: "", filters: [] }) });
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual([seen[0].columns, seen[0].asked], [["net_sales"], { search: "", searchColumns: [], filters: [] }]);
	questionHooks.onQuestion = null;
});

test("a total of a stretch of rows is reported with its rows, and one not given is not reported", async () => {
	const seen = [];
	questionHooks.onQuestion = (entry) => seen.push(entry);
	const body = JSON.stringify({ columns: ["net_sales"], rows: { from: 5000, to: 6987 } });
	await observedFetch(async () => response({ sum: 3 }), "/api/v1/query-sessions/s1/totals", { body });
	await observedFetch(async () => response({ unavailable: true }), "/api/v1/query-sessions/s1/totals", { body });
	await new Promise((resolve) => setTimeout(resolve, 0));
	questionHooks.onQuestion = null;
	assert.deepEqual(seen.map((entry) => entry.range), [{ from: 5000, to: 6987 }]);
});

test("a total is reported with its conditions, and with the table another sheet's formula read", async () => {
	const seen = [];
	questionHooks.onQuestion = (entry) => seen.push(entry);
	const ask = (body, readFrom) => observedFetch(async () => response({ sum: 3 }), "/api/v1/query-sessions/s1/totals", { body: JSON.stringify(body) }, readFrom);
	await ask({ columns: ["net_sales"], when: [{ column: "region", criterion: "West" }] }, () => ({ sheet: "Orders", source: "T" }));
	await ask({ columns: ["net_sales"], percentiles: [0.5] });
	await new Promise((resolve) => setTimeout(resolve, 0));
	questionHooks.onQuestion = null;
	assert.deepEqual([seen[0].when, seen[0].of.sheet, seen[1].share, seen[1].when, seen[1].of], [[{ column: "region", criterion: "West" }], "Orders", 0.5, undefined, undefined]);
});
