import test from "node:test";
import assert from "node:assert/strict";
import { clearHistory, keepEntry, loadHistory, sendHistory, startKeepingHistory } from "./history-store.js";

const reply = (status, body = {}) => ({ status, ok: status < 400, json: async () => body });

test("entries wait, go together once each in the order last changed, and are read back; a server without a history ends it", async () => {
	const sent = [];
	const fetchFn = async (_url, init) => {
		if (!init) return reply(200, { entries: [{ id: "a" }], who: "ANA" });
		sent.push(JSON.parse(init.body).entries);
		return reply(200);
	};
	keepEntry({ id: "early" });
	await sendHistory({ fetchFn });
	assert.deepEqual(sent, [], "nothing is kept before the panel starts it");

	startKeepingHistory();
	keepEntry({ id: "a", rows: null });
	keepEntry({ id: "b" });
	keepEntry({ id: "a", rows: 78 });
	keepEntry({ text: "no id" });
	assert.deepEqual(await loadHistory(fetchFn), { entries: [{ id: "a" }], who: "ANA" });
	assert.deepEqual(sent, [[{ id: "b" }, { id: "a", rows: 78 }]], "what waited is sent before the list is read");

	for (let index = 0; index < 130; index += 1) keepEntry({ id: String(index) });
	sent.length = 0;
	await sendHistory({ fetchFn });
	assert.deepEqual(sent.map((batch) => batch.length), [100, 30]);

	// A clear waits for what is on its way, and drops the queries still waiting.
	const order = [];
	let arrive;
	const slow = async (_url, init) => {
		if (init.method === "POST") await new Promise((resolve) => { arrive = resolve; });
		order.push(init.method === "POST" ? JSON.parse(init.body).entries.map((entry) => entry.id).join() : init.method);
		return reply(init.method === "POST" ? 200 : 204);
	};
	keepEntry({ id: "going", kind: "rows" });
	sendHistory({ fetchFn: slow });
	keepEntry({ id: "query", kind: "rows" });
	keepEntry({ id: "restriction", kind: "change" });
	const cleared = clearHistory(slow);
	arrive();
	assert.equal(await cleared, true, "the server keeps the history, and notes the clear itself");
	assert.deepEqual(order, ["going", "DELETE"]);
	sent.length = 0;
	await sendHistory({ fetchFn });
	assert.deepEqual(sent, [[{ id: "restriction", kind: "change" }]], "the query does not come back; the change is still recorded");

	keepEntry({ id: "stays", kind: "rows" });
	await assert.rejects(clearHistory(async () => reply(500, { error: "Nothing was cleared." })), /Nothing was cleared/);
	sent.length = 0;
	await sendHistory({ fetchFn });
	assert.equal(sent[0][0].id, "stays", "a clear that failed drops nothing");

	let asked = 0;
	const none = async () => { asked += 1; return reply(404); };
	assert.deepEqual(await loadHistory(none), { entries: [], who: "" });
	keepEntry({ id: "later" });
	await loadHistory(none);
	assert.equal(asked, 1, "it is not asked again");
});
