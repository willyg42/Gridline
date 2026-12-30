import test from "node:test";
import assert from "node:assert/strict";
import { registerActions } from "./actions.js";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, { layoutOf, markerLegend, marksExplained, nothingToSort, cutShortSortNote, keptAcross, flatRowOrder, amountsShown, largeMoney, largestOffer, leaveOutPartialPeriods, partialComparisonNote, pivotPendingText, pivotRuleKey, sortByColumnValue, sortedText, sortPivotColumn, sortPivotRows, staleText, varianceText }] = await loadBrowserModules(["./state.js", "./pivot-grid.js"]);

function setUp(rowRule) {
	const calls = fakeActions();
	registerActions({ loadPivot: () => calls.push(["loadPivot"]) });
	state.pivot = { rows: ["a"], columns: ["b"], measures: [{ function: "count", column: "" }, { function: "sum", column: "n" }], rowRule };
	state.pivotResult = { leaf: { rows: [] } };
	return calls;
}

test("sorting by a total ranks the rows here when every row is here, without asking Snowflake again", () => {
	const calls = setUp(undefined);
	const result = state.pivotResult;
	sortPivotRows(1);
	assert.deepEqual(state.pivot.rowRule, { measureIndex: 1, direction: "desc", limit: 0, operator: "", value: 0 });
	assert.equal(state.pivotResult, result, "the rows here are put in the new order");
	assert.deepEqual(calls.map((call) => call[0]), ["persistWorkbook", "render"]);
	assert.deepEqual(state.pivot.rows, ["a"], "the rest of the pivot is unchanged");
});

test("a sort that must choose rows, or over rows cut off, reloads the pivot", () => {
	let calls = setUp({ measureIndex: 0, direction: "desc", limit: 10, operator: "", value: 0 });
	sortPivotRows(1);
	assert.equal(state.pivotResult, null, "a Top 10 is chosen by Snowflake");
	assert.deepEqual(calls.map((call) => call[0]), ["persistWorkbook", "loadPivot"]);
	calls = setUp(undefined);
	state.pivotResult = { leaf: { rows: [], truncated: true } };
	sortPivotRows(1);
	assert.equal(state.pivotResult, null, "rows cut off may rank above the ones here");
	assert.deepEqual(calls.map((call) => call[0]), ["persistWorkbook", "loadPivot"]);
});

test("sorting the same total again flips it, and a third time clears the ranking", () => {
	setUp({ measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 });
	sortPivotRows(0);
	assert.equal(state.pivot.rowRule.direction, "asc");
	sortPivotRows(0);
	assert.equal(state.pivot.rowRule, null);
});

// firstrun (round 24): a click on "Sep 2026" did not sort.
test("a click on a column's heading sorts the rows by that column, then the other way, then not", () => {
	setUp(undefined);
	const sep = { key: "2026-09", label: "Sep 2026" };
	sortPivotColumn(1, sep);
	assert.deepEqual(state.pivot.columnSort, { key: "2026-09", label: "Sep 2026", measureIndex: 1, direction: "desc" });
	assert.equal(state.pivot.rowRule.direction, "desc");
	sortPivotColumn(1, sep);
	assert.equal(state.pivot.columnSort.direction, "asc");
	sortPivotColumn(1, sep);
	assert.equal(state.pivot.columnSort, undefined);
	assert.equal(state.pivot.rowRule, null, "back to the rows' own order");
	sortPivotColumn(1, sep);
	sortPivotColumn(1, { key: "2026-08", label: "Aug 2026" });
	assert.equal(state.pivot.columnSort.key, "2026-08", "another column starts largest first");
	assert.equal(state.pivot.columnSort.direction, "desc");
});

test("a header with no value to rank is ignored", () => {
	const calls = setUp(undefined);
	sortPivotRows(-1);
	assert.equal(state.pivot.rowRule, undefined);
	assert.deepEqual(calls, []);
});

test("a pivot with no result says it is building, or why it is not there, with a way to build it", () => {
	assert.deepEqual(pivotPendingText("building"), { text: "Building the pivot table in Snowflake…", action: "" });
	assert.deepEqual(pivotPendingText(""), pivotPendingText("building"));
	// A followed sheet's rows changed with automatic updates off: it waits for Update.
	assert.equal(pivotPendingText("outdated").action, "Update");
	assert.match(pivotPendingText("outdated").text, /search or filters changed, .*Choose Update \(Alt\+F5\)/);
	assert.deepEqual(pivotPendingText("unbuilt"), { text: "Choose fields in the Pivot panel to build the pivot table: a field to group the rows by, and a value to add up.", action: "Choose fields" }, "a sheet made for a pivot, before its first fields");
	assert.equal(pivotPendingText("cancelled").action, "Build it");
	const failed = pivotPendingText("Warehouse is suspended");
	assert.match(failed.text, /could not be built: Warehouse is suspended/);
	assert.equal(failed.action, "Try again");
});

