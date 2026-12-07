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
