import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [header, autosave] = await loadBrowserModules(["./connected-table-header.js", "./workbook-autosave.js"]);

test("the status strip is hidden before a table, says it is reading, then shows its tiles", () => {
	assert.deepEqual(header.statusStrip({ source: "", page: null }), { hidden: true, message: "" });
	assert.deepEqual(header.statusStrip({ source: "DB.S.T", page: null }), { hidden: false, message: "Reading the table…" });
	assert.deepEqual(header.statusStrip({ source: "DB.S.T", page: { rows: [] } }), { hidden: false, message: "" });
});

test("the saved label says where the workbook is kept", () => {
	assert.equal(autosave.describeSaved({ desktop: false }).text, "Saved in this browser");
	assert.equal(autosave.describeSaved({ desktop: true }).text, "Not saved to a file");
	assert.equal(autosave.describeSaved({ desktop: true }).tone, "unsaved");
	assert.equal(autosave.describeSaved({ desktop: true, fileName: "plan.gridline" }).text, "", "the autosave status takes over once there is a file");
	const failed = autosave.describeSaved({ desktop: false, storeFailed: true });
	assert.equal(failed.text, "Not saved");
	assert.equal(failed.tone, "failed");
	assert.equal(autosave.describeSaved({ desktop: true, fileName: "plan.gridline", storeFailed: true }).text, "Not saved", "a failed write is never hidden");
});

test("a table on the main connection shows no connection; one on an added connection names it", () => {
	assert.equal(header.connectionBadge("", true).hidden, true);
	const open = header.connectionBadge("ANA @ org-east", true);
	assert.deepEqual([open.hidden, open.text, open.error], [false, "ANA @ org-east", false]);
	const closed = header.connectionBadge("ANA @ org-east", false);
	assert.deepEqual([closed.hidden, closed.text, closed.error], [false, "ANA @ org-east · not signed in", true]);
});

test("a refresh failure shows its reason, shortened when long", async () => {
	const { refreshFailureLabel } = await import("./connected-table-header.js");
	assert.equal(refreshFailureLabel(""), "Refresh failed");
	assert.equal(refreshFailureLabel("search is not turned on for this table"), "Refresh failed: search is not turned on for this table");
	assert.equal(refreshFailureLabel("  two\n  lines "), "Refresh failed: two lines");
	const long = refreshFailureLabel("x".repeat(200));
	assert.ok(long.length <= "Refresh failed: ".length + 70 && long.endsWith("…"));
});

test("the toolbar says when a pivot's figures were read, and that they were reused", () => {
	const at = "2026-12-27T13:44:00";
	assert.match(header.readLabel({ at, before: "" }).text, /^Refreshed /);
	const cached = header.readLabel({ at, before: "all" }, "q1");
	assert.match(cached.text, /^Cached /);
	assert.ok(cached.text.length <= "Refreshed 12:44 PM".length, "it fits where Refreshed does");
	assert.match(cached.title, /The figures were read earlier and reused; Refresh reads them again\nSnowflake query q1$/);
	assert.match(header.readLabel({ at, before: "some" }).title, /Some figures were read earlier/);
});

test("a sheet whose pivot was cleared is not still headed as a pivot", () => {
	const table = { name: "SALES pivot", pivotSheet: false };
	assert.equal(header.headingText(table, { rows: [], columns: [], measures: [] }), "SALES");
	assert.equal(header.headingText(table, { rows: ["region"], columns: [], measures: [] }), "SALES pivot");
	assert.equal(header.headingText({ ...table, pivotSheet: true }, { rows: [], columns: [], measures: [] }), "SALES pivot");
	assert.equal(header.headingText({ name: "pivot", pivotSheet: false }, {}), "pivot");
});
