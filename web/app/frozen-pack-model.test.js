import test from "node:test";
import assert from "node:assert/strict";
import { frozenAt, frozenText, freezeMessage, pinAll, pinTime, readableTables, unpinAll } from "./frozen-pack-model.js";

const table = (id, asOf = "", source = "DB.S.T") => ({ type: "connectedTable", id, source, asOf, runtime: { page: id } });
const book = () => [
	{ id: "w1", objects: [table("t1"), { type: "chart", id: "c1" }] },
	{ id: "w2", objects: [table("t2", "", "DB.S.U")] },
	{ id: "w3", objects: [table("t3", "", "")] },
];

test("only connected tables with a source count", () => {
	assert.deepEqual(readableTables(book()).map((item) => item.id), ["t1", "t2"]);
	assert.deepEqual(readableTables(null), []);
});

test("pinning every table freezes the workbook, and the active table keeps its pages", () => {
	const worksheets = book();
	const iso = "2026-12-21T10:00:00.000Z";
	const result = pinAll(worksheets, iso, "t1");
	assert.deepEqual(result, { pinned: 2, replaced: 0 });
	assert.equal(frozenAt(worksheets), iso);
	assert.notEqual(worksheets[0].objects[0].runtime, null, "the table on screen is read again by the caller");
	assert.equal(worksheets[1].objects[0].runtime, null, "another worksheet reads again when it is shown");
	assert.equal(worksheets[2].objects[0].asOf, "", "a table with no source is left alone");
});

test("a workbook is frozen only when every table has the same pin", () => {
	assert.equal(frozenAt(book()), "");
	assert.equal(frozenAt([]), "");
	const worksheets = book();
	pinAll(worksheets, "2026-12-21T10:00:00.000Z", "t1");
	worksheets[1].objects[0].asOf = "2026-12-20T10:00:00.000Z";
	assert.equal(frozenAt(worksheets), "", "one table at another time");
	worksheets[1].objects[0].asOf = "";
	assert.equal(frozenAt(worksheets), "", "one table live");
	worksheets[1].objects[0].asOf = "2026-12-21T05:00:00-05:00";
	assert.equal(frozenAt(worksheets), "2026-12-21T10:00:00.000Z", "the same instant in another notation");
	worksheets[1].objects.push(table("t4"));
	assert.equal(frozenAt(worksheets), "", "a table added later and live ends the freeze");
});

test("pinning again counts the pins it replaced", () => {
	const worksheets = book();
	worksheets[1].objects[0].asOf = "2026-12-01T00:00:00.000Z";
	assert.deepEqual(pinAll(worksheets, "2026-12-21T10:00:00.000Z", "t1"), { pinned: 2, replaced: 1 });
	assert.deepEqual(pinAll(worksheets, "2026-12-21T10:00:00.000Z", "t1"), { pinned: 2, replaced: 0 }, "the same time again replaces nothing");
});

test("reading current data removes the pins and drops stored pages", () => {
	const worksheets = book();
	pinAll(worksheets, "2026-12-21T10:00:00.000Z", "t1");
	worksheets[1].objects[0].runtime = { page: "again" };
	assert.equal(unpinAll(worksheets, "t2"), 2);
	assert.equal(frozenAt(worksheets), "");
	assert.equal(worksheets[0].objects[0].runtime, null);
	assert.deepEqual(worksheets[1].objects[0].runtime, { page: "again" }, "the table on screen keeps its pages until it is read again");
	assert.equal(unpinAll(worksheets, "t2"), 0, "nothing left to unpin");
});

test("the pin is a moment just in the past", () => {
	const now = new Date("2026-12-21T10:00:05.000Z");
	assert.equal(pinTime(now), "2026-12-21T10:00:03.000Z");
	assert.ok(Date.parse(pinTime()) < Date.now());
});

test("the words name the time, the tables and any replaced pins", () => {
	assert.match(frozenText("2026-12-21T10:00:00.000Z", 3, "en-US"), /^Frozen pack: all 3 tables read as it was at Dec 2[01], 2026/);
	assert.match(frozenText("2026-12-21T10:00:00.000Z", 1, "en-US"), /the table reads/);
	assert.match(freezeMessage({ pinned: 2, replaced: 1 }, "2026-12-21T10:00:00.000Z", "en-US"), /Pinned 2 tables to .*An earlier pin on one table was replaced\.$/);
	assert.match(freezeMessage({ pinned: 1, replaced: 0 }, "2026-12-21T10:00:00.000Z", "en-US"), /^Pinned the table to .+[AP]M\.$/);
});
