import test from "node:test";
import assert from "node:assert/strict";
import { navigationTarget, screenRowCount } from "./grid-navigation.js";

const size = { rows: 100, columns: 6 };
const at = { row: 40, column: 2 };

test("Home and End go to the first and last column of the same row", () => {
	assert.deepEqual(navigationTarget("Home", false, at, size, 10), { row: 40, column: 0 });
	assert.deepEqual(navigationTarget("End", false, at, size, 10), { row: 40, column: 5 });
});

test("Page Up and Page Down move a screen and stop at the loaded edges", () => {
	assert.deepEqual(navigationTarget("PageDown", false, at, size, 10), { row: 50, column: 2 });
	assert.deepEqual(navigationTarget("PageUp", false, at, size, 10), { row: 30, column: 2 });
	assert.equal(navigationTarget("PageDown", false, { row: 95, column: 0 }, size, 10).row, 99);
	assert.equal(navigationTarget("PageUp", false, { row: 3, column: 0 }, size, 10).row, 0);
});

test("Ctrl with an arrow goes to the edge of the data in that direction", () => {
	assert.deepEqual(navigationTarget("ArrowUp", true, at, size, 10), { row: 0, column: 2 });
	assert.deepEqual(navigationTarget("ArrowDown", true, at, size, 10), { row: 99, column: 2 });
	assert.deepEqual(navigationTarget("ArrowLeft", true, at, size, 10), { row: 40, column: 0 });
	assert.deepEqual(navigationTarget("ArrowRight", true, at, size, 10), { row: 40, column: 5 });
});

test("Ctrl+Home and Ctrl+End go to the first and last cell", () => {
	assert.deepEqual(navigationTarget("Home", true, at, size, 10), { row: 0, column: 0 });
	assert.deepEqual(navigationTarget("End", true, at, size, 10), { row: 99, column: 5 });
});

test("other keys are not jumps", () => {
	assert.equal(navigationTarget("a", false, at, size, 10), null);
	assert.equal(navigationTarget("PageDown", true, at, size, 10), null);
	assert.equal(navigationTarget("ArrowDown", false, at, size, 10), null);
});

test("a screen is the rows that fit under the header, less one", () => {
	assert.equal(screenRowCount(338, 38, 30), 9);
	assert.equal(screenRowCount(40, 38, 30), 1);
});
