import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ sampleText }] = await loadBrowserModules(["./source-setup.js"]);

test("a column's example value is written out, not in scientific notation", () => {
	assert.equal(sampleText("5.02e+11", "currency"), "$502,000,000,000.00");
	assert.equal(sampleText("1.5E3", "number"), "1,500");
	assert.equal(sampleText("18500", "currency"), "18500", "an ordinary value is left as it came");
	assert.equal(sampleText("West", "text"), "West");
});
