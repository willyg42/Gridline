import test from "node:test";
import assert from "node:assert/strict";
import { gaveWay, keptValues, noteBuilt, noteCountChosen } from "./pivot-starting-count.js";
import { withAddedMeasure } from "./pivot-draft.js";

const count = { function: "count", column: "" };
const sum = { function: "sum", column: "net" };

// hr (round 35): Region in Rows built a count by itself on a small table, and
// ticking Target sales left two columns in every month.
test("a count the app put there gives way to the first value, and one chosen stays", () => {
	noteBuilt("small", [count], [], true);
	assert.deepEqual(withAddedMeasure([count], sum, keptValues("small", [count])), [sum]);
	noteBuilt("small", [count], [count], true);
	assert.deepEqual(withAddedMeasure([count], sum, keptValues("small", [count])), [sum], "another field in Rows does not make it theirs");
	noteBuilt("updated", [count], [], false);
	assert.deepEqual(withAddedMeasure([count], sum, keptValues("updated", [count])), [count, sum], "Update was pressed to see it");
	noteBuilt("small", [count], [count], false);
	assert.deepEqual(keptValues("small", [count]), [count], "pressed later, it is theirs from then on");
	noteCountChosen("picked");
	noteBuilt("picked", [count], [], true);
	assert.deepEqual(keptValues("picked", [count]), [count], "chosen from + Add value");
	assert.deepEqual(keptValues("unknown", [count]), [count], "opened from a workbook, it was there");
});

test("a value in between settles it", () => {
	noteBuilt("sheet", [count], [], true);
	noteBuilt("sheet", [sum], [count], true);
	assert.deepEqual(keptValues("sheet", [sum]), [sum]);
	noteBuilt("sheet", [count], [sum], true);
	assert.deepEqual(keptValues("sheet", [count]), [], "back to the starting count once the value is taken away");
});

test("only a count that was on screen is said to have given way", () => {
	assert.equal(gaveWay([count], [sum], [count]), true);
	assert.equal(gaveWay([count], [sum], []), false, "never seen, nothing to say");
	assert.equal(gaveWay([count], [count, sum], [count]), false);
	assert.equal(gaveWay([count], [count], [count]), false);
});
