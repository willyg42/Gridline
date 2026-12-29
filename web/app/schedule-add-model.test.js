import assert from "node:assert/strict";
import test from "node:test";
import { addedLines, within } from "./schedule-add-model.js";

const is = (column, value) => ({ column, operator: "equals", value });
const view = (more = {}) => ({ source: "DB.PUBLIC.PAY", columns: ["region", "pay"], filters: [], ...more });
const west = view({ filters: [is("region", "West")] });
const pack = { name: "West pack", request: west };
const labels = { region: "Region", pay: "Pay", bonus: "Bonus", band: "Band" };
const options = { labelOf: (key) => labels[key] || key, formatNumber: String };
const pivotOf = (more = {}) => ({ pivot: { source: "DB.PUBLIC.PAY", rows: ["region"], columns: [], measures: [{ function: "sum", column: "pay" }], filters: [], ...more } });

// hr (round 34): one click added every region's rows to a schedule of one.
test("a sheet without the schedule's filter says it sends every row", () => {
	assert.deepEqual(addedLines(pack, view(), { ...options, rows: 78 }), ["It sends every row (78 rows), with no filter. Now West pack sends only rows where Region is West."]);
	assert.deepEqual(addedLines(pack, pivotOf(), options), ["It sends totals of every row, with no filter. Now West pack sends only rows where Region is West."]);
	assert.deepEqual(addedLines(pack, view({ filters: [is("region", "East")] }), options), ["It sends only rows where Region is East. Now West pack sends only rows where Region is West."]);
});

test("a sheet of rows and columns already sent asks nothing", () => {
	assert.deepEqual(addedLines(pack, view({ filters: [is("region", "West"), is("band", "A")], sort: "pay" }), options), []);
	assert.deepEqual(addedLines(pack, pivotOf({ filters: [is("region", "West")] }), options), []);
	assert.deepEqual(addedLines({ name: "All", request: view() }, west, options), []);
});

test("another table, another column and rows beside totals are named", () => {
	assert.deepEqual(addedLines(pack, { source: "DB.PUBLIC.PEOPLE", columns: ["band"], filters: [] }, options), ["It adds the table PEOPLE, which West pack does not send now: every row, with no filter.", "Its columns are Band."]);
	assert.deepEqual(addedLines(pack, { ...west, columns: ["region", "bonus"] }, options), ["It also sends Bonus, which West pack does not send now."]);
	assert.deepEqual(addedLines({ name: "Totals", request: pivotOf() }, view(), options), ["It sends the rows of PAY themselves. Now Totals sends only totals of them."]);
	const compared = { ...pivotOf({ filters: [is("region", "West")] }), pivotOptions: { compare: { source: "DB.PUBLIC.TARGETS", measures: [{ function: "sum", column: "goal" }], filters: [] } } };
	assert.equal(addedLines(pack, compared, options)[0], "It adds the table TARGETS, which West pack does not send now: totals of every row, with no filter.");
});

test("sheets that cover the rows and the columns only between them cover neither", () => {
	const both = { ...pack, sheets: [{ name: "Counts", request: view({ columns: ["region"] }) }] };
	assert.deepEqual(addedLines(both, view(), options), ["It also sends Pay, which West pack does not send now for all these rows."]);
	const totals = { ...pack, sheets: [{ name: "Totals", request: pivotOf() }] };
	assert.match(addedLines(totals, view(), options)[0], /^It sends every row, with no filter\. Now West pack sends only rows where Region is West/);
	assert.equal(addedLines({ ...pack, sheets: [{ name: "Held", request: view(), leftOut: { whole: true } }] }, view(), options).length, 1, "a sheet held back sends nothing");
});

test("a filter's value that is not told stays untold", () => {
	const text = addedLines({ name: "P", request: view({ filters: [is("pay", "9000")] }) }, view(), { ...options, withheld: (key) => key === "pay" }).join(" ");
	assert.match(text, /value not kept/);
	assert.doesNotMatch(text, /9000/);
});

test("conditions joined by or, and a search, are compared whole", () => {
	const either = (...values) => values.map((value) => ({ ...is("region", value), group: "g", groupLogic: "or" }));
	assert.ok(within({ filters: either("West", "East") }, { filters: either("East", "West") }));
	assert.ok(!within({ filters: either("West", "East") }, { filters: [is("region", "West")] }));
	assert.ok(!within({ filters: [] }, { filters: [], search: "x" }));
	assert.ok(within({ search: "x", searchColumns: ["a"] }, { search: "x", searchColumns: ["a"] }));
});
