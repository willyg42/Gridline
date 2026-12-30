import assert from "node:assert/strict";
import { test } from "node:test";
import { spillRoom } from "./text-spill.js";

const cell = (textContent = "", className = "") => ({ textContent, className, offsetWidth: 100, dataset: { column: "1" } });

test("text runs over as many empty cells as it needs, and stops at one that holds something", () => {
	assert.equal(spillRoom([cell(), cell(), cell()], 150).taken.length, 2);
	assert.equal(spillRoom([cell(), cell("x"), cell()], 500).taken.length, 1);
	assert.equal(spillRoom([cell("", "formula-cell"), cell()], 50).taken.length, 0, "a formula that gives nothing is not empty");
	assert.equal(spillRoom([{ ...cell(), dataset: {} }], 50).taken.length, 0, "a spacer is no cell");
});
