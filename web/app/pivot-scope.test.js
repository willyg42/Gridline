import test from "node:test";
import assert from "node:assert/strict";
import { heldAnswer, narrowedText, rowsKeyOf, shownScope } from "./pivot-scope.js";

const columns = [{ key: "region", label: "Region", type: "text" }, { key: "status", label: "Status", type: "status" }];
const west = { column: "region", operator: "equals", value: "West" };
const open = { column: "status", operator: "equals", value: "Open" };

// firstrun (round 32): a pivot of one searched row read like one of everything.
test("the bar names the search and filters that narrow a pivot", () => {
	assert.equal(narrowedText({}, columns), "");
	assert.equal(narrowedText({ search: "18500" }, columns), "Only rows matching the search “18500”");
	assert.equal(narrowedText({ search: "18500", filters: [west] }, columns), "Only rows matching the search “18500” and Region Equals West");
	assert.equal(narrowedText({ filters: [west], pivotFilters: [open] }, columns), "Only rows matching Region Equals West and Status Equals Open");
	const either = [{ ...west, groupLogic: "or" }, { ...open, groupLogic: "or" }];
	assert.equal(narrowedText({ filters: either }, columns), "Only rows matching (Region Equals West or Status Equals Open)");
	const many = ["a", "b", "c", "d"].map((value) => ({ ...west, value }));
	assert.equal(narrowedText({ search: "x", pivotFilters: many }, columns), "Only rows matching the search “x”, Region Equals a, Region Equals b and 2 more filters");
});

test("rows are told apart by search and filters, and searched columns only with a search", () => {
	assert.equal(rowsKeyOf({ search: "", searchColumns: ["a"] }), rowsKeyOf({}));
	assert.notEqual(rowsKeyOf({ search: "x", searchColumns: ["a"] }), rowsKeyOf({ search: "x" }));
});

test("a pivot out of date is described by the rows it was built over", () => {
	const state = { search: "", searchColumns: [], filters: [open], pivotStale: true, pivotResult: { builtOver: { search: "x", filters: [west] } } };
	assert.deepEqual(shownScope(state), { search: "x", searchColumns: [], filters: [west] });
	assert.deepEqual(shownScope({ ...state, pivotStale: false }).filters, [open]);
});

test("an answer that is not held is not taken for a pivot", () => {
	assert.throws(() => heldAnswer({ notHeld: true }), (error) => error.notHeld === true);
	assert.deepEqual(heldAnswer({ leaf: {} }), { leaf: {} });
});
