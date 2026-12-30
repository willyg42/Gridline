import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ firstAddress, removeQuestion }] = await loadBrowserModules(["./mail-settings.js"]);

// firstrun (round 34): the address just typed in Email to had to be typed again.
test("a test email starts with the first address in Email to", () => {
	assert.equal(firstAddress("ana@example.com, ben@example.com"), "ana@example.com");
	assert.equal(firstAddress("  ana@example.com; ben@example.com"), "ana@example.com");
	assert.equal(firstAddress(""), "");
	assert.equal(firstAddress(undefined), "");
});

// firstrun (round 35): Remove deleted the settings at once.
test("Remove asks first, naming the schedules that email through the settings", () => {
	assert.equal(removeQuestion([], false), "Remove these email settings? No schedule emails through them.");
	assert.equal(removeQuestion(["Morning"], true), "Remove these email settings and the saved password? 1 schedule emails through them: Morning. Its files are still written, but it sends nothing until email is set up again.");
	assert.match(removeQuestion(["A", "B", "C", "D", "E"], false), /5 schedules email through them: A, B, C and 2 more\. Their files are still written, but they send nothing/);
});
