const test = require("node:test");
const assert = require("node:assert/strict");
const { createQuerySessionClient, sessionDefinition } = require("./query-session-client.js");

function jsonResponse(status, value) {
	return { ok: status >= 200 && status < 300, status, json: async () => value };
}

const query = { source: "DB.PUBLIC.T", pageSize: 250, sort: "", direction: "asc", thenBy: [], search: "", filters: [], columns: ["A"], calculatedColumns: [] };

test("creates and reuses a query session", async () => {
	let session = null;
	const calls = [];
	const client = createQuerySessionClient({
		fetchImpl: async (url, options) => {
			calls.push({ url, options });
			return jsonResponse(201, { id: "session-1", expiresAt: "later" });
		},
		getSession: () => session,
		setSession: (value) => { session = value; },
		isCurrent: () => true,
	});
	assert.equal(await client.ensure(query, null, 1), "session-1");
	assert.equal(await client.ensure(query, null, 1), "session-1");
	assert.equal(calls.length, 1);
	assert.deepEqual(JSON.parse(calls[0].options.body), sessionDefinition(query));
});

test("recreates an expired session once and returns the page", async () => {
	let session = { fingerprint: JSON.stringify(query), id: "expired", promise: null };
	const calls = [];
	const responses = [
		jsonResponse(410, { error: "expired" }),
		jsonResponse(201, { id: "replacement", expiresAt: "later" }),
		jsonResponse(200, { rows: [{ A: 1 }] }),
	];
	const client = createQuerySessionClient({
		fetchImpl: async (url) => { calls.push(url); return responses.shift(); },
		getSession: () => session,
		setSession: (value) => { session = value; },
		isCurrent: () => true,
	});
	const page = await client.page(query, "cursor", null, 1);
	assert.deepEqual(page.rows, [{ A: 1 }]);
	assert.match(calls[0], /expired\/pages/);
	assert.equal(calls[1], "/api/v1/query-sessions");
	assert.match(calls[2], /replacement\/pages/);
});

test("forwards abort signals and capacity errors", async () => {
	let session = null;
	const controller = new AbortController();
	const client = createQuerySessionClient({
		fetchImpl: async (_url, options) => {
			assert.equal(options.signal, controller.signal);
			return jsonResponse(503, { error: "query session capacity reached" });
		},
		getSession: () => session,
		setSession: (value) => { session = value; },
	});
	await assert.rejects(client.ensure(query, controller.signal, 1), /capacity reached/);
	assert.equal(session, null);
});

test("asks the session where a jump lands, and says when the view cannot", async () => {
	let session = { fingerprint: JSON.stringify(query), id: "session-1", promise: null };
	const calls = [];
	const responses = [jsonResponse(200, { row: 1248395172, exact: true, rows: 1248395172 }), jsonResponse(501, { error: "cannot" })];
	const client = createQuerySessionClient({
		fetchImpl: async (url, options) => { calls.push({ url, options }); return responses.shift(); },
		getSession: () => session,
		setSession: (value) => { session = value; },
		isCurrent: () => true,
	});
	const edge = { column: "A", row: 40, direction: "down" };
	assert.deepEqual(await client.dataEdge(query, edge, null, 1), { row: 1248395172, exact: true, rows: 1248395172 });
	assert.equal(calls[0].url, "/api/v1/query-sessions/session-1/data-edge");
	assert.equal(calls[0].options.method, "POST");
	assert.deepEqual(JSON.parse(calls[0].options.body), edge);
	assert.equal(await client.dataEdge(query, edge, null, 1), null, "a view that cannot say gives null");
});
