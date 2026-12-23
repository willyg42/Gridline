import test from "node:test";
import assert from "node:assert/strict";
import { groupColumns, hiddenAfter, inLayoutOrder, levelsOf, maximumOutlineLevels, normalizeGroups, outlineDepth, outlineMarks, ungroupColumns, withCollapsed, withLevel, withMovedColumn, withShown } from "./column-groups.js";

const order = ["a", "b", "c", "d", "e", "f"];
const group = (id, keys, collapsed = false) => ({ id, keys, collapsed });

test("grouping columns nests, and refuses a group that would cross another", () => {
	let { groups } = groupColumns([], ["c", "b"], order);
	assert.deepEqual(groups.map((g) => g.keys), [["b", "c"]], "keys follow the layout's order");
	({ groups } = groupColumns(groups, ["a", "b", "c", "d"], order));
	assert.deepEqual([...levelsOf(groups).values()], [2, 1], "the larger group is outside");
	assert.match(groupColumns(groups, ["c", "e"], order).error, /part of another group/);
	assert.match(groupColumns(groups, ["b", "c"], order).error, /already a group/);
	assert.match(groupColumns([], order, order).error, /at least one column/);
	assert.match(groupColumns([], [], order).error, /Select/);
});

test("groups go only so deep", () => {
	let groups = [];
	const sets = [["a", "b", "c", "d", "e"], ["a", "b", "c", "d"], ["a", "b", "c"], ["a", "b"], ["a"]];
	for (const keys of sets.slice(0, maximumOutlineLevels)) ({ groups } = groupColumns(groups, keys, order));
	assert.equal(outlineDepth(groups), maximumOutlineLevels);
	assert.match(groupColumns(groups, sets[maximumOutlineLevels], order).error, /levels deep/);
});

test("ungrouping takes the columns out of each one's innermost group, and splits a group with a gap", () => {
	const groups = [group("outer", ["a", "b", "c", "d"]), group("inner", ["b", "c"])];
	assert.deepEqual(ungroupColumns(groups, ["b", "c"], order).groups.map((g) => g.id), ["outer"], "the inner group goes when emptied");
	assert.deepEqual(ungroupColumns(groups, ["c"], order).groups.map((g) => g.keys), [["a", "b", "c", "d"], ["b"]], "part of a group leaves the rest grouped");
	assert.deepEqual(ungroupColumns(groups, ["a"], order).groups.map((g) => g.keys), [["b", "c", "d"], ["b", "c"]]);
	assert.match(ungroupColumns(groups, ["f"], order).error, /not in a group/);
	assert.deepEqual(ungroupColumns(groups, ["a", "b", "c"], order).groups.map((g) => [g.id, g.keys]), [["outer", ["b", "c", "d"]]], "each column goes down one level only");
	const split = ungroupColumns([group("g", ["b", "c", "d"], true)], ["c"], order).groups;
	assert.deepEqual(split.map((g) => [g.keys, g.collapsed]), [[["b"], true], [["d"], true]], "the middle column out: a group each side");
	assert.notEqual(split[0].id, split[1].id);
	const siblings = ungroupColumns([group("g1", ["a", "b"]), group("g2", ["d", "e"])], ["a", "b", "c", "d", "e"], order).groups;
	assert.deepEqual(siblings, [], "a selection across two groups ungroups both");
	assert.deepEqual(groupColumns(ungroupColumns([group("g", ["b", "c", "d"])], ["d"], order).groups, ["b", "c"], order).error, "Those columns are already a group");
});

test("saved groups are tidied for the columns that exist", () => {
	const kept = normalizeGroups([group("g", ["d", "gone", "c", "c"]), group("x", ["c", "e"]), { keys: [] }, null, group("y", ["d", "c"])], order);
	assert.deepEqual(kept.map((g) => [g.id, g.keys]), [["g", ["c", "d"]]], "crossing and repeated groups are dropped");
	assert.deepEqual(normalizeGroups("nope", order), []);
});

