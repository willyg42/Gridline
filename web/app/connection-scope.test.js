import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import {
	asOfHeader, configureScope, connectionHeader, connectionLabel, notOpenMessage, readsAsOf, resolveConnection, scopedFetch, scopedFetchFor, scopesRequest, withConnectionHeader,
} from "./connection-scope.js";
import * as scope from "./connection-scope.js";

// The scope is shared by every test that runs in this process; leave it as found.
afterEach(() => configureScope({ label: () => "", asOf: () => "", extras: () => scope.openConnections() }));

const east = { id: "c1", connection: { state: "connected", account: "org-east", user: "ANA", role: "READER" } };
const west = { id: "c2", connection: { state: "connected", account: "org-west", user: "ANA" } };

test("a connection label says who, where and in which role, and never a secret", () => {
	assert.equal(connectionLabel(east.connection), "ANA @ org-east · READER");
	assert.equal(connectionLabel(west.connection), "ANA @ org-west");
	assert.equal(connectionLabel({ state: "demo" }), "");
	assert.equal(connectionLabel(null), "");
	assert.equal(connectionLabel({ state: "connected", account: "a", user: "u", password: "hunter2", token: "t" }).includes("hunter2"), false);
});

test("an empty label is the main connection and a known label finds its id", () => {
	assert.deepEqual(resolveConnection("", [east]), { id: "", open: true });
	assert.deepEqual(resolveConnection("ANA @ org-east · READER", [east, west]), { id: "c1", open: true });
	assert.deepEqual(resolveConnection("ANA @ org-west", [east, west]), { id: "c2", open: true });
});

test("a label that is not open is reported, never resolved to the main connection", () => {
	assert.deepEqual(resolveConnection("ANA @ org-gone", [east]), { id: "", open: false });
});

test("only the endpoints that reach Snowflake are scoped", () => {
	for (const url of ["/api/v1/query-sessions", "/api/v1/query-sessions/abc/pages", "/api/v1/count?source=X", "/api/v1/counts?source=X", "/api/v1/matching-count", "/api/v1/sources?database=D", "/api/v1/databases", "/api/v1/source-search?q=ab", "/api/v1/source-columns?source=X", "/api/v1/source-sample?source=X", "/api/v1/source-info?source=X", "/api/v1/query-stats?source=X", "/api/v1/distinct-values", "/api/v1/column-statistics", "/api/v1/pivot", "/api/v1/exports"]) {
		assert.equal(scopesRequest(url), true, url);
	}
	for (const url of ["/api/v1/connection", "/api/v1/connections", "/api/v1/connections/c1", "/api/v1/workbooks", "/api/v1/export-jobs", "/api/v1/support-bundle", "/api/v1/connection-choices", "/api/v1/countsX"]) {
		assert.equal(scopesRequest(url), false, url);
	}
});

test("the header is added only when there is an id", () => {
	assert.equal(withConnectionHeader({ method: "GET" }, "").headers, undefined);
	const options = withConnectionHeader({ method: "POST", headers: { "Content-Type": "application/json" } }, "c1");
	assert.equal(options.headers.get(connectionHeader), "c1");
	assert.equal(options.headers.get("Content-Type"), "application/json");
	assert.equal(options.method, "POST");
});

test("a request for a table on an added connection carries that connection's id", async () => {
	configureScope({ label: () => "ANA @ org-west", extras: () => [east, west] });
	const seen = [];
	await scopedFetch("/api/v1/count?source=X", {}, async (url, init) => { seen.push([url, init.headers.get(connectionHeader)]); return {}; });
	assert.deepEqual(seen, [["/api/v1/count?source=X", "c2"]]);
});

test("a request for a table on the main connection carries no header", async () => {
	configureScope({ label: () => "", extras: () => [east] });
	let init;
	await scopedFetch("/api/v1/count?source=X", { method: "GET" }, async (_url, options) => { init = options; return {}; });
	assert.equal(init.headers, undefined);
});

