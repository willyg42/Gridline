import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ viewLine }] = await loadBrowserModules(["./schedule-views.js"]);

test("a schedule's card says the sheet shows a column its view does not have", () => {
	// hr (round 34): a new calculated column was in no schedule, and nothing said so.
	const part = { sheet: null, name: "Leaders", made: "Leaders", status: "same", view: { name: "Leaders" }, formulas: [], differences: [], unsaved: ["calc:share"], open: true, definition: {} };
	const line = viewLine(part, { name: "West pack" }, false);
	assert.equal(line.use, "columns");
	assert.ok(line.changed);
	assert.match(line.text, /This sheet now also shows .*, which is not in that view: runs do not send it until you add it\.$/);
	assert.equal(viewLine({ ...part, unsaved: [] }, { name: "West pack" }, false).use, "", "nothing to add");
	assert.equal(viewLine(part, { name: "West pack" }, true).use, "", "nor while a pivot shows");
});