test("a change too small to show reads as no change, unmarked", () => {
	assert.deepEqual(varianceText("-0.0%", { amount: -0.00002, favourable: false }), { text: "0.0%", favourable: null, roundsToZero: true, onTarget: false });
	assert.equal(varianceText("100.0%", { amount: 0.9996, favourable: false, ratio: true }).text, "100.0%", "a share that reads 100% is on target, not U");
	assert.deepEqual(varianceText("99.2%", { amount: 0.992, favourable: null, ratio: true, onPlan: true }), { text: "99.2%", favourable: null, roundsToZero: true, onTarget: true }, "within the band is on plan");
	assert.equal(varianceText("-$6,959,210.40", { amount: -6959210.4, favourable: null, onPlan: true }).text, "-$6,959,210.40", "on plan keeps its sign: still below target, unmarked");
	assert.equal(varianceText("$38,795.92", { amount: 38795.92, favourable: null, onPlan: true }).text, "+$38,795.92", "a rise within the band keeps its +");
	assert.equal(varianceText("(1.2M)", { amount: -1.2e6, favourable: null, onPlan: true }, { bracketed: true }).text, "(1.2M)");
	assert.equal(varianceText("12.9%", { amount: 0.129, favourable: false, ratio: true }, { unmarked: true }).text, "12.9%", "a partial month against a whole month's target is not marked U");
	assert.equal(varianceText("99.9%", { amount: 0.999, favourable: false, ratio: true }).text, "99.9% U");
	assert.equal(varianceText("100.1%", { amount: 1.001, favourable: true, ratio: true }).text, "100.1% F");
	assert.equal(varianceText("($0.00)", { amount: -0.001, favourable: false }).text, "$0.00");
	// Where brackets mark a fall, a rise needs no +: 20,094.0M F against (9,785.1M) U.
	assert.equal(varianceText("20,094.0M", { amount: 2e10, favourable: true }, { bracketed: true }).text, "20,094.0M F");
	assert.equal(varianceText("(9,785.1M)", { amount: -9.8e9, favourable: false }, { bracketed: true }).text, "(9,785.1M) U");
	assert.equal(varianceText("20,094.0", { amount: 2e10, favourable: true }).text, "+20,094.0 F", "elsewhere a rise keeps its +");
	assert.equal(varianceText("92.5%", { amount: 0.925, favourable: false, ratio: true }).text, "92.5% U", "a share of another value has no sign");
	assert.equal(varianceText("0.0%", { amount: 0.00001, favourable: true }).text, "0.0%", "no plus sign either");
	assert.equal(varianceText("-2.5%", { amount: -0.025, favourable: false }).text, "-2.5% U");
	assert.equal(varianceText("4.0%", { amount: 0.04, favourable: true }).text, "+4.0% F");
	const letterless = { letters: false };
	assert.equal(varianceText("4.0%", { amount: 0.04, favourable: true }, letterless).text, "+4.0%", "without letters the sign still says which way");
	assert.equal(varianceText("(9,785.1M)", { amount: -9.8e9, favourable: false }, { ...letterless, bracketed: true }).text, "(9,785.1M)");
	assert.equal(varianceText("92.5%", { amount: 0.925, favourable: false, ratio: true }, letterless).text, "92.5% \u25bc", "a share has no sign, so an arrow");
	assert.equal(varianceText("92.5%", { amount: 0.925, favourable: true, ratio: true }, { ...letterless, direction: "lower" }).text, "92.5% \u25bc", "a cost under its budget is below it, and good");
	assert.equal(varianceText("0.5%", { amount: 0.005, favourable: null }).text, "+0.5%");
});