test("a request for a table whose connection is not open fails and sends nothing", async () => {
	configureScope({ label: () => "ANA @ org-gone", extras: () => [east] });
	let sent = false;
	await assert.rejects(scopedFetch("/api/v1/count?source=X", {}, async () => { sent = true; return {}; }), { message: notOpenMessage("ANA @ org-gone") });
	assert.equal(sent, false);
});

test("requests that do not reach Snowflake are never held back or tagged", async () => {
	configureScope({ label: () => "ANA @ org-gone", extras: () => [] });
	let init;
	await scopedFetch("/api/v1/workbooks", { method: "GET" }, async (_url, options) => { init = options; return {}; });
	assert.deepEqual(init, { method: "GET" });
});

test("the picker offers the main connection, each added one, and a missing one marked as not signed in", async () => {
	const scope = await import("./connection-scope.js");
	scope.setConnections({ primary: "ANA @ org-main", extras: [east, west] });
	scope.configureScope({ extras: () => scope.openConnections() });
	assert.deepEqual(scope.connectionChoices(""), [
		{ value: "", label: "ANA @ org-main (main)" },
		{ value: "ANA @ org-east · READER", label: "ANA @ org-east · READER" },
		{ value: "ANA @ org-west", label: "ANA @ org-west" },
	]);
	assert.equal(scope.connectionChoices("ANA @ org-west").length, 3);
	const missing = scope.connectionChoices("BOB @ org-gone");
	assert.equal(missing.at(-1).label, "BOB @ org-gone (not signed in)");
	assert.equal(missing.at(-1).missing, true);
	assert.equal(scope.isOpen("ANA @ org-west"), true);
	assert.equal(scope.isOpen("BOB @ org-gone"), false);
	assert.equal(scope.isOpen(""), true);
	scope.setConnections();
});

test("a pinned time goes only with requests that read the table's rows", async () => {
	configureScope({ label: () => "", asOf: () => "2026-12-18T09:14:00.000Z" });
	const seen = [];
	const fetchImpl = async (url, init = {}) => { seen.push([url, init.headers?.get?.(asOfHeader) ?? null]); return {}; };
	await scopedFetch("/api/v1/query-sessions", { method: "POST" }, fetchImpl);
	await scopedFetch("/api/v1/count?source=X", {}, fetchImpl);
	await scopedFetch("/api/v1/source-columns?source=X", {}, fetchImpl);
	await scopedFetch("/api/v1/workbooks", {}, fetchImpl);
	assert.deepEqual(seen, [
		["/api/v1/query-sessions", "2026-12-18T09:14:00.000Z"],
		["/api/v1/count?source=X", "2026-12-18T09:14:00.000Z"],
		["/api/v1/source-columns?source=X", null],
		["/api/v1/workbooks", null],
	]);
	assert.equal(readsAsOf("/api/v1/exports"), true);
	assert.equal(readsAsOf("/api/v1/sources"), false);
});

test("without a pin no time is sent", async () => {
	let init;
	await scopedFetch("/api/v1/count?source=X", { method: "GET" }, async (_url, options) => { init = options; return {}; });
	assert.equal(init.headers, undefined);
});

test("the row comparison runs on the table's connection, and is not pinned", () => {
	assert.equal(scopesRequest("/api/v1/row-diff"), true);
	assert.equal(readsAsOf("/api/v1/row-diff"), false);
});

test("another worksheet's table is asked for on its own connection, whatever the open one's is", async () => {
	const sent = [];
	configureScope({ label: () => "ANA @ org-east · READER", asOf: () => "", extras: () => [east, west] });
	const ask = (table) => scopedFetchFor(table, async (url, init) => { sent.push([new Headers(init.headers).get(connectionHeader), new Headers(init.headers).get(asOfHeader)]); })("/api/v1/query-sessions", {});
	await ask({ connection: "ANA @ org-west", asOf: "2026-12-01T00:00:00Z" });
	await ask({});
	assert.deepEqual(sent, [["c2", "2026-12-01T00:00:00Z"], [null, null]]);
	await assert.rejects(ask({ connection: "ANA @ org-gone" }));
	assert.equal(sent.length, 2, "one that is not open is never sent on another");
});
