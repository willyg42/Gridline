import test from "node:test";
import assert from "node:assert/strict";
import { loadFailureView } from "./load-failure-view.js";

test("a refused search names the reason and tells the person to clear it", () => {
	const view = loadFailureView("search is not turned on for this table", { search: "R1891", filters: [] });
	assert.equal(view.title, "These rows could not be loaded");
	assert.match(view.detail, /search is not turned on/);
	assert.match(view.hint, /Clear the search box/);
});

test("with filters and no search the hint points at the last filter", () => {
	const view = loadFailureView("Snowflake rejected the query", { search: "  ", filters: [{ column: "A" }] });
	assert.match(view.hint, /remove the last filter/);
});

test("a plain failure keeps its message and gives a generic hint", () => {
	assert.match(loadFailureView("timed out").hint, /Try again/);
	assert.match(loadFailureView("").detail, /did not return/);
});
