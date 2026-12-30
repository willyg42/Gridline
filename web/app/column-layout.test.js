import test from "node:test";
import assert from "node:assert/strict";
import { cutColumnAtRight, revealingScrollLeft, rightEndSnap, snappedScrollLeft,
	clampColumnWidth, columnMatchesQuery, columnNeighbour, columnPinnedOffsets, defaultLayout, layoutedColumns, moveColumn, normalizeLayout,
	hiddenRuns, visibleColumnCount, withFrozen, withoutRestriction, withPinToggled, withRestriction, withVisibility,
} from "./column-layout.js";

const layout = (overrides = {}) => ({ order: ["a", "b", "c", "d"], hidden: [], pinned: [], widths: {}, ...overrides });
const keys = ["a", "b", "c", "d"];

test("widths are clamped to the allowed range", () => {
	assert.equal(clampColumnWidth(10), 80);
	assert.equal(clampColumnWidth(5000), 600);
	assert.equal(clampColumnWidth(undefined), 80, "a missing width is the narrowest, not 0");
	assert.equal(clampColumnWidth(Number.NaN), 80);
	assert.equal(clampColumnWidth(150), 150);
	assert.equal(clampColumnWidth("200"), 200);
});

test("column search matches label, key, or type without regard to case", () => {
	const column = { key: "net_sales", label: "Net sales", type: "currency" };
	for (const query of ["net", "net_sales", "currency", "sales"]) assert.equal(columnMatchesQuery(column, query), true, query);
	assert.equal(columnMatchesQuery(column, "zzz"), false);
	assert.equal(columnMatchesQuery(column, ""), true);
});

test("the visible count is what is not hidden", () => {
	assert.equal(visibleColumnCount(layout()), 4);
	assert.equal(visibleColumnCount(layout({ hidden: ["a", "b"] })), 2);
});

test("the default layout lists every column, with nothing hidden, pinned, or sized", () => {
	assert.deepEqual(defaultLayout(keys), { order: keys, hidden: [], pinned: [], widths: {} });
	const first = defaultLayout(keys);
	first.order.push("z");
	assert.deepEqual(defaultLayout(keys).order, keys, "each call returns its own arrays");
});

test("normalizing keeps a good layout as it is", () => {
	const good = layout({ order: ["b", "a", "c", "d"], hidden: ["d"], pinned: ["b"], widths: { a: 200 } });
	assert.deepEqual(normalizeLayout(good, keys, 12), good);
});

test("columns that disappeared are dropped and new ones are appended", () => {
	const saved = layout({ order: ["c", "gone", "a"], hidden: ["gone"], pinned: ["gone"], widths: { gone: 100, a: 120 } });
	assert.deepEqual(normalizeLayout(saved, keys, 12), { order: ["c", "a", "b", "d"], hidden: [], pinned: [], widths: { a: 120 } });
});

test("duplicate keys are removed", () => {
	const result = normalizeLayout(layout({ order: ["a", "a", "b"], pinned: ["a", "a"] }), keys, 12);
	assert.deepEqual(result.order, ["a", "b", "c", "d"]);
	assert.deepEqual(result.pinned, ["a"]);
});

test("at least one column always stays visible", () => {
	assert.deepEqual(normalizeLayout(layout({ hidden: ["a", "b", "c", "d"] }), keys, 12).hidden, ["a", "b", "c"]);
	assert.deepEqual(normalizeLayout(layout({ hidden: ["a", "b", "c"] }), keys, 12).hidden, ["a", "b", "c"]);
});

test("pinned columns are visible ones, up to the limit", () => {
	assert.deepEqual(normalizeLayout(layout({ hidden: ["b"], pinned: ["a", "b", "c", "d"] }), keys, 2).pinned, ["a", "c"]);
});

test("saved widths are clamped and non-numeric widths discarded", () => {
	const result = normalizeLayout(layout({ widths: { a: 5, b: 9999, c: "wide", d: "150" } }), keys, 12);
	assert.deepEqual(result.widths, { a: 80, b: 600, d: 150 });
});

test("normalizing does not modify its input", () => {
	const saved = layout({ order: ["gone", "a"], hidden: ["gone"], widths: { a: 5 } });
	const snapshot = JSON.stringify(saved);
	normalizeLayout(saved, keys, 12);
	assert.equal(JSON.stringify(saved), snapshot);
});

