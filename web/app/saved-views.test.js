import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [views] = await loadBrowserModules(["./saved-views.js"]);

test("the Views menu loads without a page and does nothing without a table", () => {
	assert.equal(typeof views.renderViewsMenu, "function");
	assert.doesNotThrow(() => views.renderViewsMenu());
	assert.doesNotThrow(() => views.chooseView("missing"));
});
