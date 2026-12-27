import test from "node:test";
import assert from "node:assert/strict";
import { keepEntry, loadHistory, sendHistory, startKeepingHistory } from "./history-store.js";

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

	let asked = 0;
	const none = async () => { asked += 1; return reply(404); };
	assert.deepEqual(await loadHistory(none), { entries: [], who: "" });
	keepEntry({ id: "later" });
	await loadHistory(none);
	assert.equal(asked, 1, "it is not asked again");
});
