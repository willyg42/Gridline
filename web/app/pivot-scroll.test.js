import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [scroll, frozen, { state }, { elements }] = await loadBrowserModules(["./pivot-scroll.js", "./pivot-frozen.js", "./state.js", "./elements.js"]);

const heading = (className, width) => ({ classList: { contains: (name) => name === className }, getBoundingClientRect: () => ({ width }) });
// The judge's pivot (supply, round 27): Region, week, Net sales, Target, Var %.
const read = scroll.pivotColumnsOf([heading("row-number", 52), heading("pivot-row-label", 240), heading("pivot-field-label", 253), heading("sortable", 176), heading("sortable", 175), heading("sortable", 150)]);
const drawn = frozen.withFrozenLabels(read, 949);

test("a pivot's columns are read from its headings, its row labels fixed while the values keep enough room", () => {
	assert.equal(drawn.gutter, 52);
	assert.deepEqual(drawn.columns.map((column) => [column.width, column.pinned]), [[240, true], [253, true], [176, false], [175, false], [150, false]]);
	const narrow = frozen.withFrozenLabels(read, 800);
	assert.deepEqual(narrow.columns.map((column) => column.pinned), [true, false, false, false, false], "545 of 800 is too much: the first alone");
	assert.equal(frozen.withFrozenLabels(read, 300).columns[0].pinned, true, "the first label always stays");
});

// supply (round 28): End hid the week column and left 155 px empty on the right.
test("all the way right, the last columns fill the room beside the frozen labels exactly", () => {
	// 1046 wide in 949: 97 past the edge, so it goes on to 176, the next start,
	// and the last of the two columns left there takes the 79 that would be
	// empty: Target, in view before the scroll, keeps its width, so Var % is
	// not pushed out of view (supply, round 29).
	const widths = frozen.tailWidths(drawn, 949);
	assert.deepEqual(widths, [{ index: 4, width: 229 }]);
	assert.equal(52 + 240 + 253 + 175 + widths[0].width, 949);
	assert.deepEqual(frozen.tailWidths(frozen.withFrozenLabels(read, 1300), 1300), [], "nothing to scroll");
	const rules = frozen.frozenRules(drawn, widths);
	assert.match(rules, /:nth-child\(3\):is\(\.pivot-field-label, \.pivot-band-label\) \{ position: sticky; left: 292\.00px/);
	assert.match(rules, /thead tr:not\(\.pivot-band\) th:nth-child\(6\) \{ width: 229\.00px/);
});

test("the last columns of a wide pivot, out of view before the scroll, share the room", () => {
	const weeks = { gutter: 52, columns: [{ width: 240, pinned: true }, ...Array.from({ length: 10 }, () => ({ width: 150 }))] };
	assert.deepEqual(frozen.tailWidths(weeks, 700), [{ index: 9, width: 204 }, { index: 10, width: 204 }]);
});

test("the values cut by the right edge are drawn in the part that shows, their column's width held", () => {
	const rule = scroll.pivotCutRule(drawn, { scrollLeft: 0, viewportWidth: 949 });
	assert.match(rule, /thead tr:not\(\.pivot-band\) th:nth-child\(6\) \{ width: 150\.00px/);
	assert.match(rule, /td:nth-child\(6\).*padding: 0 98px 0 1px/);
	assert.equal(scroll.pivotCutRule(drawn, { scrollLeft: 176, viewportWidth: 1100 }), "");
});

test("a zoomed pivot is measured in the grid's own pixels, as its scrolling is", () => {
	const zoomed = scroll.pivotColumnsOf([heading("row-number", 57.2), heading("pivot-row-label", 264), heading("sortable", 193.6)], 1.1);
	assert.deepEqual([zoomed.gutter, ...zoomed.columns.map((column) => column.width)].map(Math.round), [52, 240, 176]);
	assert.deepEqual(frozen.tailWidths(frozen.withFrozenLabels(zoomed, 470), 470), [], "it fits, though it is wider than that on screen");
});

test("how much of a column shows is counted past the fixed labels and up to the right edge", () => {
	const drawn = { gutter: 50, columns: [{ width: 150, pinned: true }, { width: 100 }, { width: 100 }, { width: 100 }] };
	const shown = (index, scrollLeft) => scroll.columnShown(drawn, index, { scrollLeft, viewportWidth: 350 });
	assert.deepEqual([0, 1, 2, 3].map((index) => shown(index, 0)), [1, 1, 0.5, 0]);
	assert.deepEqual([0, 1, 2, 3].map((index) => shown(index, 75)), [1, 0.25, 1, 0.25]);
	assert.equal(shown(9, 0), 0, "no such column");
});

// scale (round 30): totals stayed cut to "$3,93…" with room to spare. A resize
// refits the columns, narrower meanwhile: a grid at its end was moved back,
// the rule worked out for there, and the scroll put right without an event.
test("a refit leaves the grid where it was scrolled, though its columns are narrower meanwhile", (t) => {
	const before = { ...elements, pivotResult: state.pivotResult };
	t.after(() => { Object.assign(elements, { grid: before.grid, head: before.head, pivotBanner: before.pivotBanner }); state.pivotResult = before.pivotResult; });
	const row = { children: [heading("row-number", 50), heading("pivot-row-label", 200), heading("sortable", 400), heading("sortable", 400)], classList: { contains: () => false } };
	const widths = [];
	let left = 150;
	elements.head = { querySelector: () => row, querySelectorAll: () => [row], children: [row] };
	elements.pivotBanner = { hidden: false };
	elements.grid = {
		clientWidth: 900, scrollWidth: 1050, style: { setProperty() {} }, classList: { toggle() {} },
		get scrollLeft() {
			// Measured without its rules, the grid ends sooner.
			if (widths.push(left) === 2) left = 101;
			return left;
		},
		set scrollLeft(value) { left = value; },
	};
	state.pivotResult = {};
	scroll.fitPivotEdges();
	assert.equal(left, 150);
});
