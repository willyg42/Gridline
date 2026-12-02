const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateVirtualWindow, calculateColumnWindow, edgeNavigation, updateRollingWindow } = require("./grid-virtualization.js");

test("calculates an overscanned bounded row window", () => {
	assert.deepEqual(calculateVirtualWindow({
		rowCount: 250, rowHeight: 43, scrollTop: 38 + (100 * 43), viewportHeight: 430, overscan: 5, headerHeight: 38,
	}), { start: 95, end: 115, topSpacer: 4085, bottomSpacer: 5805 });
});

test("clamps virtualization at the first and last row", () => {
	assert.deepEqual(calculateVirtualWindow({ rowCount: 3, rowHeight: 40, scrollTop: 0, viewportHeight: 500, overscan: 8, headerHeight: 38 }), {
		start: 0, end: 3, topSpacer: 0, bottomSpacer: 0,
	});
});

test("requests page navigation only at the approached edge", () => {
	assert.equal(edgeNavigation({ scrollTop: 1900, scrollHeight: 2400, viewportHeight: 450, direction: "down", hasNext: true }), "next");
	assert.equal(edgeNavigation({ scrollTop: 20, scrollHeight: 2400, viewportHeight: 450, direction: "up", hasPrevious: true }), "previous");
	assert.equal(edgeNavigation({ scrollTop: 20, scrollHeight: 2400, viewportHeight: 450, direction: "down", hasPrevious: true }), "");
});

test("keeps a bounded rolling page window and preserves the viewport offset", () => {
	const page = (pageIndex, rows = 250) => ({ pageIndex, page: { rows: Array(rows) } });
	const forward = updateRollingWindow([page(1), page(2), page(3)], page(4), "next", 3, 43);
	assert.deepEqual(forward.segments.map((segment) => segment.pageIndex), [2, 3, 4]);
	assert.equal(forward.evicted.pageIndex, 1);
	assert.equal(forward.scrollAdjustment, -10750);
	assert.equal(forward.selectionShift, -250);
	const backward = updateRollingWindow(forward.segments, page(1), "previous", 3, 43);
	assert.deepEqual(backward.segments.map((segment) => segment.pageIndex), [1, 2, 3]);
	assert.equal(backward.evicted.pageIndex, 4);
	assert.equal(backward.scrollAdjustment, 10750);
	assert.equal(backward.selectionShift, 250);
});

test("keeps pinned columns and virtualizes a wide horizontal window", () => {
	const columns = Array.from({ length: 100 }, (_, index) => ({ width: 100, pinned: index < 2 }));
	const window = calculateColumnWindow({ columns, scrollLeft: 4000, viewportWidth: 1000, reservedWidth: 200, overscanPixels: 200 });
	assert.deepEqual(window.pinnedIndices, [0, 1]);
	assert.deepEqual(window.visibleIndices, [40, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
	assert.equal(window.leftSpacer, 3800);
	assert.equal(window.rightSpacer, 5000);
	assert.equal(window.totalWidth, 10000);
});

test("renders every column when the sheet fits the viewport", () => {
	const columns = [{ width: 120, pinned: true }, { width: 140 }, { width: 160 }];
	const window = calculateColumnWindow({ columns, scrollLeft: 0, viewportWidth: 1200, reservedWidth: 200, overscanPixels: 0 });
	assert.deepEqual(window.renderedIndices, [0, 1, 2]);
	assert.equal(window.leftSpacer, 0);
	assert.equal(window.rightSpacer, 0);
});
