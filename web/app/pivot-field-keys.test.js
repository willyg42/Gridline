import test from "node:test";
import assert from "node:assert/strict";
import { fieldListMove, samePart } from "./pivot-field-keys.js";

test("arrow keys move through the field list as one Tab stop", () => {
	const parts = [4, 5, 4];
	assert.deepEqual(fieldListMove("ArrowDown", { field: 0, part: 2 }, parts), { field: 1, part: 2 });
	assert.deepEqual(fieldListMove("ArrowDown", { field: 2, part: 1 }, parts), { field: 2, part: 1 }, "the last field stays");
	assert.deepEqual(fieldListMove("ArrowUp", { field: 1, part: 4 }, parts), { field: 0, part: 3 }, "a part the field lacks is its last");
	assert.deepEqual(fieldListMove("ArrowRight", { field: 0, part: 3 }, parts), { field: 0, part: 3 });
	assert.deepEqual(fieldListMove("ArrowLeft", { field: 0, part: 1 }, parts), { field: 0, part: 0 });
	assert.deepEqual(fieldListMove("End", { field: 0, part: 2 }, parts), { field: 2, part: 0 });
	assert.deepEqual(fieldListMove("Home", { field: 2, part: 2 }, parts), { field: 0, part: 0 });
	assert.equal(fieldListMove("Enter", { field: 0, part: 0 }, parts), null);
	assert.equal(fieldListMove("ArrowDown", { field: 0, part: 0 }, []), null);
});

test("Up and Down keep to the same kind of control", () => {
	assert.equal(samePart(["tick", "bucket", "rows", "columns", "menu"], "rows", 1), 2);
	assert.equal(samePart(["tick", "rows", "columns", "menu"], "bucket", 1), 1);
});
