import test from "node:test";
import assert from "node:assert/strict";
import { groupToToggle, keptCollapsed, pivotRowPlan } from "./pivot-rows.js";

const leaf = (key) => ({ key, label: key, children: [] });
const tree = [{ key: "East", label: "East", children: [leaf("Open"), leaf("Shut")] }, { key: "West", label: "West", children: [leaf("Late")] }];
const show = (rows) => rows.map((row) => `${row.kind}${row.values ? "" : " (no values)"}: ${row.labels.map((label) => `${label.toggle ? "*" : ""}${label.text}`).join(" | ")}`);

test("compact rows put each group's subtotal on its own row, or after it", () => {
	assert.deepEqual(show(pivotRowPlan(tree, { depth: 2 })), ["group: *East", "leaf: Open", "leaf: Shut", "group: *West", "leaf: Late"]);
	assert.deepEqual(show(pivotRowPlan(tree, { depth: 2, atBottom: true })), [
		"group (no values): *East", "leaf: Open", "leaf: Shut", "subtotal: East total", "group (no values): *West", "leaf: Late", "subtotal: West total",
	]);
	assert.deepEqual(pivotRowPlan(tree, { depth: 2 }).map((row) => row.labels[0].level), [0, 1, 1, 0, 1], "inner rows are indented");
});

test("tabular rows repeat the outer labels, one column per field", () => {
	assert.deepEqual(show(pivotRowPlan(tree, { depth: 2, tabular: true })), ["group: *East | ", "leaf: East | Open", "leaf: East | Shut", "group: *West | ", "leaf: West | Late"]);
	assert.deepEqual(show(pivotRowPlan(tree, { depth: 2, tabular: true, atBottom: true })), [
		"leaf: *East | Open", "leaf: East | Shut", "subtotal: East total | ", "leaf: *West | Late", "subtotal: West total | ",
	]);
	assert.deepEqual(show(pivotRowPlan(tree, { depth: 2, tabular: true, subtotals: false })), ["leaf: *East | Open", "leaf: East | Shut", "leaf: *West | Late"], "without subtotals only the data rows remain");
});

test("a collapsed group keeps one row, with its subtotal, that can be opened again", () => {
	const collapsed = new Set(["East"]);
	for (const options of [{}, { atBottom: true }, { tabular: true }, { tabular: true, atBottom: true }]) {
		const [first, second] = pivotRowPlan(tree, { depth: 2, collapsed, ...options });
		assert.equal(first.kind, "group");
		assert.ok(first.values && first.labels[0].toggle.key === "East", JSON.stringify(options));
		assert.notEqual(second.node.key, "Open");
	}
	assert.equal(pivotRowPlan(tree, { depth: 2, collapsed, subtotals: false })[0].values, false);
});

test("three tabular levels put every waiting expand button on the first row", () => {
	const deep = [{ key: "a", label: "a", children: [{ key: "b", label: "b", children: [leaf("c")] }] }];
	assert.deepEqual(show(pivotRowPlan(deep, { depth: 3, tabular: true, atBottom: true })), ["leaf: *a | *b | c", "subtotal: a | b total | ", "subtotal: a total |  | "]);
});

test("closing from a cell takes its own group, or the innermost open one around it", () => {
	const group = (...values) => ({ key: JSON.stringify(values), path: values.map((value) => ({ value })) });
	const west = group("West");
	const open = group("West", "Open");
	const path = [{ value: "West" }, { value: "Open" }, { value: "R1" }];
	const drawn = [{ group: west, shut: false }, { group: open, shut: false }, { group: group("East"), shut: false }];
	assert.equal(groupToToggle(drawn, path, true), open);
	assert.equal(groupToToggle([{ group: west, shut: false }, { group: open, shut: true }], path.slice(0, 2), true, open.key), west, "already closed: the one around it");
	assert.equal(groupToToggle([{ group: west, shut: true }], [{ value: "West" }], false, west.key), west);
	assert.equal(groupToToggle(drawn, path, false), null, "nothing is closed");
	assert.equal(groupToToggle(drawn, [], true), null, "the grand total is in no group");
});

test("closed groups stay closed while the fields they are of stay first", () => {
	const closed = new Set(['["West"]', '["West","Open"]']);
	assert.deepEqual([...keptCollapsed(closed, ["a", "b", "c"], ["a", "b", "c"])], [...closed]);
	assert.deepEqual([...keptCollapsed(closed, ["a", "b", "c"], ["a", "d", "c"])], ['["West"]']);
	assert.deepEqual([...keptCollapsed(closed, ["a", "b", "c"], ["a", "b"])], ['["West"]'], "the last field has no groups");
	assert.deepEqual([...keptCollapsed(closed, ["a", "b"], ["b", "a"])], []);
	assert.deepEqual([...keptCollapsed(closed, ["a", "b"], ["a"])], []);
});
