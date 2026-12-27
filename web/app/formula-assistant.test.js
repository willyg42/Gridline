import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ overrideDiagnostic }] = await loadBrowserModules(["./formula-assistant.js"]);

// marketing (round 26): the panel said "Ready to validate" in green while the
// line under it said the TEXT format was refused.
test("a problem found after the typing check replaces the panel's ready line", () => {
	const line = { className: "formula-diagnostic ready", textContent: "Ready to validate in Snowflake across the full dataset." };
	const panel = { querySelector: (selector) => (selector === ".formula-diagnostic" ? line : null) };
	overrideDiagnostic(panel, { state: "error", message: 'TEXT does not support the format "q"' });
	assert.deepEqual(line, { className: "formula-diagnostic error", textContent: 'TEXT does not support the format "q"' });
	assert.doesNotThrow(() => overrideDiagnostic({ querySelector: () => null }, { state: "error", message: "x" }), "a closed panel has no line");
});
