import test from "node:test";
import assert from "node:assert/strict";
import { addChange, addDifference, changeAlong, chartMeasuresAfter, comparePeriods, comparisonLabel, periodComparison, withoutDates, moveMeasure, pivotFieldMenu, keepLatestPeriods, staleChangeName } from "./pivot-field-menu-model.js";

const draft = () => ({ rows: ["region", "status"], columns: ["date@month"], measures: [{ function: "count", column: "" }, { function: "sum", column: "sales" }] });
const ids = (entries) => entries.map((entry) => entry.id).join();
const find = (entries, id) => entries.find((entry) => entry.id === id);

test("every place a field can be offers the moves dragging can make", () => {
	assert.equal(ids(pivotFieldMenu(draft(), "list", "sales")), "rows,columns,values,filters");
	assert.equal(ids(pivotFieldMenu(draft(), "rows", "region", 0)), "columns,values,filters,up,down,remove");
	assert.equal(ids(pivotFieldMenu(draft(), "columns", "date@month", 0)), "compare,latest,rows,values,filters,up,down,remove");
	assert.equal(ids(pivotFieldMenu(draft(), "values", "", 0)), "change,percentDiffFromValue:1,diffFromValue:1,up,down,settings,remove");
});

test("a move that cannot be made says why", () => {
	const rows = pivotFieldMenu(draft(), "rows", "region", 0);
	assert.equal(find(rows, "up").reason, "Already first");
	assert.equal(find(rows, "down").disabled, undefined);
	assert.equal(find(pivotFieldMenu(draft(), "list", "region"), "rows").reason, "Already in Rows");
	const full = { ...draft(), rows: ["a", "b", "c", "d"], columns: [] };
	assert.match(find(pivotFieldMenu(full, "list", "e"), "rows").reason, /at most four row fields/);
	assert.match(find(pivotFieldMenu({ ...draft(), measures: Array(8).fill({ function: "count", column: "" }) }, "list", "e"), "values").reason, /at most 8/);
});

test("moving a value keeps the ranking on the value it ranked", () => {
	const ranked = { ...draft(), rowRule: { measureIndex: 1, direction: "desc" } };
	const moved = moveMeasure(ranked, 1, -1);
	assert.deepEqual(moved.measures.map((measure) => measure.function), ["sum", "count"]);
	assert.equal(moved.rowRule.measureIndex, 0);
	assert.equal(moveMeasure(ranked, 0, 1).rowRule.measureIndex, 0);
	assert.equal(moveMeasure(ranked, 0, -1).measures, ranked.measures, "past the end changes nothing");
});

test("charts keep charting the same values when the pivot's values move", () => {
	const [count, sum] = draft().measures;
	const key = (measure) => `${measure.function}:${measure.column}`;
	assert.deepEqual(chartMeasuresAfter({ type: "bar", measureIndex: 1, yMeasureIndex: 0 }, [count, sum], [sum, count], key), { type: "bar", measureIndex: 0, yMeasureIndex: 1 });
	assert.equal(chartMeasuresAfter({ measureIndex: 1, yMeasureIndex: 0 }, [count, sum], [count], key).measureIndex, 1, "a value that went is left for the chart to report");
	const average = { function: "average", column: "net_sales" };
	assert.deepEqual(chartMeasuresAfter({ measureIndex: 0, alsoMeasures: [1, 2] }, [count, sum, average], [average, count], key).alsoMeasures, [0], "the extra values follow, and one that went is dropped");
});

test("a chart keeps a sum shown other ways apart from the plain sum when the pivot changes", () => {
	const key = (measure) => `${measure.function}:${measure.column}`;
	const identity = (measure) => JSON.stringify([measure.function, measure.column, measure.showAs || ""]);
	const sum = { function: "sum", column: "net_sales" };
	const average = { ...sum, showAs: "moving_average" };
	const lastYear = { ...sum, showAs: "same_period_last_year" };
	const before = [sum, average, lastYear];
	// Adding a row field leaves the values as they were: the chart keeps all three.
	assert.deepEqual(chartMeasuresAfter({ measureIndex: 0, alsoMeasures: [1, 2] }, before, [sum, average, lastYear], key, identity).alsoMeasures, [1, 2]);
	// Reordered, they are still told apart.
	const moved = chartMeasuresAfter({ measureIndex: 0, alsoMeasures: [1, 2] }, before, [lastYear, sum, average], key, identity);
	assert.deepEqual([moved.measureIndex, moved.alsoMeasures], [1, [2, 0]]);
	// A value whose way of being shown changed is found by its field.
	const changed = { ...sum, showAs: "percent_difference_previous" };
	assert.deepEqual(chartMeasuresAfter({ measureIndex: 0, alsoMeasures: [1] }, [sum, average], [sum, changed], key, identity).alsoMeasures, [1]);
});

