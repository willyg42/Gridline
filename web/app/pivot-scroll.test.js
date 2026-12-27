import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [scroll] = await loadBrowserModules(["./pivot-scroll.js"]);

const heading = (className, width) => ({ classList: { contains: (name) => name === className }, getBoundingClientRect: () => ({ width }) });
// The judge's pivot (supply, round 27): Region, week, Net sales, Target, Var %.
const drawn = scroll.pivotColumnsOf([heading("row-number", 52), heading("pivot-row-label", 240), heading("pivot-field-label", 253), heading("sortable", 176), heading("sortable", 175), heading("sortable", 150)]);

test("a pivot's columns are read from its headings, its label column fixed", () => {
	assert.equal(drawn.gutter, 52);
	assert.deepEqual(drawn.columns.map((column) => [column.width, column.pinned]), [[240, true], [253, false], [176, false], [175, false], [150, false]]);
});

test("all the way right, there is room for the column beside the labels to be whole", () => {
	// 1046 wide in 949: 97 past the edge, so it goes on to 253, the next start.
	assert.equal(scroll.spareWidth(drawn, 949), 253 - 97);
	assert.equal(scroll.spareWidth(drawn, 1300), 0, "nothing to scroll");
});

test("the values cut by the right edge are drawn in the part that shows, their column's width held", () => {
	const rule = scroll.pivotCutRule(drawn, { scrollLeft: 0, viewportWidth: 949 });
	assert.match(rule, /thead th:nth-child\(6\) \{ width: 150\.00px/);
	assert.match(rule, /td:nth-child\(6\).*padding: 0 98px 0 1px/);
	assert.equal(scroll.pivotCutRule(drawn, { scrollLeft: 253, viewportWidth: 949 }), "");
});

test("a zoomed pivot is measured in the grid's own pixels, as its scrolling is", () => {
	const zoomed = scroll.pivotColumnsOf([heading("row-number", 57.2), heading("pivot-row-label", 264), heading("sortable", 193.6)], 1.1);
	assert.deepEqual([zoomed.gutter, ...zoomed.columns.map((column) => column.width)].map(Math.round), [52, 240, 176]);
	assert.equal(scroll.spareWidth(zoomed, 470), 0, "it fits, though it is wider than that on screen");
});