test("moving a column puts it where the target is", () => {
	assert.deepEqual(moveColumn(["a", "b", "c", "d"], "d", "a"), ["d", "a", "b", "c"]);
	assert.deepEqual(moveColumn(["a", "b", "c", "d"], "a", "c"), ["b", "c", "a", "d"]);
	assert.deepEqual(moveColumn(["a", "b", "c", "d"], "b", "d"), ["a", "c", "d", "b"]);
});

test("moving to the same place, or with unknown keys, does nothing", () => {
	assert.equal(moveColumn(["a", "b"], "a", "a"), null);
	assert.equal(moveColumn(["a", "b"], "", "b"), null);
	assert.equal(moveColumn(["a", "b"], "a", "zzz"), null);
	assert.equal(moveColumn(["a", "b"], "zzz", "a"), null);
});

test("moving does not modify the original order", () => {
	const order = ["a", "b", "c"];
	moveColumn(order, "c", "a");
	assert.deepEqual(order, ["a", "b", "c"]);
});

test("hiding a column unpins it, and showing it does not pin it", () => {
	assert.deepEqual(withVisibility(layout({ pinned: ["a", "b"] }), "a", false), { hidden: ["a"], pinned: ["b"] });
	assert.deepEqual(withVisibility(layout({ hidden: ["a"], pinned: ["b"] }), "a", true), { hidden: [], pinned: ["b"] });
});

test("the last visible column cannot be hidden", () => {
	assert.equal(withVisibility(layout({ hidden: ["a", "b", "c"] }), "d", false), null);
	assert.deepEqual(withVisibility(layout({ hidden: ["a", "b"] }), "c", false), { hidden: ["a", "b", "c"], pinned: [] });
});

test("pinning moves a column to the front, and pinned columns keep their order", () => {
	const first = withPinToggled(layout(), "c", 12);
	assert.deepEqual(first, { pinned: ["c"], order: ["c", "a", "b", "d"] });
	const second = withPinToggled(layout({ order: first.order, pinned: first.pinned }), "a", 12);
	assert.deepEqual(second, { pinned: ["c", "a"], order: ["c", "a", "b", "d"] });
});

test("unpinning keeps the columns where they are", () => {
	assert.deepEqual(withPinToggled(layout({ order: ["c", "a", "b", "d"], pinned: ["c", "a"] }), "c", 12), { pinned: ["a"], order: ["a", "c", "b", "d"] });
});

test("pinning past the limit is refused", () => {
	assert.equal(withPinToggled(layout({ pinned: ["a", "b"] }), "c", 2), null);
	assert.ok(withPinToggled(layout({ pinned: ["a", "b"] }), "a", 2), "unpinning is always allowed");
});

test("freezing pins exactly the given visible columns at the front", () => {
	assert.deepEqual(withFrozen(layout(), ["b", "c"], keys, 12), { pinned: ["b", "c"], order: ["b", "c", "a", "d"] });
	assert.deepEqual(withFrozen(layout({ pinned: ["d"] }), ["a"], keys, 12), { pinned: ["a"], order: ["a", "b", "c", "d"] }, "replaces earlier pins");
});

test("freezing ignores hidden or unknown columns and repeated keys", () => {
	assert.deepEqual(withFrozen(layout(), ["a", "a", "zzz", "hidden"], ["a", "b"], 12), { pinned: ["a"], order: ["a", "b", "c", "d"] });
});

test("freezing more than the limit is refused", () => {
	assert.equal(withFrozen(layout(), ["a", "b", "c"], keys, 2), null);
});

test("an empty freeze clears the pins", () => {
	assert.deepEqual(withFrozen(layout({ order: ["b", "a", "c", "d"], pinned: ["b"] }), [], keys, 12), { pinned: [], order: ["b", "a", "c", "d"] });
});

const metadata = new Map([
	["a", { key: "a", label: "A", width: 100 }],
	["b", { key: "b", label: "B", width: 120 }],
	["c", { key: "c", label: "C", width: 140, calculated: true }],
	["d", { key: "d", label: "D", width: 160 }],
]);

test("the grid's columns follow the layout, skipping hidden and unreturned ones", () => {
	const columns = layoutedColumns({ layout: layout({ order: ["d", "a", "b", "c"], hidden: ["b"], pinned: ["d"], widths: { a: 300 } }), returnedKeys: new Set(["a", "b", "d"]), metadata });
	assert.deepEqual(columns.map((column) => [column.key, column.width, column.pinned]), [["d", 160, true], ["a", 300, false], ["c", 140, false]]);
});

