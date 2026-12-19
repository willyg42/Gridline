import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ changeNotice, changeText }] = await loadBrowserModules(["./change-notice.js"]);

const read = "2026-12-19T07:00:00Z";

test("a table that changed after the previous read is reported", () => {
	const notice = changeNotice({ baselineAt: read, info: { lastChangedAt: "2026-12-19T09:00:00Z" } });
	assert.equal(notice.since, read);
	assert.match(notice.text, /changed after you last looked/);
});

test("nothing is said when it did not change, was never read, has no change time, or is pinned", () => {
	assert.equal(changeNotice({ baselineAt: read, info: { lastChangedAt: "2026-12-19T06:00:00Z" } }), null);
	assert.equal(changeNotice({ baselineAt: "", info: { lastChangedAt: "2026-12-19T09:00:00Z" } }), null);
	assert.equal(changeNotice({ baselineAt: read, info: {} }), null);
	assert.equal(changeNotice({ baselineAt: read, info: null }), null);
	assert.equal(changeNotice({ baselineAt: read, info: { lastChangedAt: "2026-12-19T09:00:00Z" }, asOf: "2026-12-19T08:00:00Z" }), null);
	assert.equal(changeNotice({ baselineAt: "junk", info: { lastChangedAt: "2026-12-19T09:00:00Z" } }), null);
});

test("a comparison says how many rows came or went, and that edits are not counted", () => {
	const plain = (value) => String(value);
	assert.match(changeText({ since: read, then: 5000000, now: 5000120 }, plain), /: \+120 rows \(5000000 → 5000120\)\. Edits to existing rows do not change the count\.$/);
	assert.match(changeText({ since: read, then: 10, now: 9 }, plain), /: −1 row \(10 → 9\)/);
	assert.match(changeText({ since: read, then: 7, now: 7 }, plain), /: the row count is unchanged \(7 → 7\)/);
});
