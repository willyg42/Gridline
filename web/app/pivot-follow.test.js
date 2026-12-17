import test from "node:test";
import assert from "node:assert/strict";
import { changedOwnScope, followNote, followedScope, scopeDiffers } from "./pivot-follow.js";

const west = [{ column: "region", operator: "equals", value: "West" }];
const sheets = [{ id: "data", t: { source: "DB.S.T", view: { search: "x", searchColumns: ["a"], filters: west } } }];
const tableOf = (sheet) => sheet.t;

test("a following table takes its data worksheet's search and filters", () => {
	const scope = followedScope({ followsWorksheetId: "data", source: "DB.S.T" }, sheets, tableOf);
	assert.deepEqual(scope, { unlink: false, search: "x", searchColumns: ["a"], filters: west });
});

test("a table that follows nothing is left alone", () => {
	assert.equal(followedScope({ followsWorksheetId: "", source: "DB.S.T" }, sheets, tableOf), null);
	assert.equal(followedScope({ source: "DB.S.T" }, sheets, tableOf), null);
});

test("the link ends when the data worksheet is gone or reads another table", () => {
	assert.deepEqual(followedScope({ followsWorksheetId: "gone", source: "DB.S.T" }, sheets, tableOf), { unlink: true });
	assert.deepEqual(followedScope({ followsWorksheetId: "data", source: "DB.S.OTHER" }, sheets, tableOf), { unlink: true });
});

test("scopes are compared by search, search columns and filters only", () => {
	assert.equal(scopeDiffers({ search: "x", searchColumns: ["a"], filters: west, sort: "z" }, { search: "x", searchColumns: ["a"], filters: structuredClone(west) }), false);
	assert.equal(scopeDiffers({ search: "", filters: [] }, { search: "x", filters: [] }), true);
	assert.equal(scopeDiffers({ filters: [] }, { filters: west }), true);
	assert.equal(scopeDiffers({}, {}), false, "missing parts count as empty");
});

test("only a change of search or filters counts as the pivot taking its own", () => {
	const base = { sort: "", search: "", searchColumns: [], filters: [] };
	assert.equal(changedOwnScope(base, { ...base, sort: "region" }), false);
	assert.equal(changedOwnScope(base, { ...base, search: "w" }), true);
	assert.equal(changedOwnScope(base, { ...base, filters: west }), true);
	assert.equal(changedOwnScope(base, { ...base, searchColumns: ["a"] }), true);
	assert.equal(followNote("Worksheet 1"), "Search and filters follow Worksheet 1");
});