test("a column the server did not return is skipped unless it is calculated", () => {
	const columns = layoutedColumns({ layout: layout(), returnedKeys: new Set(["a"]), metadata });
	assert.deepEqual(columns.map((column) => column.key), ["a", "c"]);
});

test("pinned columns stack from the edge of the row-number gutter", () => {
	const offsets = columnPinnedOffsets([{ key: "a", width: 100, pinned: true }, { key: "b", width: 90 }, { key: "c", width: 120, pinned: true }]);
	assert.deepEqual([...offsets], [["a", 52], ["c", 152]]);
	assert.deepEqual([...columnPinnedOffsets([{ key: "a", width: 10 }])], []);
	assert.equal(columnPinnedOffsets([{ key: "a", width: 10, pinned: true }], 0).get("a"), 0);
});

test("the row-number gutter grows to fit the largest row number", async () => {
	const { rowNumberWidth } = await import("./column-layout.js");
	assert.equal(rowNumberWidth(31), 52);
	assert.equal(rowNumberWidth(3994001), 92);
	assert.ok(rowNumberWidth(1_000_000_000) > rowNumberWidth(3994001));
	assert.equal(rowNumberWidth(undefined), 52);
});

test("a restricted column is hidden, stays hidden, and is not offered to be shown", () => {
	const restricted = { ...layout({ pinned: ["c"] }), ...withRestriction(layout({ pinned: ["c"] }), "c") };
	assert.deepEqual([restricted.hidden, restricted.pinned, restricted.restricted], [["c"], [], ["c"]], "restricting hides and unpins it");
	assert.deepEqual(withVisibility(restricted, "c", true).hidden, ["c"], "showing it does nothing");
	assert.deepEqual(hiddenRuns(restricted, ["a", "b", "d"]).before.size, 0, "no marker offers it");
	assert.deepEqual(normalizeLayout({ ...restricted, hidden: [] }, keys, 12).hidden, ["c"], "a layout from before the restriction (undo) keeps it hidden");
	assert.deepEqual(normalizeLayout(restricted, keys, 12).restricted, ["c"]);
	assert.equal(normalizeLayout(layout(), keys, 12).restricted, undefined, "a layout with none has no list");
	assert.deepEqual(normalizeLayout({ ...layout({ hidden: ["a", "b", "c", "d"] }), restricted: ["d"] }, keys, 12).hidden, ["a", "b", "d"], "the column left showing is not the restricted one");
	const lifted = { ...restricted, ...withoutRestriction(restricted, "c") };
	assert.deepEqual([lifted.hidden, lifted.restricted], [["c"], []], "lifting leaves it hidden");
	assert.deepEqual(withVisibility(lifted, "c", true).hidden, [], "then it can be shown");
	assert.equal(withRestriction(layout({ hidden: ["a", "b", "c"] }), "d"), null, "the last column showing cannot be restricted");
	assert.deepEqual(withRestriction(layout({ hidden: ["b"] }), "b").restricted, ["b"], "a hidden column can be restricted");
});

// supply (round 23): scrolled sideways past a frozen column, the next column
// showed a slice ("ess date", "entral"). The scroll stops at a column's start.
test("past frozen columns the grid scrolls a whole column at a time", () => {
	const columns = [{ key: "id", width: 80, pinned: true }, { key: "region", width: 100 }, { key: "date", width: 120 }, { key: "sales", width: 90 }];
	assert.equal(snappedScrollLeft(columns, 30), 0, "a third of Region hidden: back to its start");
	assert.equal(snappedScrollLeft(columns, 70), 100, "most of it hidden: on to Date");
	assert.equal(snappedScrollLeft(columns, 130, Infinity, "up"), 220, "brought into view at the right: the next start");
	assert.equal(snappedScrollLeft(columns, 130, 150), 100, "the nearest start, within the scroll");
	assert.equal(snappedScrollLeft(columns, 200, 150), 150, "never past the end");
	assert.equal(snappedScrollLeft(columns.map((column) => ({ ...column, pinned: false })), 30), 30, "without frozen columns, unchanged");
});

