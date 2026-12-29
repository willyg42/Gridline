import test from "node:test";
import assert from "node:assert/strict";
import {
	WorkbookConflict, WorkbookGone, copyName, createWorkbookClient, describeConflict, describeShares, describeTrashed, describeVersion, describeViewOnly, parsePeople,
	readServerBinding, serverBindingKey, startupAction, writeServerBinding,
} from "./server-workbook-client.js";

test("restoring a version sends the revision it started from, and a stale one conflicts", async () => {
	let status = 200;
	const latest = { id: "w1", revision: 7, updatedBy: "ANA" };
	const { fetchImpl, calls } = fakeFetch(() => ({ status, body: status === 409 ? { error: "changed", workbook: latest } : { id: "w1", revision: 5, content: { format: "gridline-workbook" } } }));
	const client = createWorkbookClient(fetchImpl);
	const restored = await client.restoreVersion({ id: "w1", revision: 4 }, "v/1");
	assert.equal(restored.revision, 5);
	assert.equal(calls[0].path, "/api/v1/workbooks/w1/versions/v%2F1/restore");
	assert.equal(calls[0].method, "POST");
	assert.deepEqual(JSON.parse(calls[0].body), { baseRevision: 4 });
	status = 409;
	await assert.rejects(client.restoreVersion({ id: "w1", revision: 4 }, "v1"), (error) => error instanceof WorkbookConflict && error.latest === latest);
	status = 404;
	await assert.rejects(client.versions("w1"), WorkbookGone);
	await assert.rejects(client.version("w1", "v1"), WorkbookGone);
});

test("delete moves to the trash, and the trash lists and restores", async () => {
	const { fetchImpl, calls } = fakeFetch((path) => (path.endsWith("/trash") ? { body: { workbooks: [{ id: "w1", name: "Plan" }] } } : path.endsWith("/restore") ? { body: { id: "w1", name: "Plan", revision: 2 } } : { status: 204 }));
	const client = createWorkbookClient(fetchImpl);
	await client.remove("w1");
	assert.equal(calls[0].method, "DELETE");
	assert.equal(calls[0].path, "/api/v1/workbooks/w1");
	assert.deepEqual(await client.trash(), [{ id: "w1", name: "Plan" }]);
	assert.equal(calls[1].path, "/api/v1/workbooks/trash");
	assert.equal((await client.untrash("w1")).revision, 2);
	assert.equal(calls[2].path, "/api/v1/workbooks/w1/restore");
	assert.equal(calls[2].method, "POST");
});

test("history and trash rows say what happened", () => {
	assert.equal(describeVersion({ kind: "autosave", savedBy: "ANA" }), "Autosaved by ANA");
	assert.equal(describeVersion({ kind: "restore", savedBy: "ANA" }), "Restored an earlier version by ANA");
	assert.equal(describeVersion({ kind: "save" }), "Saved");
	assert.equal(describeVersion({ kind: "save", savedBy: "ANA" }, true), "Current version · Saved by ANA");
	assert.equal(describeTrashed({ deletedAt: "a", deleteAfter: "b" }, (iso) => iso.toUpperCase()), "Deleted A · removed for good after B");
});

function memoryStorage() {
	const values = new Map();
	return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key), values };
}

function fakeFetch(handler) {
	const calls = [];
	const fetchImpl = async (path, options = {}) => {
		calls.push({ path, ...options });
		const { status = 200, body = {} } = handler(path, options) || {};
		return { ok: status >= 200 && status < 300, status, json: async () => body };
	};
	return { fetchImpl, calls };
}

