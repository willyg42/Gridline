import test from "node:test";
import assert from "node:assert/strict";
import { elapsedText, loadingView, showsNullMarker, doneText } from "./loading-model.js";

test("a quick read over a loaded page shows nothing, then counts up and says it is still running", () => {
	assert.deepEqual(loadingView(400, true), { visible: false, covering: false, elapsed: "", long: false });
	assert.deepEqual(loadingView(1500, true), { visible: true, covering: false, elapsed: "1 s", long: false });
	assert.deepEqual(loadingView(12_300, true), { visible: true, covering: false, elapsed: "12 s", long: true });
});

test("with nothing loaded the status covers the grid at once", () => {
	assert.deepEqual(loadingView(0, false), { visible: true, covering: true, elapsed: "", long: false });
});

test("elapsed time reads in seconds, then minutes and seconds", () => {
	assert.equal(elapsedText(59_999), "59 s");
	assert.equal(elapsedText(65_000), "1 min 05 s");
	assert.equal(elapsedText(-5), "0 s");
});

test("only a source NULL gets the null marker", () => {
	assert.equal(showsNullMarker(null), true);
	assert.equal(showsNullMarker(""), false, "an empty text stays blank");
	assert.equal(showsNullMarker(undefined), false);
	assert.equal(showsNullMarker(0), false);
	assert.equal(showsNullMarker(null, { overlay: true }), false);
	assert.equal(showsNullMarker(null, { formula: true }), false);
	assert.equal(showsNullMarker(null, { calculated: true }), false);
	assert.equal(showsNullMarker(null, { showingFormula: true }), false);
});

// a11y (rounds 25 and 27): "Sorting by Net sales: Rows 1-21" was said when done.
test("what was asked for is said as done once it is", () => {
	assert.equal(doneText("Sorting by Net sales (smallest to largest)…"), "Sorted by Net sales (smallest to largest)");
	assert.equal(doneText("Applying filter in Snowflake…"), "Applied filter");
	assert.equal(doneText("Adding Avg ticket…"), "Added Avg ticket");
	assert.equal(doneText("Updating Snowflake projection…"), "Columns updated");
	assert.equal(doneText("Showing unique rows"), "Showing unique rows", "a state is said as it is");
	assert.equal(doneText(undefined), "");
});