// supply (round 26): a calculated column cut by the right edge showed its
// heading over blank cells: its numbers sit against the side out of view.
test("the column cut by the right edge, and how much of it is out of view", () => {
	const columns = [{ key: "id", width: 100, pinned: true }, { key: "region", width: 100 }, { key: "avg", width: 170, calculated: true }, { key: "var", width: 160 }];
	// Gutter 52, frozen 100: Region at 152-252, Avg ticket at 252-422.
	assert.deepEqual(cutColumnAtRight(columns, { viewportWidth: 350, gutter: 52 }), { index: 2, key: "avg", hidden: 72 });
	assert.deepEqual(cutColumnAtRight(columns, { scrollLeft: 100, viewportWidth: 350, gutter: 52 }), { index: 3, key: "var", hidden: 132 }, "scrolled: the next one");
	assert.equal(cutColumnAtRight(columns, { viewportWidth: 422, gutter: 52 }), null, "ends at the edge: nothing cut");
	assert.equal(cutColumnAtRight(columns, { viewportWidth: 262, gutter: 52 }), null, "a sliver too narrow to hold a value");
	assert.equal(cutColumnAtRight(columns, { viewportWidth: 2000, gutter: 52 }), null, "everything in view");
	// A column wider than the space past the frozen ones is cut at both ends.
	const wide = [{ key: "id", width: 100, pinned: true }, { key: "notes", width: 600 }];
	assert.deepEqual(cutColumnAtRight(wide, { scrollLeft: 50, viewportWidth: 400, gutter: 52 }), { index: 1, key: "notes", hidden: 302 });
});

// supply (round 24): the column menu moves a column beside the one shown next to it.
test("a column's neighbour is the one shown beside it, among frozen or unfrozen columns", () => {
	const columns = [{ key: "id" }, { key: "region" }, { key: "sales" }];
	assert.equal(columnNeighbour(columns, [], "region", -1).key, "id");
	assert.equal(columnNeighbour(columns, [], "region", 1).key, "sales");
	assert.equal(columnNeighbour(columns, [], "id", -1), null, "already first");
	assert.equal(columnNeighbour(columns, ["id"], "region", -1), null, "not into the frozen columns");
	assert.equal(columnNeighbour(columns, [], "missing", 1), null);
});

// supply (round 25): scrolled all the way right, the column beside a frozen
// one showed only its last letters ("on", "t").
test("scrolled to the right end, the column cut at the frozen edge comes back whole when the last still fits", () => {
	const columns = [{ key: "id", width: 144, pinned: true }, { key: "a", width: 168 }, { key: "b", width: 125 }, { key: "c", width: 150 }, { key: "d", width: 140 }, { key: "e", width: 162 }];
	// 708 is 125 into e's start at 583; 165 free past the last column.
	assert.equal(rightEndSnap(columns, 708, 165), 583);
	assert.equal(rightEndSnap(columns, 708, 60), 708, "no room: the last column stays whole instead");
	assert.equal(rightEndSnap(columns, 583, 165), 583, "already at a column's start");
	assert.equal(rightEndSnap(columns.map(({ pinned, ...column }) => column), 708, 165), 708, "nothing frozen, nothing moves");
});

test("a column is brought into view whole, stopping at a column's start past frozen ones", () => {
	const columns = [{ key: "id", width: 100, pinned: true }, { key: "a", width: 250 }, { key: "b", width: 180 }, { key: "c", width: 150 }];
	const at = { scrollLeft: 0, viewportWidth: 600, gutter: 50 };
	assert.equal(revealingScrollLeft(columns, 3, at), 250);
	assert.equal(revealingScrollLeft(columns, 1, { ...at, scrollLeft: 250 }), 0);
	assert.equal(revealingScrollLeft(columns, 0, { ...at, scrollLeft: 250 }), 250, "a frozen column is always in view");
	assert.equal(revealingScrollLeft(columns.map((column) => ({ ...column, pinned: false })), 3, at), 130, "without frozen columns, just far enough");
});

test("a column a table rule keeps out comes back to its place and width when the rule is lifted", () => {
	const saved = layout({ widths: { b: 200 } });
	const without = normalizeLayout(saved, ["a", "d"], 12, ["b", "c"]);
	assert.deepEqual(without.order, ["a", "d"]);
	assert.deepEqual(without.widths, {});
	// Lifted one at a time, or together.
	const some = normalizeLayout(without, ["a", "c", "d"], 12, ["b"]);
	assert.deepEqual(some.order, ["a", "c", "d"]);
	const back = normalizeLayout(some, keys, 12);
	assert.deepEqual(back, saved);
});
