import test from "node:test";
import assert from "node:assert/strict";
import { changedFormulas, losesRows, replacementChanges, replacementHistory, replacementLines, rowsText, viewStanding } from "./schedule-change-model.js";

const columns = { region: { label: "Region", type: "text" }, pay: { label: "Pay", type: "currency" }, day: { label: "Day", type: "date" }, status: { label: "Status", type: "status" } };
const labelOf = (key) => columns[key]?.label || key;
const columnOf = (key) => columns[key];
const west = { column: "region", operator: "equals", value: "West" };
const view = (more = {}) => ({ source: "S", format: "csv", sort: "", direction: "asc", thenBy: [], search: "", filters: [], columns: ["region", "pay"], calculatedColumns: [], ...more });
const said = (before, after, options) => {
	const changes = replacementChanges(before, after, { labelOf, columnOf, ...options });
	return [replacementLines(changes, "Leaders - Monthly"), replacementHistory(changes)];
};

// hr (round 33): with another view showing, one click gave a schedule for all
// regions one partner's rows, unasked.
test("a schedule is compared with the saved view it was made from", async () => {
	const printOf = async (definition) => JSON.stringify(definition);
	const leaders = { id: "v1", name: "Leaders", definition: { filters: [] } };
	const other = { id: "v2", name: "West HRBP", definition: { filters: [west] } };
	const sheets = (views) => [{ id: "w1", name: "Pay", objects: [{ type: "connectedTable", views }] }];
	const standing = async (origin, views) => (await viewStanding(origin, sheets(views), (table) => table.views, printOf)).status;
	const origin = { origin: "w1", view: { id: "v1", name: "Leaders", print: JSON.stringify(leaders.definition) } };
	assert.equal(await standing(origin, [other, leaders]), "same");
	assert.equal(await standing(origin, [other, { ...leaders, name: "All leaders" }]), "same", "renamed");
	assert.equal(await standing(origin, [other, { ...leaders, definition: { filters: [west] } }]), "changed");
	assert.equal(await standing(origin, [other]), "deleted");
	assert.equal(await standing(origin, [other, { ...leaders, id: "v3" }]), "same", "deleted and saved again under its name");
	assert.equal(await standing({ ...origin, origin: "gone" }, [leaders]), "elsewhere");
	assert.equal(await standing({ origin: "w1" }, [leaders]), "", "one from an earlier version has no view");
});

test("the question says which rows, columns and order a schedule would send", () => {
	assert.deepEqual(said(view(), view({ filters: [west] })), [["Leaders - Monthly would send only rows where Region is West. Now it sends every row."], "now only rows where Region is West"]);
	assert.deepEqual(said(view({ filters: [west] }), view())[0], ["Leaders - Monthly would send every row, no longer only rows where Region is West."]);
	assert.deepEqual(said(view({ columns: ["region", "pay"], sort: "region" }), view({ columns: ["region", "status"], sort: "pay", direction: "desc" })), [
		["It would also send Status.", "It would leave out Pay, which it sends now.", "It would be sorted by Pay (descending), not by Region."],
		"with Status; without Pay; sorted by Pay (descending)",
	]);
	assert.deepEqual(said(view(), view({ unique: true }))[1], "each combination once");
	assert.deepEqual(said(view(), view()), [[], ""]);
	assert.deepEqual(said(view(), view({ columns: ["pay", "region"] }))[0], ["Changed too: Column order."]);
});

test("a condition is told in words, and one on a restricted column without its value", () => {
	const text = (filters, options) => rowsText({ filters }, columnOf, options);
	assert.equal(text([{ column: "pay", operator: "greater_than", value: "90000" }]), "Pay is greater than $90,000");
	assert.equal(text([{ column: "region", operator: "not_equals", value: "West" }, { column: "status", operator: "contains", value: "Op" }]), "Region is not West and Status contains Op");
	assert.equal(text([{ ...west, groupLogic: "or" }, { ...west, value: "South", groupLogic: "or" }]), "Region is West or Region is South");
	const withheld = (key) => key === "pay";
	assert.equal(text([{ column: "pay", operator: "greater_than", value: "90000" }], { withheld }), "Pay passes its filter (value not kept)");
	assert.equal(rowsText({ search: "ana", searchColumns: ["region"] }, columnOf), "a search finds “ana”");
	assert.equal(rowsText({ search: "ana" }, columnOf, { search: false }), "a search finds them");
	const changed = said(view({ filters: [{ column: "pay", operator: "greater_than", value: "1" }] }), view({ filters: [{ column: "pay", operator: "greater_than", value: "2" }] }), { withheld });
	assert.deepEqual(changed[0], ["Changed too: Its filters or search."], "a change is said though its value is not");
});

test("a pivot's change is told by its fields and values", () => {
	const pivot = (more, options = {}) => ({ format: "xlsx", pivot: { source: "S", rows: ["region"], columns: [], measures: [{ function: "count", column: "" }], filters: [], ...more }, pivotOptions: { values: [{ measure: 0, name: "Count of Rows" }], ...options } });
	const [lines, history] = said(pivot({}), pivot({ rows: ["status"], columns: ["region"], filters: [west] }));
	assert.deepEqual(lines, ["Leaders - Monthly would send only rows where Region is West. Now it sends every row.", "Its rows would be Status, not Region.", "Its columns would be Region."]);
	assert.equal(history, "now only rows where Region is West; rows by Status; columns by Region");
	assert.deepEqual(said(pivot({}), pivot({ measures: [{ function: "sum", column: "pay" }] }, { values: [{ measure: 0, name: "Sum of Pay" }] }))[0], ["It would show Sum of Pay, not Count of Rows."]);
	assert.ok(losesRows(pivot({}), pivot({ rows: null, columns: ["region"] })));
	assert.equal(losesRows(pivot({ rows: [] }), pivot({ rows: [] })), false);
});

test("a changed formula is a change only of a column the schedule writes", () => {
	const formula = (expression, key = "band") => ({ key, name: "Pay band", expression });
	const sent = view({ columns: ["band"], calculatedColumns: [formula("=1"), formula("=1", "other")] });
	assert.deepEqual(changedFormulas(sent, view({ calculatedColumns: [formula("=1"), formula("=2", "other")] })), []);
	assert.deepEqual(changedFormulas(sent, view({ calculatedColumns: [formula("=2")] })), ["Pay band"]);
	assert.deepEqual(changedFormulas(sent, null), []);
});
