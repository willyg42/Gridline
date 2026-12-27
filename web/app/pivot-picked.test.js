import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ periodsMark, pickedSoFar }, { pivotPendingText }] = await loadBrowserModules(["./pivot-picked.js", "./pivot-grid.js"]);

const columns = [{ key: "region", label: "Region", type: "text" }, { key: "day", label: "Business date", type: "date" }, { key: "sales", label: "Net sales", type: "currency" }];
const sum = { function: "sum", column: "sales" };

// firstrun (round 30): "Latest 2 whole months" left no mark on the date.
test("a date field says which of its periods are kept", () => {
	const draft = { rows: ["day@year", "day@month"], columns: [], wholePeriods: true, latestPeriods: 2 };
	assert.equal(periodsMark(draft, "day@month"), "latest 2 whole months");
	assert.equal(periodsMark(draft, "day@year"), "", "the shortest period is the one counted");
	assert.equal(periodsMark({ ...draft, latestPeriods: 1 }, "day@month"), "latest whole month");
	assert.equal(periodsMark({ ...draft, latestPeriods: undefined }, "day@month"), "whole months only");
	assert.equal(periodsMark({ ...draft, wholePeriods: undefined }, "day@month"), "");
	assert.equal(periodsMark({ ...draft, rows: ["region"] }, "region"), "");
});

// firstrun (round 30): the sheet still said "Choose fields" with fields chosen.
test("before the first Update the pivot sheet names the fields picked", () => {
	const start = { rows: [], columns: [], measures: [{ function: "count", column: "" }] };
	assert.equal(pickedSoFar(start, columns), null);
	const ready = pickedSoFar({ rows: ["region"], columns: ["day@month"], measures: [sum], wholePeriods: true, latestPeriods: 2 }, columns);
	assert.deepEqual(ready, { text: "Picked so far. Rows: Region. Columns: Business date (month), latest 2 whole months. Values: Sum of Net sales. Choose Update to build the pivot table.", ready: true });
	const short = pickedSoFar({ ...start, measures: [sum] }, columns);
	assert.deepEqual(short, { text: "Picked so far. Values: Sum of Net sales. Add a field to Rows or Columns next.", ready: false });
	assert.deepEqual([pivotPendingText("unbuilt", ready).action, pivotPendingText("unbuilt", short).action, pivotPendingText("unbuilt").action], ["Update", "", "Choose fields"]);
	assert.equal(pivotPendingText("building", ready).action, "", "only a pivot not built yet");
});