test("the binding is kept beside the workbook and a damaged one is ignored", () => {
	const storage = memoryStorage();
	const key = serverBindingKey("gridline.workbook");
	assert.equal(key, "gridline.workbook:server");
	assert.equal(readServerBinding(storage, key), null);
	writeServerBinding(storage, key, { id: "abc", name: "Plan", revision: 3, extra: "dropped" });
	assert.deepEqual(readServerBinding(storage, key), { id: "abc", name: "Plan", revision: 3, role: "owner", owner: "" });
	writeServerBinding(storage, key, { id: "abc", name: "Plan", revision: 3, role: "viewer", owner: "ANA" });
	assert.deepEqual(readServerBinding(storage, key), { id: "abc", name: "Plan", revision: 3, role: "viewer", owner: "ANA" });
	storage.setItem(key, JSON.stringify({ id: "abc", name: "Plan", revision: 3, role: "admin" }));
	assert.equal(readServerBinding(storage, key).role, "owner", "an unknown role is read as the owner, whom the server still checks");
	assert.equal(storage.values.get(key).includes("extra"), false);
	storage.setItem(key, "{not json");
	assert.equal(readServerBinding(storage, key), null);
	storage.setItem(key, JSON.stringify({ id: "abc", name: "Plan", revision: "3" }));
	assert.equal(readServerBinding(storage, key), null, "the revision must be a whole number");
	writeServerBinding(storage, key, null);
	assert.equal(storage.values.has(key), false);
});

test("a save sends the revision it started from and the workbook file as JSON", async () => {
	const { fetchImpl, calls } = fakeFetch(() => ({ body: { id: "w1", name: "Plan", revision: 4 } }));
	const client = createWorkbookClient(fetchImpl);
	const fileText = '{"format":"gridline-workbook","version":3,"workbook":{"worksheets":[]}}';
	const saved = await client.save({ id: "w1", name: "Plan", revision: 3 }, fileText, "autosave");
	assert.equal(saved.revision, 4);
	assert.equal(calls[0].path, "/api/v1/workbooks/w1");
	assert.equal(calls[0].method, "PUT");
	assert.equal(calls[0].keepalive, true, "a small save survives the page closing");
	assert.deepEqual(JSON.parse(calls[0].body), { baseRevision: 3, kind: "autosave", content: JSON.parse(fileText) });
	await client.save({ id: "w1", revision: 4 }, `{"format":"gridline-workbook","version":3,"workbook":{"pad":"${"x".repeat(70000)}"}}`, "save");
	assert.equal(calls[1].keepalive, false, "browsers refuse keepalive for large bodies");
});

test("a stale save is a conflict carrying who saved, and a missing workbook is gone", async () => {
	const latest = { id: "w1", revision: 9, updatedBy: "BEN", updatedAt: "2026-12-08T15:04:00Z" };
	let status = 409;
	const { fetchImpl } = fakeFetch(() => ({ status, body: status === 409 ? { error: "changed", workbook: latest } : status === 404 ? { error: "workbook not found" } : {} }));
	const client = createWorkbookClient(fetchImpl);
	await assert.rejects(client.save({ id: "w1", revision: 3 }, "{}", "autosave"), (error) => error instanceof WorkbookConflict && error.latest.revision === 9);
	status = 404;
	await assert.rejects(client.save({ id: "w1", revision: 3 }, "{}", "autosave"), WorkbookGone);
	await assert.rejects(client.open("w1"), WorkbookGone);
	status = 503;
	await assert.rejects(client.list(), /workbook list could not be loaded/);
});

test("creating sends the name and the file; availability comes from the connection", async () => {
	const { fetchImpl, calls } = fakeFetch((path) => (path === "/api/v1/connection" ? { body: { connection: {}, workbooks: true } } : { status: 201, body: { id: "w2", name: 'Q4 "final"', revision: 1 } }));
	const client = createWorkbookClient(fetchImpl);
	assert.equal(await client.available(), true);
	const created = await client.create('Q4 "final"', '{"format":"gridline-workbook","version":3,"workbook":{}}');
	assert.equal(created.id, "w2");
	assert.equal(JSON.parse(calls[1].body).name, 'Q4 "final"');
	const off = createWorkbookClient(fakeFetch(() => ({ body: { connection: {}, workbooks: false } })).fetchImpl);
	assert.equal(await off.available(), false);
	const broken = createWorkbookClient(async () => { throw new Error("offline"); });
	assert.equal(await broken.available(), false);
});

