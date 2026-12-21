import assert from "node:assert/strict";
import test from "node:test";
import { loadedMark, railLabel, resultSize, rowAt, thumbAt } from "./scroll-rail-model.js";

test("the result's size is the count that belongs to it, or unknown", () => {
	const loaded = { lastRow: 500, more: true };
	assert.deepEqual(resultSize({ ...loaded, exactCount: 9000, approximateRows: 8000 }), { rows: 9000, exact: true });
	assert.deepEqual(resultSize({ ...loaded, approximateRows: 8000 }), { rows: 8000, exact: false });
	assert.equal(resultSize({ ...loaded, filtered: true, exactCount: 9000, approximateRows: 8000 }), null, "the table's count is not the filtered count");
	assert.deepEqual(resultSize({ ...loaded, filtered: true, matching: 700, exactCount: 9000 }), { rows: 700, exact: true });
	assert.deepEqual(resultSize({ lastRow: 500, more: false, approximateRows: 8000 }), { rows: 500, exact: true }, "the end is loaded");
	assert.equal(resultSize({ ...loaded, approximateRows: 300 }), null, "an estimate already passed");
	assert.equal(resultSize({ lastRow: 0, more: false }), null);
});

test("every pixel of the track gives a row, and that row puts the thumb back there", () => {
	const visible = 25.5;
	const track = 640;
	for (const rows of [1_000, 5_000_000, 1_248_395_172]) {
		const { height } = thumbAt({ rows, first: 0, visible, track });
		assert.equal(rowAt({ rows, top: 0, height, visible, track }), 1);
		const last = rowAt({ rows, top: track - height, height, visible, track });
		assert.ok(last + visible >= rows && last <= rows, `the end shows the last row of ${rows}`);
		for (let top = 0; top <= track - height; top += 7) {
			const row = rowAt({ rows, top, height, visible, track });
			assert.ok(Math.abs(thumbAt({ rows, first: row - 1, visible, track }).top - top) < 1, `${rows} rows at ${top}px`);
		}
	}
});

test("the thumb stays large enough to grab, and inside the track", () => {
	assert.deepEqual(thumbAt({ rows: 1e9, first: 2e9, visible: 20, track: 500 }), { top: 472, height: 28 });
	assert.deepEqual(thumbAt({ rows: 10, first: 0, visible: 20, track: 500 }), { top: 0, height: 500 });
	const mark = loadedMark({ rows: 1e9, firstRow: 1e9 - 249, lastRow: 1e9, track: 500 });
	assert.deepEqual(mark, { top: 498, height: 2 });
});

test("the label says when the size is an estimate", () => {
	assert.equal(railLabel(1234, { rows: 5000, exact: true }), "Row 1,234 of 5,000");
	assert.equal(railLabel(1234, { rows: 5000, exact: false }), "Row 1,234 of about 5,000");
});
