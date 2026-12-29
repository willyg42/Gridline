import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ firstAddress }] = await loadBrowserModules(["./mail-settings.js"]);

// firstrun (round 34): the address just typed in Email to had to be typed again.
test("a test email starts with the first address in Email to", () => {
	assert.equal(firstAddress("ana@example.com, ben@example.com"), "ana@example.com");
	assert.equal(firstAddress("  ana@example.com; ben@example.com"), "ana@example.com");
	assert.equal(firstAddress(""), "");
	assert.equal(firstAddress(undefined), "");
});
