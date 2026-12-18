import test from "node:test";
import assert from "node:assert/strict";
import { changedOwnScope, followNote, followedScope, pausedOrigin, relinkText, scopeDiffers } from "./pivot-follow.js";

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