test("each pivot value has its own colour-rule key, a plain one keeping the saved key", () => {
	const key = "__aggregate__sum__net_sales";
	const plain = { function: "sum", column: "net_sales" };
	const named = { ...plain, name: "Sales", format: "currency" };
	const change = { ...plain, showAs: "percent_difference_previous" };
	const average = { ...plain, showAs: "moving_average", window: 4 };
	assert.equal(pivotRuleKey(key, plain), `pivot:${key}`);
	assert.equal(pivotRuleKey(key, named), `pivot:${key}`, "a name or format is not another value");
	assert.equal(pivotRuleKey(key), `pivot:${key}`);
	const keys = [plain, change, average].map((measure) => pivotRuleKey(key, measure));
	assert.equal(new Set(keys).size, 3, JSON.stringify(keys));
	assert.equal(pivotRuleKey(key, { ...change }), keys[1], "stable");
});

test("rows sorted by one column's values keep the rows with nothing there last", () => {
	const leaf = (key, value) => ({ key, value, children: [] });
	const rows = [leaf("a", 5), leaf("b", null), leaf("c", 9), leaf("d", 1)];
	const order = (direction) => sortByColumnValue(rows, (node) => node.value, direction).map((node) => node.key).join("");
	assert.equal(order("desc"), "cadb");
	assert.equal(order("asc"), "dacb", "a blank stays last smallest first too");
	const groups = [{ key: "g1", value: 2, children: [leaf("x", 1), leaf("y", 3)] }, { key: "g2", value: 7, children: [] }];
	const sorted = sortByColumnValue(groups, (node) => node.value, "desc");
	assert.deepEqual(sorted.map((node) => node.key), ["g2", "g1"]);
	assert.deepEqual(sorted[1].children.map((node) => node.key), ["y", "x"], "the rows in a group are sorted too");
});

test("as one list the innermost rows are ranked together, each under its own groups", () => {
	const leaf = (key, value) => ({ key, label: key, value, children: [] });
	const rows = [
		{ key: "West", label: "West", children: [leaf("W-Feb", 5), leaf("W-Jan", 3)] },
		{ key: "East", label: "East", children: [leaf("E-Jan", 4)] },
	];
	const values = new Map(rows.flatMap((group) => group.children.map((node) => [node.key, node.value])));
	const matrix = { measures: [{ function: "sum", column: "n" }], columns: [], shownRowTotal: (_, key) => values.get(key) };
	const order = (pivot) => flatRowOrder(rows, matrix, pivot).map((node) => `${node.label}/${node.children[0].label}`).join(" ");
	assert.equal(order({ rows: ["a", "b"], rowRule: { measureIndex: 0, direction: "desc" } }), "West/W-Feb East/E-Jan West/W-Jan");
	assert.equal(order({ rows: ["a", "b"], rowRule: { measureIndex: 0, direction: "asc" } }), "West/W-Jan East/E-Jan West/W-Feb");
	assert.equal(order({ rows: ["a", "b"] }), "West/W-Feb West/W-Jan East/E-Jan", "without a value to rank by, the order is kept");
	assert.equal(flatRowOrder(rows, matrix, { rowRule: { measureIndex: 0, direction: "desc" } })[0].children[0].children.length, 0, "each row ends at its own innermost row");
});

test("a pivot cut off at the cell limit offers its largest rows instead", () => {
	const columns = [{ key: "restaurant", label: "Restaurant" }, { key: "net_sales", label: "Net sales" }];
	const pivot = { rows: ["restaurant"], columns: [], measures: [{ function: "sum", column: "net_sales" }] };
	const cut = { leaf: { truncated: true, rows: [] } };
	const offer = largestOffer(pivot, cut, columns);
	assert.equal(offer.text, "Show the 100 largest");
	assert.match(offer.title, /100 Restaurant rows with the largest .*Net sales/);
	assert.equal(largestOffer(pivot, { leaf: { truncated: false } }, columns), null, "nothing was cut off");
	assert.equal(largestOffer({ ...pivot, rowRule: { measureIndex: 0, direction: "desc", limit: 10 } }, cut, columns), null, "it already ranks its rows");
	assert.equal(largestOffer({ ...pivot, columns: ["status"] }, cut, columns), null, "cells, not rows, fill the limit");
	assert.equal(largestOffer({ ...pivot, measures: [] }, cut, columns), null, "nothing to rank by");
});

