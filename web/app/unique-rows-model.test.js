import test from "node:test";
import assert from "node:assert/strict";
import { uniqueRowsChange, uniqueRowsColumn, uniqueRowsLabel } from "./unique-rows-model.js";

test("turning unique rows on sorts by the count unless a shown column is sorted", () => {
	assert.deepEqual(uniqueRowsChange({ unique: false, sort: "", direction: "asc", visibleKeys: ["region"] }), { unique: true, sort: uniqueRowsColumn, direction: "desc", thenBy: [], filters: [] });
	const kept = uniqueRowsChange({ unique: false, sort: "region", direction: "asc", thenBy: [{ column: "status", direction: "asc" }, { column: "hidden", direction: "asc" }], visibleKeys: ["region", "status"] });
	assert.deepEqual([kept.sort, kept.direction, kept.thenBy.map((key) => key.column)], ["region", "asc", ["status"]]);
	const hidden = uniqueRowsChange({ unique: false, sort: "order_id", direction: "asc", visibleKeys: ["region"] });
	assert.deepEqual([hidden.sort, hidden.direction], [uniqueRowsColumn, "desc"], "a hidden sort column would group by it unseen");
});

test("turning unique rows off forgets sorts and filters on the count", () => {
	const filters = [{ column: uniqueRowsColumn, operator: "greater_than", value: "1" }, { column: "region", operator: "equals", value: "West" }];
	const off = uniqueRowsChange({ unique: true, sort: uniqueRowsColumn, direction: "desc", filters });
	assert.deepEqual([off.unique, off.sort, off.direction, off.filters.map((filter) => filter.column)], [false, "", "asc", ["region"]]);
	assert.equal(uniqueRowsChange({ unique: true, sort: "region", direction: "desc" }).sort, "region");
	assert.equal(uniqueRowsLabel(true).checked, true);
	assert.equal(uniqueRowsLabel(false).columnsTitle, "");
});
