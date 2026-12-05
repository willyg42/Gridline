const test = require("node:test");
const assert = require("node:assert/strict");
const { createApi } = require("./api-client.js");

function response(status, body, { json = true } = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: json ? async () => body : async () => { throw new SyntaxError("not json"); },
	};
}

test("resolves with the parsed body and passes fetch options through", async () => {
	let seen;
	const api = createApi(async (url, init) => { seen = { url, init }; return response(200, { ok: true }); });
	const signal = new AbortController().signal;
	const result = await api("/api/v1/x", { method: "POST", signal, body: "{}" });
	assert.deepEqual(result, { ok: true });
	assert.equal(seen.url, "/api/v1/x");
	assert.equal(seen.init.method, "POST");
	assert.equal(seen.init.signal, signal);
	assert.equal(seen.init.fallbackMessage, undefined, "client-only options must not reach fetch");
});

test("rejects with the server's error message", async () => {
	const api = createApi(async () => response(400, { error: "limit must be between 25 and 500" }));
	await assert.rejects(api("/x", { fallbackMessage: "Failed" }), { message: "limit must be between 25 and 500" });
});

test("falls back when the error body is missing or is not JSON", async () => {
	const empty = createApi(async () => response(500, {}));
	await assert.rejects(empty("/x", { fallbackMessage: "Pivot table failed" }), { message: "Pivot table failed" });
	const plain = createApi(async () => response(403, null, { json: false }));
	await assert.rejects(plain("/x", { fallbackMessage: "Could not load sources" }), { message: "Could not load sources" });
	await assert.rejects(plain("/x"), { message: "Request failed" });
});

test("any 2xx status, including 202 Accepted, is success", async () => {
	const api = createApi(async () => response(202, { state: "running" }));
	assert.deepEqual(await api("/counts"), { state: "running" });
});

test("network failures propagate unchanged", async () => {
	const api = createApi(async () => { throw new TypeError("Failed to fetch"); });
	await assert.rejects(api("/x"), { name: "TypeError" });
});

test("a result hook sees each successful body, and a failing hook never fails the request", async () => {
	const seen = [];
	const api = createApi(async () => response(200, { rows: 1 }), { onResult: (url, payload) => seen.push([url, payload]) });
	assert.deepEqual(await api("/api/v1/count"), { rows: 1 });
	assert.deepEqual(seen, [["/api/v1/count", { rows: 1 }]]);
	const throwing = createApi(async () => response(200, { rows: 2 }), { onResult: () => { throw new Error("boom"); } });
	assert.deepEqual(await throwing("/api/v1/count"), { rows: 2 });
	const failing = createApi(async () => response(500, { error: "no" }), { onResult: () => seen.push("failure") });
	await assert.rejects(failing("/api/v1/count"), /no/);
	assert.equal(seen.length, 1);
});