// scale (round 24): A to Z on a pivot cut off at its limit reordered only the
// rows it had, so a run of labels was missing without a word.
test("sorting a cut-off pivot by its labels says only the rows shown were sorted", () => {
	const columns = [{ key: "a", label: "Restaurant" }];
	const pivot = { rows: ["a"], columns: [], measures: [{ function: "count", column: "" }], labelSort: "asc" };
	assert.equal(cutShortSortNote(pivot, { leaf: { rows: [], truncated: false } }, columns), null, "not cut off: nothing to say");
	assert.equal(cutShortSortNote({ ...pivot, labelSort: undefined }, { leaf: { rows: [], truncated: true } }, columns), null, "not sorted by label");
	const note = cutShortSortNote(pivot, { leaf: { rows: [], truncated: true } }, columns);
	assert.match(note.text, /^Sorted the rows shown\. The pivot is cut off/);
	assert.equal(note.action, "Show the 100 largest", "and offers the largest rows");
	assert.equal(cutShortSortNote({ ...pivot, columns: ["b"] }, { leaf: { rows: [], truncated: true } }, columns).action, undefined, "no offer with column fields");
});

// first-time (round 25): a month's % change against a partial first month
// (+645%) was marked only by italics. Such changes carry a * the banner
// explains, with Leave out partial periods offered beside it.
test("the banner explains the * on a change worked out from a partial period, and leaves partial periods out", () => {
	assert.equal(partialComparisonNote({ rows: ["d@month"] }, 2), " · * worked out from a partial period, not like for like");
	assert.equal(partialComparisonNote({ rows: ["d@month"] }, 0), "", "nothing marked, no note");
	assert.equal(partialComparisonNote({ rows: ["d@month"], wholePeriods: true }, 1), "", "partial periods already left out");
	const calls = setUp(undefined);
	registerActions({ refreshPivotPanel: () => calls.push(["refreshPivotPanel"]) });
	state.pivotDraft = { rows: ["a"], columns: ["b"], measures: [] };
	leaveOutPartialPeriods();
	assert.equal(state.pivot.wholePeriods, true);
	assert.equal(state.pivotDraft.wholePeriods, true, "the panel's box says so too");
	assert.equal(state.pivotResult, null);
	assert.ok(calls.some(([name]) => name === "loadPivot"), "the pivot runs again");
	assert.ok(calls.some(([name]) => name === "refreshPivotPanel"), "the open panel ticks its box");
	state.pivotDraft = null;
});

// scale (round 25): changing the data sheet emptied the pivot until the new one
// came; it now stays, marked out of date, as a spreadsheet keeps it.
test("a pivot kept after its rows changed says whether it is updating or waits for Update", () => {
	assert.equal(staleText(false, "building"), "");
	assert.match(staleText(true, "building"), /^Updating… showing the pivot from before the rows changed/);
	assert.match(staleText(true, "outdated"), /^Out of date: the search or filters changed; choose Update/);
	assert.match(staleText(true, "outdated", "built from view “A”, and Update will use view “B”"), /^Out of date: built from view “A”, and Update will use view “B” \(Alt\+F5\)/);
	assert.match(staleText(true, "cancelled"), /^Not updated \(cancelled\)/);
	assert.match(staleText(true, "Warehouse suspended"), /^Not updated \(Warehouse suspended\)/);
});

// first-time (round 26): "-3.2% U" read as a typo, with nothing saying what U means.
test("the banner explains F and U once they are shown", () => {
	assert.equal(markerLegend(3), " · F = better, U = worse");
	assert.equal(markerLegend(0), "");
	// firstrun (round 35): the letters are explained right above them, once for each value.
	const explain = marksExplained();
	const change = { function: "sum", column: "net", showAs: "percentDiffFromPreviousColumn" };
	const under = (measure) => { const cell = { dataset: {} }; explain(cell, measure); return cell.dataset.marks; };
	assert.deepEqual([under({ function: "sum", column: "net" }), under(change), under(change), under({ ...change, letters: false }), under({ ...change })], [undefined, "F = better, U = worse", undefined, undefined, "F = better, U = worse"]);
	// Whole periods have no partial steps, an empty list: only a partial one is passed over.
	const cell = { dataset: {} };
	const once = marksExplained();
	once(cell, change, ["month"], []);
	assert.equal(cell.dataset.marks, undefined);
	once(cell, change, [], undefined);
	assert.equal(cell.dataset.marks, "F = better, U = worse");
});

// a11y (round 27): sorting a pivot from its cell menu was silent.
test("a sorted pivot says its order in words", () => {
	const columns = [{ key: "region", label: "Region", type: "text" }, { key: "net", label: "Net sales", type: "currency" }];
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net" }], rowRule: { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 } };
	assert.equal(sortedText(pivot, columns), "Rows sorted by Net sales, largest to smallest");
	assert.equal(sortedText({ ...pivot, rowRule: null, labelSort: "asc" }, columns), "Rows sorted by Region, A to Z");
	assert.equal(sortedText({ ...pivot, rowRule: null }, columns), "Rows back in their own order");
});