// first-time (round 26): a date by month across the top took two steps.
test("a date in the field list can go to Columns or Rows by month in one step", () => {
	const fresh = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "sales" }] };
	const menu = pivotFieldMenu(fresh, "list", "business_date", 0, { dateField: true });
	assert.deepEqual(menu.filter((entry) => entry.id.endsWith("@month")).map((entry) => [entry.id, entry.label, Boolean(entry.disabled)]), [["columns@month", "Add to Columns by month", false], ["rows@month", "Add to Rows by month", false]]);
	assert.ok(!pivotFieldMenu(fresh, "list", "business_date@week", 0, { dateField: true }).some((entry) => entry.id.endsWith("@month")), "a date already grouped is added as it is grouped");
	assert.ok(!pivotFieldMenu(fresh, "list", "region", 0).some((entry) => entry.id.endsWith("@month")), "only a date");
	const placed = pivotFieldMenu({ ...fresh, columns: ["business_date@month"] }, "list", "business_date", 0, { dateField: true });
	assert.equal(placed.find((entry) => entry.id === "columns@month").reason, "Already in Columns");
});

test("months of the year offer the years beside them, from the same date", () => {
	const monthly = { rows: ["date@monthofyear"], columns: [], measures: [{ function: "count", column: "" }] };
	const offered = find(pivotFieldMenu(monthly, "list", "date@monthofyear", 0, { dateField: true }), "columns@year");
	assert.equal(offered?.label, "Add to Columns by year");
	assert.ok(!offered.disabled);
	assert.equal(find(pivotFieldMenu({ ...monthly, columns: ["date@year"] }, "list", "date", 0, { dateField: true }), "columns@year"), undefined, "already there");
	assert.equal(find(pivotFieldMenu({ ...monthly, rows: ["date@month"] }, "list", "date", 0, { dateField: true }), "columns@year"), undefined);
});

test("a value's menu adds its % change along the pivot's dates", () => {
	const isDate = (column) => column === "date";
	const across = draft();
	assert.deepEqual(changeAlong(across, isDate), { showAs: "percentDiffFromPreviousColumn", from: "the previous month" });
	assert.deepEqual(changeAlong({ rows: ["region", "date@week"], columns: [] }, isDate), { showAs: "percentDiffFromPreviousRow", from: "the previous week" });
	assert.equal(changeAlong({ rows: ["region"], columns: ["status"] }, isDate).from, "the previous column");
	assert.equal(changeAlong({ rows: ["region"], columns: [] }, isDate), null);
	const alone = { rows: ["region"], columns: [], measures: across.measures };
	assert.equal(ids(pivotFieldMenu(alone, "values", "", 0, { isDate })), "percentDiffFromValue:1,diffFromValue:1,up,down,settings,remove", "nothing to compare along");
	const [entry] = pivotFieldMenu(across, "values", "", 1, { isDate });
	assert.equal(entry.label, "Add % change from the previous month");
	const added = addChange({ ...across, rowRule: { measureIndex: 1 } }, 0, isDate);
	assert.deepEqual(added.measures.map((measure) => [measure.function, measure.showAs || "normal"]), [["count", "normal"], ["count", "percentDiffFromPreviousColumn"], ["sum", "normal"]]);
	assert.equal(added.rowRule.measureIndex, 2, "the ranking stays on the value it ranked");
	const twice = { ...across, measures: added.measures };
	assert.equal(find(pivotFieldMenu(twice, "values", "", 0, { isDate }), "change").reason, "Already one of the values");
	assert.equal(find(pivotFieldMenu(twice, "values", "", 1, { isDate }), "change"), undefined, "a change has none of its own");
	assert.equal(addChange({ ...across, measures: [across.measures[1]] }, 0, isDate).measures[1].name, "% change");
});

