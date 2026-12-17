import test from "node:test";
import assert from "node:assert/strict";
import { registerActions } from "./actions.js";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ downloadSupportBundle }] = await loadBrowserModules(["./support-bundle.js"]);

function fakeDocument() {
	const clicks = [];
	return {
		clicks,
		body: { append() {} },
		createElement() {
			return { click() { clicks.push(this.href); }, remove() {} };
		},
	};
}

test("a server that offers the bundle starts a download", async () => {
	fakeActions();
	registerActions({ showToast: () => {} });
	const documentImpl = fakeDocument();
	const ok = await downloadSupportBundle({ fetchImpl: async () => ({ ok: true }), documentImpl });
	assert.equal(ok, true);
	assert.deepEqual(documentImpl.clicks, ["/api/v1/support-bundle"]);
});

test("a server without the bundle shows a note and downloads nothing", async () => {
	const toasts = [];
	fakeActions();
	registerActions({ showToast: (message) => toasts.push(message) });
	const documentImpl = fakeDocument();
	assert.equal(await downloadSupportBundle({ fetchImpl: async () => ({ ok: false }), documentImpl }), false);
	assert.equal(await downloadSupportBundle({ fetchImpl: async () => { throw new Error("down"); }, documentImpl }), false);
	assert.deepEqual(documentImpl.clicks, []);
	assert.equal(toasts.length, 2);
});
