import test from "node:test";
import assert from "node:assert/strict";
import { changedOwnScope, followedScope, otherFilters, pausedOrigin, relinkText, scopeDiffers, useFiltersText } from "./pivot-follow.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";

const west = [{ column: "region", operator: "equals", value: "West" }];
const sheets = [{ id: "data", t: { source: "DB.S.T", view: { search: "x", searchColumns: ["a"], filters: west } } }];
const tableOf = (sheet) => sheet.t;

test("a following table takes its data worksheet's filters, and not its search", () => {
	const scope = followedScope({ followsWorksheetId: "data", source: "DB.S.T" }, sheets, tableOf);
	assert.deepEqual(scope, { unlink: false, filters: west });
});

test("a table that follows nothing is left alone", () => {
	assert.equal(followedScope({ followsWorksheetId: "", source: "DB.S.T" }, sheets, tableOf), null);
	assert.equal(followedScope({ source: "DB.S.T" }, sheets, tableOf), null);
});

test("the link ends when the data worksheet is gone or reads another table", () => {
	assert.deepEqual(followedScope({ followsWorksheetId: "gone", source: "DB.S.T" }, sheets, tableOf), { unlink: true });
	assert.deepEqual(followedScope({ followsWorksheetId: "data", source: "DB.S.OTHER" }, sheets, tableOf), { unlink: true });
});

test("scopes are compared by filters only", () => {
	assert.equal(scopeDiffers({ search: "x", searchColumns: ["a"], filters: west, sort: "z" }, { search: "x", searchColumns: ["a"], filters: structuredClone(west) }), false);
	assert.equal(scopeDiffers({ search: "", filters: [] }, { search: "x", filters: [] }), false, "looking something up on the data sheet leaves the pivot alone");
	assert.equal(scopeDiffers({ filters: [] }, { filters: west }), true);
	assert.equal(scopeDiffers({}, {}), false, "missing parts count as empty");
});

test("only a change of filters counts as the pivot taking its own", () => {
	const base = { sort: "", search: "", searchColumns: [], filters: [] };
	assert.equal(changedOwnScope(base, { ...base, sort: "region" }), false);
	assert.equal(changedOwnScope(base, { ...base, search: "w" }), false);
	assert.equal(changedOwnScope(base, { ...base, filters: west }), true);
	assert.equal(changedOwnScope(base, { ...base, searchColumns: ["a"] }), false);
});

test("a paused pivot follows nothing but remembers what it followed", () => {
	const paused = { followsWorksheetId: "data", followPaused: true, source: "DB.S.T" };
	assert.equal(followedScope(paused, sheets, tableOf), null);
	assert.equal(pausedOrigin(paused, sheets, tableOf)?.id, "data");
	assert.equal(pausedOrigin({ ...paused, followPaused: false }, sheets, tableOf), null, "a pivot that follows is not paused");
	assert.equal(pausedOrigin({ ...paused, followsWorksheetId: "gone" }, sheets, tableOf), null, "a deleted worksheet cannot be followed again");
	assert.equal(pausedOrigin({ ...paused, source: "DB.S.OTHER" }, sheets, tableOf), null, "a worksheet on another table cannot either");
	assert.equal(pausedOrigin(null, sheets, tableOf), null);
	assert.equal(relinkText("Worksheet 1"), "Follow Worksheet 1 again");
});

// firstrun (round 33): a filter on the data sheet took a month out of a finished pivot.
test("a built pivot is offered its data worksheet's filters only while they are not its own", () => {
	const table = { followsWorksheetId: "data", source: "DB.S.T" };
	const other = otherFilters(table, { filters: [] }, sheets, tableOf);
	assert.deepEqual([other.sheet.id, other.filters], ["data", west]);
	assert.equal(otherFilters({ ...table, followPaused: true }, { filters: [] }, sheets, tableOf)?.sheet.id, "data", "filters of its own make no difference");
	assert.equal(otherFilters(table, { filters: structuredClone(west) }, sheets, tableOf), null);
	assert.equal(otherFilters({ ...table, source: "DB.S.OTHER" }, { filters: [] }, sheets, tableOf), null);
	assert.equal(otherFilters({ source: "DB.S.T" }, { filters: [] }, sheets, tableOf), null, "a worksheet made from no other");
	assert.equal(useFiltersText("Worksheet 1"), "Use Worksheet 1's filters");
});

test("a filter on the count of unique rows stays with its worksheet", () => {
	const unique = [{ id: "data", t: { source: "DB.S.T", view: { unique: true, filters: [{ column: uniqueRowsColumn, operator: "greater_than", value: "1" }, ...west] } } }];
	assert.deepEqual(followedScope({ followsWorksheetId: "data", source: "DB.S.T" }, unique, tableOf).filters, west);
	assert.equal(otherFilters({ followsWorksheetId: "data", source: "DB.S.T" }, { filters: west }, unique, tableOf), null);
});

test("a pivot takes the calculated columns its data worksheet has gained", async () => {
	const { addedCalculatedColumns } = await import("./pivot-follow.js");
	const grade = { id: "g", key: "__calculated__g", name: "Grade" };
	const data = [{ id: "data", t: { source: "DB.S.T", calculatedColumns: [{ id: "a", key: "__calculated__a", name: "Band" }, grade] } }];
	const pivot = { followsWorksheetId: "data", source: "DB.S.T", calculatedColumns: [{ id: "a", key: "__calculated__a", name: "Band" }] };
	assert.deepEqual(addedCalculatedColumns(pivot, data, tableOf), [grade]);
	assert.deepEqual(addedCalculatedColumns({ ...pivot, calculatedColumns: [grade, ...pivot.calculatedColumns] }, data, tableOf), []);
	assert.deepEqual(addedCalculatedColumns({ ...pivot, followsWorksheetId: "" }, data, tableOf), []);
});