test("on load, a bound window catches up with the server or asks", () => {
	const binding = { id: "w1", revision: 5 };
	assert.equal(startupAction({ binding, latest: null, savedHere: true }), "unbind");
	assert.equal(startupAction({ binding, latest: { revision: 5 }, savedHere: true }), "none");
	assert.equal(startupAction({ binding, latest: { revision: 5 }, savedHere: false }), "save");
	assert.equal(startupAction({ binding, latest: { revision: 7 }, savedHere: true }), "adopt");
	assert.equal(startupAction({ binding, latest: { revision: 7 }, savedHere: false }), "conflict");
});

test("the conflict message says who saved and when; copies get a name", () => {
	assert.equal(describeConflict({ updatedBy: "BEN", updatedAt: "2026-12-08T15:04:00Z" }, () => "3:04 PM"),
		"BEN saved this workbook at 3:04 PM, after you opened it. Your changes since then are not saved.");
	assert.equal(describeConflict(null), "Someone saved this workbook, after you opened it. Your changes since then are not saved.");
	assert.equal(copyName("Plan"), "Plan (copy)");
	assert.equal(copyName(""), "Workbook (copy)");
	assert.equal(copyName("x".repeat(130)).length, 120);
});

test("a viewer's window simply takes a newer copy, since its changes are never saved", () => {
	const binding = { id: "w1", revision: 5, role: "viewer" };
	assert.equal(startupAction({ binding, latest: { revision: 5 }, savedHere: false }), "none", "unsaved exploring is kept until the owner saves");
	assert.equal(startupAction({ binding, latest: { revision: 6 }, savedHere: false }), "adopt");
	assert.equal(startupAction({ binding, latest: null, savedHere: true }), "unbind");
});

test("share names are read one per line or separated by commas, and summarized", async () => {
	assert.deepEqual(parsePeople(" ben\nDEE, eve ;\n\nfrank@example.com "), ["ben", "DEE", "eve", "frank@example.com"]);
	assert.deepEqual(parsePeople(""), []);
	assert.equal(describeShares([]), "Only you can open this workbook.");
	assert.equal(describeShares(["BEN"]), "Shared with BEN.");
	assert.equal(describeShares(["BEN", "DEE"]), "Shared with 2 people.");
	assert.match(describeViewOnly("ANA"), /^View only: ANA shared this workbook with you\./);
	const { fetchImpl, calls } = (() => {
		const calls = [];
		return { calls, fetchImpl: async (path, options = {}) => { calls.push({ path, ...options }); return { ok: true, status: 200, json: async () => ({ people: ["BEN"] }) }; } };
	})();
	const client = createWorkbookClient(fetchImpl);
	assert.deepEqual(await client.setShares("w1", ["BEN"]), { people: ["BEN"] });
	assert.equal(calls[0].path, "/api/v1/workbooks/w1/shares");
	assert.equal(calls[0].method, "PUT");
	assert.deepEqual(JSON.parse(calls[0].body), { people: ["BEN"] });
});

test("sharing asks about names the server has no record of, and changes nothing yet", async () => {
	const { describeUnknown } = await import("./server-workbook-client.js");
	let sent;
	const client = createWorkbookClient(async (path, options) => { sent = JSON.parse(options.body); return { ok: true, status: 200, json: async () => ({ unknown: ["BEN_COL"] }) }; });
	assert.deepEqual(await client.setShares("w1", ["BEN_COL"], { ask: true }), { unknown: ["BEN_COL"] });
	assert.deepEqual(sent, { people: ["BEN_COL"], ask: true });
	assert.match(describeUnknown(["BEN_COL"]), /no record of BEN_COL here, so check the spelling/);
	assert.match(describeUnknown(["A", "B", "C"]), /no record of A, B or C here/);
});

test("the share dialog says what a restriction does, and does not", async () => {
	const { describeRestrictions } = await import("./server-workbook-client.js");
	assert.match(describeRestrictions(["Pay", "Bonus"], { logged: true }), /^Pay and Bonus are restricted in this workbook\. .*can lift the restriction.*audit log\.$/);
	const none = describeRestrictions([]);
	assert.match(none, /^A restricted column opens hidden for them/);
	assert.doesNotMatch(none, /audit log/);
});
