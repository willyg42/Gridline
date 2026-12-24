import test from "node:test";
import assert from "node:assert/strict";
import { uniqueRowsChange, uniqueRowsColumn, uniqueRowsLabel, uniqueRowsNote } from "./unique-rows-model.js";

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

test("unique rows on a column that is already unique say there are no duplicates", () => {
	const rows = (...counts) => counts.map((count) => ({ id: "x", [uniqueRowsColumn]: count }));
	assert.match(uniqueRowsNote({ sort: uniqueRowsColumn, direction: "desc", rows: rows(1, 1) }), /No duplicates/);
	assert.equal(uniqueRowsNote({ sort: uniqueRowsColumn, direction: "desc", rows: rows(3, 1) }), null, "some rows repeat");
	assert.equal(uniqueRowsNote({ sort: "id", direction: "asc", rows: rows(1) }), null, "another sort does not tell");
	assert.equal(uniqueRowsNote({ sort: uniqueRowsColumn, direction: "desc", rows: [] }), null);
});

test("a view showing the table's verified key is already unique", async () => {
	const { alreadyUniqueOn } = await import("./unique-rows-model.js");
	const columns = [{ key: "order_id", label: "Order ID" }, { key: "region", label: "Region" }];
	assert.deepEqual(alreadyUniqueOn(["order_id"], columns), ["Order ID"]);
	assert.equal(alreadyUniqueOn(["order_id"], columns.slice(1)), null, "the key hidden: rows may repeat");
	assert.equal(alreadyUniqueOn(["order_id", "line"], columns), null, "every part of the key must show");
	assert.equal(alreadyUniqueOn([], columns), null);
	assert.equal(alreadyUniqueOn(undefined, columns), null);
});