const planned = () => ({ rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales", format: "currency", decimals: 0 }, { function: "sum", column: "target_sales", from: "T", name: "Forecast" }] });

// supply (round 29): a variance took six steps in the value's settings.
test("a value offers its difference and % difference from each other value", () => {
	const menu = pivotFieldMenu(planned(), "values", "net_sales", 0);
	assert.deepEqual(menu.filter((entry) => entry.id.includes(":")).map((entry) => [entry.id, entry.label]), [["percentDiffFromValue:1", "Add % difference from Forecast"], ["diffFromValue:1", "Add difference from Forecast"]]);
	assert.equal(find(pivotFieldMenu(planned(), "values", "target_sales", 1), "percentDiffFromValue:0").label, "Add % difference from net_sales", "and the other way round");
	const one = { ...planned(), measures: planned().measures.slice(0, 1) };
	assert.equal(ids(pivotFieldMenu(one, "values", "net_sales", 0)), "up,down,settings,remove", "nothing to compare with");
	const copies = { ...planned(), measures: [planned().measures[0], { ...planned().measures[0] }] };
	assert.equal(ids(pivotFieldMenu(copies, "values", "net_sales", 0)), "up,down,settings,remove", "not with a copy of itself");
});

test("a difference is added after both values, named and formatted as a variance is", () => {
	const draft = { ...planned(), rowRule: { measureIndex: 1, direction: "asc" } };
	const first = addDifference(draft, 0, "percentDiffFromValue:1");
	assert.equal(first.at, 2);
	const compareTo = first.measures[2].compareTo;
	assert.deepEqual(first.measures[2], { function: "sum", column: "net_sales", showAs: "percentDiffFromValue", compareTo, name: "Var %", format: "percent", decimals: null });
	assert.equal(first.rowRule.measureIndex, 1, "ranked by the same value");
	assert.equal(find(pivotFieldMenu({ ...draft, ...first }, "values", "net_sales", 0), "percentDiffFromValue:1").reason, "Already one of the values");
	assert.equal(ids(pivotFieldMenu({ ...draft, ...first }, "values", "net_sales", 2)).includes(":"), false, "a variance is not itself compared");

	first.measures[2].tolerance = 1;
	const second = addDifference({ ...draft, ...first }, 0, "diffFromValue:1");
	assert.equal(second.at, 3, "beside what compares with the same value");
	assert.deepEqual([second.measures[3].name, second.measures[3].format, second.measures[3].decimals, second.measures[3].tolerance], ["Var", "currency", 0, 1]);

	const three = { ...draft, measures: [...first.measures, { function: "sum", column: "budget", name: "Budget" }], rowRule: { measureIndex: 3 } };
	const third = addDifference(three, 0, "percentDiffFromValue:3", (measure) => measure.name);
	assert.equal(third.measures[third.at].name, "Var % vs Budget", "a second one says against which");
	const full = { ...planned(), measures: [...planned().measures, ...Array(6).fill({ function: "count", column: "" })] };
	assert.equal(addDifference(full, 0, "percentDiffFromValue:1"), null);
	assert.match(find(pivotFieldMenu(full, "values", "net_sales", 0), "percentDiffFromValue:1").reason, /at most 8/);
});

// firstrun (round 29): the box that keeps the latest periods was found by accident.
test("a date field's menu keeps the latest two whole periods, and brings them all back", () => {
	const latest = (more, key = "date@month", place = "columns") => pivotFieldMenu({ ...draft(), ...more }, place, key, 0, { isDate: (column) => column === "date" }).find((entry) => ["latest", "everyPeriod"].includes(entry.id));
	assert.equal(latest().label, "Latest 2 whole months");
	assert.equal(latest({ columns: ["date@week"] }, "date@week").label, "Latest 2 whole weeks");
	assert.equal(latest({ columns: ["date@year", "date@quarter"] }, "date@year").label, "Latest 2 whole quarters", "counted by the shortest period, as they are kept");
	assert.match(latest({ columns: ["date"] }, "date").reason, /Group it by week, month/);
	assert.equal(latest({ columns: ["date@monthofyear"] }, "date@monthofyear"), undefined);
	assert.equal(latest({}, "region", "rows"), undefined);
	const kept = keepLatestPeriods(draft(), "latest");
	assert.deepEqual([kept.wholePeriods, kept.latestPeriods], [true, 2]);
	assert.equal(latest(kept).label, "Show every month again");
	assert.deepEqual(keepLatestPeriods(kept, "everyPeriod"), draft());
});

// firstrun (round 30): with the month above Region in Rows, the % change was
// missing from the value's menu, with nothing to say why.
test("a % change the fields cannot give stays in the menu, saying what it needs", () => {
	const names = { date: "Business date", region: "Region" };
	const options = { isDate: (key) => key === "date", hasDates: true, fieldLabel: (key) => names[key] || key };
	const change = (rows, columns = [], extra = {}) => find(pivotFieldMenu({ ...draft(), rows, columns }, "values", "", 0, { ...options, ...extra }), "change");
	assert.deepEqual(change(["date@month", "region"]), { id: "change", label: "Add % change from the previous month", disabled: true, reason: "First move Business date to Columns, or below Region in Rows", explained: true });
	assert.equal(change(["region", "date@month"]).disabled, undefined, "below Region it runs down the months");
	assert.match(change(["date", "region"]).label, /the previous date$/);
	assert.equal(change(["region"]).reason, "First add a date to Columns, or last in Rows");
	assert.equal(change(["date@monthofyear", "region"]).label, "Add % change from the previous period", "months of the year do not follow one another");
	assert.equal(change(["region"], [], { hasDates: false }), undefined, "a table without dates has none to offer");
});

test("a date in the field list grouped already says how it goes in", () => {
	const labels = (key) => pivotFieldMenu({ rows: [], columns: [], measures: [] }, "list", key, 0, { dateField: true }).map((entry) => entry.label);
	assert.deepEqual(labels("date@month").slice(0, 2), ["Add to Rows by month", "Add to Columns by month"]);
	assert.deepEqual(labels("date@fq4").slice(0, 1), ["Add to Rows by fiscal quarter"]);
	assert.deepEqual(labels("date").slice(0, 3), ["Add to Rows", "Add to Columns", "Add to Columns by month"]);
});

// firstrun (round 31): a comparison with last month took two menus, neither found without Help.
test("a placed date compares its latest whole period with the one before in one step, and stops again", () => {
	const isDate = (column) => column === "date";
	const sales = { function: "sum", column: "sales" };
	const orders = { function: "sum", column: "orders" };
	const pivot = (more = {}) => ({ rows: ["region"], columns: ["date@month"], measures: [sales, orders], rowRule: { measureIndex: 1, direction: "desc" }, columnSort: { key: "k", measureIndex: 1, direction: "desc" }, ...more });
	const label = (more) => comparisonLabel(periodComparison(pivot(more), "date", isDate));
	assert.deepEqual(["week", "month", "quarter", "year"].map((period) => label({ columns: [`date@${period}`] })), ["week", "month", "quarter", "year"].map((period) => `Compare with the previous ${period}`), "in the words of its grouping");
	assert.equal(periodComparison(pivot({ columns: ["date"] }), "date", isDate), null, "single dates have no period to compare");
	assert.match(periodComparison(pivot({ rows: ["date@month", "region"], columns: [] }), "date", isDate).reason, /last in Columns or in Rows/);

	const on = comparePeriods(pivot(), "date", isDate);
	assert.deepEqual(on.measures.map((measure) => [measure.column, measure.showAs || "normal"]), [["sales", "normal"], ["sales", "percentDiffFromPreviousColumn"], ["orders", "normal"], ["orders", "percentDiffFromPreviousColumn"]]);
	assert.deepEqual([on.wholePeriods, on.latestPeriods, on.rowRule.measureIndex, on.columnSort.measureIndex], [true, 2, 2, 2], "the latest two, still sorted by the orders");
	assert.equal(label(on), "Stop comparing with the previous month");
	assert.equal(find(pivotFieldMenu(on, "columns", "date@month", 0, { isDate }), "compare").label, "Stop comparing with the previous month");
	assert.deepEqual(comparePeriods(on, "date", isDate), pivot(), "off again, as it was");

	// firstrun (round 36): a Total column added the two months up beside their change.
	assert.equal(on.grandTotalColumn, false, "no Total of the two");
	const total = { ...on, grandTotalColumn: undefined };
	assert.equal(periodComparison(total, "date", isDate).on, true, "it can be turned on again, and the comparison stays");
	assert.deepEqual(JSON.parse(JSON.stringify(comparePeriods(total, "date", isDate))), pivot());

	const down = comparePeriods({ rows: ["region", "date@week"], columns: [], measures: [sales], rowRule: null }, "date", isDate);
	assert.deepEqual([down.measures[1].showAs, down.measures[1].name], ["percentDiffFromPreviousRow", "% change"], "down the rows too");
	assert.equal("grandTotalColumn" in down, false);
	const sortedByChange = comparePeriods({ ...on, rowRule: { measureIndex: 1, direction: "desc" }, columnSort: { key: "k", measureIndex: 1, direction: "desc" } }, "date", isDate);
	assert.deepEqual([sortedByChange.rowRule, sortedByChange.columnSort], [null, undefined], "a sort by the change goes with it");
	const full = pivot({ measures: Array.from({ length: 7 }, (_, index) => ({ function: "sum", column: `c${index}` })) });
	assert.equal(comparePeriods(full, "date", isDate).measures.length, 8, "as many changes as a pivot has room for");
});

test("a number in Rows or Columns can be grouped into bands, changed and ungrouped", () => {
	const draft = { rows: ["pay"], columns: [], measures: [], filters: [] };
	const isNumber = (column) => column === "pay";
	const ids = (key, place = "rows") => pivotFieldMenu({ ...draft, rows: [key] }, place, key, 0, { isNumber }).map((item) => item.id);
	assert.ok(ids("pay").includes("bands") && !ids("pay").includes("unband"));
	assert.ok(ids("pay@by5000$").includes("bands") && ids("pay@by5000$").includes("unband"));
	assert.ok(!ids("region").includes("bands"));
	assert.ok(ids("pay", "list").includes("bands"), "the field list's ⋯ has it too, as the message says");
	const named = (rows) => pivotFieldMenu({ rows, columns: [], measures: [] }, "list", "pay", 0, { isNumber: () => true }).find((item) => item.id === "bands").label;
	assert.deepEqual([named([]), named(["pay"]), named(["pay@by5000$"])], ["Add to Rows in bands…", "Group into bands…", "Change bands…"]);
});

test("a name given for a comparison is not kept over figures that are not one", () => {
	assert.equal(staleChangeName("% change", "percentOfParentRow"), true);
	assert.equal(staleChangeName("Target % change", "normal"), true);
	assert.equal(staleChangeName("% change", "percentDiffFromPreviousColumn"), false);
	assert.equal(staleChangeName("Var %", "normal"), true);
	assert.equal(staleChangeName("Var %", "percentDiffFromValue"), false);
	assert.equal(staleChangeName("Net sales", "normal"), false);
});

test("taking the date out stops the comparison with the period before, rather than comparing groups", () => {
	const isDate = (key) => key === "business_date";
	const before = { rows: ["region"], columns: ["business_date@month"], measures: [{ function: "sum", column: "net" }, { function: "sum", column: "net", showAs: "percentDiffFromPreviousColumn" }], wholePeriods: true, latestPeriods: 2, grandTotalColumn: false };
	const after = { ...before, columns: [] };
	const next = withoutDates(before, after, isDate);
	assert.equal(next.changes, 1);
	assert.deepEqual(next.draft.measures, [{ function: "sum", column: "net" }]);
	assert.deepEqual([next.draft.wholePeriods, next.draft.latestPeriods, next.draft.grandTotalColumn], [undefined, undefined, undefined]);
	assert.equal(withoutDates(before, { ...before, rows: ["region", "business_date@month"], columns: [] }, isDate), null, "moved, not taken out");
	assert.equal(withoutDates(after, after, isDate), null, "a change chosen with no date stays");
	assert.equal(withoutDates(null, after, isDate), null);
});