test("collapsing hides a group's columns and expanding shows them; columns hidden by hand stay hidden", () => {
	const groups = [group("outer", ["b", "c", "d"]), group("inner", ["c", "d"])];
	const collapsedInner = withCollapsed(groups, "inner", true);
	assert.deepEqual(hiddenAfter(groups, collapsedInner, ["f"], order), ["c", "d", "f"]);
	assert.deepEqual(hiddenAfter(collapsedInner, groups, ["c", "d", "f"], order), ["f"], "expanding shows only the group's columns");
	assert.deepEqual(hiddenAfter(groups, withLevel(groups, 1), ["b"], order), ["b", "c", "d"], "level 1 collapses everything");
	assert.deepEqual(hiddenAfter(withLevel(groups, 1), withLevel(groups, 2), ["b", "c", "d"], order), ["c", "d"], "level 2 opens the outer group only");
	const other = [group("g1", ["a", "b"]), group("g2", ["e", "f"])];
	assert.deepEqual(hiddenAfter(other, withCollapsed(other, "g2", true), ["b"], order), ["b", "e", "f"], "a column hidden by hand in another group stays hidden");
	assert.equal(hiddenAfter([group("all", order)], [group("all", order, true)], [], order), null, "never every column");
	assert.deepEqual(withLevel(groups, 2).map((g) => g.collapsed), [false, true]);
	assert.deepEqual(withShown(withLevel(groups, 1), ["d"]).map((g) => g.collapsed), [false, false], "showing a column by hand opens its groups");
});

test("moving a column keeps groups as runs of neighbours", () => {
	const groups = [group("g", ["b", "c", "d"])];
	assert.deepEqual(withMovedColumn(groups, ["d", "a", "b", "c", "e", "f"], "d")[0].keys, ["b", "c"], "moved out, it leaves");
	assert.deepEqual(withMovedColumn(groups, ["a", "b", "f", "c", "d", "e"], "f")[0].keys, ["b", "f", "c", "d"], "dropped inside, it joins");
	assert.deepEqual(withMovedColumn(groups, ["a", "c", "b", "d", "e", "f"], "c")[0].keys, ["c", "b", "d"], "moved within, it stays, in the new order");
	assert.deepEqual(inLayoutOrder([group("g", ["d", "b"])], order)[0].keys, ["b", "d"]);
	assert.deepEqual(withMovedColumn([group("g", ["b", "c", "d"], true)], ["a", "b", "f", "c", "d", "e"], "f")[0].keys, ["b", "c", "d"], "a shown column does not join a collapsed group");
});

test("the outline marks bars by level and puts the buttons where people expect", () => {
	const groups = [group("outer", ["b", "c", "d"]), group("inner", ["c", "d"])];
	let marks = outlineMarks(groups, order, order);
	assert.deepEqual(marks.get("b").bars, [{ level: 1, start: true, end: false }]);
	assert.deepEqual(marks.get("d").bars, [{ level: 1, start: false, end: true }, { level: 2, start: false, end: true }]);
	assert.deepEqual(marks.get("d").buttons.map((b) => [b.id, b.collapsed]), [["outer", false], ["inner", false]], "− on the last column");
	const collapsed = withCollapsed(groups, "inner", true);
	marks = outlineMarks(collapsed, ["a", "b", "e", "f"], order);
	assert.deepEqual(marks.get("e").buttons.map((b) => [b.id, b.collapsed, b.side]), [["inner", true, "start"]], "+ on the next shown column");
	assert.deepEqual(marks.get("b").buttons.map((b) => b.id), ["outer"], "the outer group's − moves to its last shown column");
	marks = outlineMarks(withLevel(groups, 1), ["a", "e", "f"], order);
	assert.deepEqual(marks.get("e").buttons.map((b) => b.id), ["outer"], "inside a collapsed group, no button of its own");
	marks = outlineMarks([group("end", ["e", "f"], true)], ["a", "b", "c", "d"], order, (key) => key.toUpperCase());
	assert.deepEqual(marks.get("d").buttons.map((b) => [b.side, b.label]), [["end", "Expand the group of E, F"]], "at the end, on the column before");
	marks = outlineMarks([group("g1", ["b", "c"], true), group("g2", ["d", "e"], true)], ["a", "f"], order);
	assert.deepEqual(marks.get("f").buttons.map((b) => [b.id, b.slot]), [["g1", 0], ["g2", 1]], "two + on one heading take turns");
	marks = outlineMarks([group("g", ["d", "b", "c"])], ["a", "d", "b", "c", "e", "f"], ["a", "d", "b", "c", "e", "f"]);
	assert.deepEqual([marks.get("d").bars[0].start, marks.get("c").bars[0].end, marks.get("c").buttons.length], [true, true, 1], "drawn in the order shown");
});
