import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ enlargedSize }] = await loadBrowserModules(["./chart-enlarge.js"]);

test("an enlarged chart fills the window, less the dialog's frame, within a card's sizes", () => {
	assert.deepEqual(enlargedSize({ width: 1400, height: 900 }), { width: 1304, height: 750 });
	assert.deepEqual(enlargedSize({ width: 3000, height: 2000 }), { width: 1600, height: 1000 }, "no larger than a card may be");
	assert.deepEqual(enlargedSize({ width: 300, height: 300 }), { width: 320, height: 220 }, "no smaller either");
});