test("money in the millions drops its cents only when left on Automatic", () => {
	const sum = { function: "sum", column: "net_sales", format: "automatic" };
	assert.equal(largeMoney(sum, "currency", [1250000.5, -3000000.25, 0, null]), true);
	assert.equal(largeMoney(sum, "currency", [1250000.5, 999.5]), false, "a small amount keeps every cent beside it");
	assert.equal(largeMoney(sum, "currency", []), false);
	assert.equal(largeMoney(sum, "number", [1250000.5]), false);
	assert.equal(largeMoney({ ...sum, format: "currency" }, "currency", [1250000.5]), false, "a format someone chose stays");
	assert.equal(largeMoney({ ...sum, decimals: 2 }, "currency", [1250000.5]), false, "so do decimals someone chose");
	// steward (round 36): a target on the subtotals alone gained ".00".
	const onSubtotals = { cells: new Map([["a", { target: null }]]), parentTotals: new Map([["West", { target: 6639000000000 }]]), rowTotals: new Map([["a", {}]]) };
	assert.deepEqual(amountsShown(onSubtotals, "target"), [6639000000000]);
	assert.deepEqual(amountsShown({ ...onSubtotals, cells: new Map([["a", { target: 12.5 }]]) }, "target"), [12.5], "cells decide when they have any");
});

test("a pivot that loses the columns in view starts at its first column", () => {
	assert.equal(keptAcross(1200, { before: 28, now: 6, room: 40 }), 0);
	assert.equal(keptAcross(30, { before: 28, now: 6, room: 40 }), 0, "two months of thirteen: the first is not left hidden");
	assert.equal(keptAcross(300, { before: 28, now: 26, room: 900 }), 300, "one month fewer keeps its place");
	assert.equal(keptAcross(300, { before: 6, now: 6, room: 200 }), 300);
});

// supply (round 30): after a filter or a new layout the pivot opened at row 68 or column FA.
test("a pivot of other rows or columns is another layout; a refresh, a value or a cell limit is not", () => {
	const pivot = { rows: ["region"], columns: ["month"], measures: [{ function: "count", column: "" }], rowRule: null };
	const same = (change, key) => layoutOf({ ...pivot, ...change }, key) === layoutOf(pivot);
	assert.ok(same({}));
	assert.ok(same({ measures: [{ function: "sum", column: "n" }], leafLimit: 5000 }));
	assert.ok(same({ rowRule: { measureIndex: 0, direction: "asc", limit: 0, operator: "" } }), "a plain sort is an order, told apart by rowOrderOf");
	for (const change of [{ columns: [] }, { rows: ["month"], columns: ["region"] }, { filters: [{ column: "region", operator: "equals", value: "West" }] }, { wholePeriods: true }, { latestPeriods: 2 }, { layout: "tabular" }, { rowRule: { measureIndex: 0, direction: "desc", limit: 10 } }]) {
		assert.ok(!same(change), JSON.stringify(change));
	}
	assert.ok(!same({}, "another search"), "nor over other rows");
});

// supply (round 30): the panel's Order kept the old direction after a sort from a heading.
test("a sort from a heading redraws the open panel with the new order", (t) => {
	const calls = setUp(undefined);
	registerActions({ refreshPivotPanel: () => calls.push(["refreshPivotPanel", state.pivotDraft?.rowRule?.direction]) });
	t.after(() => { state.pivotDraft = null; });
	state.pivotDraft = structuredClone(state.pivot);
	sortPivotRows(1);
	sortPivotRows(1);
	assert.deepEqual(calls.filter(([name]) => name === "refreshPivotPanel").map(([, direction]) => direction), ["desc", "asc"]);
});

// firstrun (round 31): sorted by a blank change, the rows were A to Z and said "largest".
test("a change from the column before does not sort by its first column or its total", () => {
	const change = { showAs: "percentDiffFromPreviousColumn" };
	assert.match(nothingToSort(change, -1), /no total/);
	assert.match(nothingToSort(change, 0), /first column/);
	assert.equal(nothingToSort(change, 1), "");
	assert.equal(nothingToSort({ showAs: "normal" }, -1), "");
	assert.match(nothingToSort({ showAs: "runningTotal" }, -1, { axis: "columns" }), /no total/);
	assert.equal(nothingToSort({ showAs: "runningTotal" }, -1, { axis: "rows" }), "");
});
