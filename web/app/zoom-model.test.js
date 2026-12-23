import test from "node:test";
import assert from "node:assert/strict";

import { nextZoom, validZoom } from "./zoom-model.js";

test("zoom is a whole percentage from 50 to 200", () => {
	assert.equal(validZoom(125), 125);
	assert.equal(validZoom("80"), 80);
	assert.equal(validZoom(112.4), 112);
	for (const bad of [undefined, null, "", "big", 20, 400, Infinity, NaN]) assert.equal(validZoom(bad), 100, String(bad));
});

test("zooming steps through the levels and stops at the ends", () => {
	assert.equal(nextZoom(100, 1), 110);
	assert.equal(nextZoom(100, -1), 90);
	assert.equal(nextZoom(80, 1), 90, "from between two levels, the next one up");
	assert.equal(nextZoom(80, -1), 75);
	assert.equal(nextZoom(200, 1), 200);
	assert.equal(nextZoom(50, -1), 50);
	assert.equal(nextZoom(175, 1), 200);
});
