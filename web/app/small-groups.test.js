import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, { pivotRequest }, { aggregateKey, buildPivotMatrix, buildTimeSeries, isHidden, showAsFraction, varianceOf }, { cleanHideBelow, hiddenAt, hiddenGroupsText, hiddenTitle, registerHideSmall, smallGroupsOffer }, { otherValues }, { blendResults, otherKey, withTotalsOf }, { parentRequests }] = await loadBrowserModules(["./state.js", "./pivot-panel.js", "./globals.js", "./small-groups.js", "./pivot-other.js", "./pivot-blend-model.js", "./pivot-parents.js"]);

const pay = { function: "sum", column: "pay" };
const key = aggregateKey(pay);
const part = (rows) => ({ columns: [{ key, type: "number" }], rows });
const result = {
	rows: ["dept"], columns: ["grade"],
	leaf: part([
		{ dept: "HR", grade: "A", [key]: "<5" }, { dept: "HR", grade: "B", [key]: "hidden" }, { dept: "HR", grade: "C", [key]: 300 },
		{ dept: "IT", grade: "A", [key]: "hidden" }, { dept: "IT", grade: "B", [key]: "hidden" }, { dept: "IT", grade: "C", [key]: 500 },
	]),
	rowTotals: part([{ dept: "HR", [key]: 900 }, { dept: "IT", [key]: 1100 }]),
	columnTotals: part([{ grade: "A", [key]: 700 }, { grade: "B", [key]: 500 }, { grade: "C", [key]: 800 }]),
	grandTotal: part([{ [key]: 2000 }]),
};
const matrix = (measure) => buildPivotMatrix(result, { rows: ["dept"], columns: ["grade"], measures: [measure] });

test("a mark is a hidden value, and no number, blank or other text is", () => {
	for (const mark of ["<5", "<10", "hidden"]) assert.equal(isHidden(mark), true);
	for (const value of [5, 0, null, "", "5", "<", "Hidden"]) assert.equal(isHidden(value), false);
});

test("whatever is worked out from a hidden value is hidden, not zero, blank or a guess", () => {
	const built = matrix(pay);
	const [hr] = built.rows;
	const at = (label) => built.columns.find((column) => column.label === label).key;
	assert.equal(built.shownValue({ ...pay, showAs: "percentOfRow" }, hr.key, at("A")), "<5");
	assert.equal(built.shownValue({ ...pay, showAs: "percentOfRow" }, hr.key, at("C")), 300 / 900);
	assert.equal(showAsFraction("percentOfRow", 300, { row: "hidden" }), "hidden", "a share of a hidden total would give the total");
	assert.deepEqual(varianceOf("diffFromPreviousColumn", 300, "hidden"), { amount: "hidden", hidden: true, favourable: null, flagged: false });
	assert.equal(varianceOf("percentDiffFromPreviousColumn", "<5", 300).amount, "<5");
	const other = otherValues({ measures: [pay], keyOf: aggregateKey, grand: { [key]: 2000 }, columnTotals: new Map([["a", { [key]: 700 }]]), columns: [{ key: "a" }], shown: [{ [key]: 900 }], shownCells: () => [{ [key]: "<5" }] });
	assert.equal(other.total[key], 1100);
	assert.equal(other.byColumn.get("a")[key], "hidden", "the rest of a column less a hidden cell would give the cell");
});

test("ranks count the groups shown alone", () => {
	const built = matrix(pay);
	const [hr, it] = built.rows;
	const c = built.columns.find((column) => column.label === "C").key;
	const a = built.columns.find((column) => column.label === "A").key;
	const rank = { ...pay, showAs: "rankLargest" };
	assert.equal(built.shownValue(rank, hr.key, c), 2);
	assert.equal(built.shownValue(rank, it.key, c), 1);
	assert.equal(built.shownValue(rank, it.key, a), "hidden");
});

test("running totals, averages and last year's values over a hidden period are hidden", () => {
	const months = ["2025-01-01", "2025-02-01", "2025-03-01"].map((month, index) => ({ month, [key]: index === 1 ? "<5" : 100 }));
	const built = buildPivotMatrix({ rows: ["d@month"], columns: [], leaf: part(months.map((row) => ({ "d@month": row.month, [key]: row[key] }))), rowTotals: part(months.map((row) => ({ "d@month": row.month, [key]: row[key] }))), columnTotals: part([]), grandTotal: part([{ [key]: "hidden" }]) }, { rows: ["d@month"], columns: [], measures: [pay] });
	const series = buildTimeSeries(built);
	const shown = (kind) => built.rows.map((node) => series.compute(kind, node, built.columns[0], key)?.value);
	assert.equal(shown("yearToDate")[0], 100);
	assert.ok(shown("yearToDate").slice(1).every(isHidden), "January to March less January would give February");
	assert.ok(isHidden(shown("runningTotal")[2]));
});

test("a compared table's marks stay marks through the totals its cells make", () => {
	const target = { function: "sum", column: "target" };
	const theirs = aggregateKey(target);
	const other = { rows: ["d"], columns: [], leaf: { columns: [{ key: theirs }], rows: [{ d: "HR", [theirs]: "<5" }, { d: "IT", [theirs]: 7 }] }, rowTotals: { columns: [{ key: theirs }], rows: [{ d: "HR", [theirs]: "<5" }, { d: "IT", [theirs]: 7 }] }, columnTotals: { columns: [], rows: [] }, grandTotal: { columns: [{ key: theirs }], rows: [{ [theirs]: 10 }] } };
	const own = { rows: ["dept"], columns: [], leaf: part([{ dept: "HR", [key]: 1 }]), rowTotals: part([{ dept: "HR", [key]: 1 }]), columnTotals: part([]), grandTotal: part([{ [key]: 1 }]) };
	const blended = blendResults(own, other, [{ field: "dept", other: "d" }], 1, { ownRowsOnly: true });
	assert.equal(blended.leaf.rows[0][otherKey(theirs)], "<5");
	assert.equal(blended.grandTotal.rows[0][otherKey(theirs)], "hidden");
	assert.equal(withTotalsOf(blended, blended).grandTotal.rows[0][otherKey(theirs)], "hidden");
});

test("every read of a pivot that hides small groups names the whole pivot", (t) => {
	const before = { pivot: state.pivot, source: state.source };
	t.after(() => Object.assign(state, before));
	state.source = "S";
	state.pivot = { rows: ["region", "dept"], columns: ["year", "grade"], hideBelow: 5, measures: [{ ...pay, showAs: "percentOfParentColumn" }] };
	const request = pivotRequest({ search: "", searchColumns: [], filters: [] });
	assert.deepEqual(request.hideSmall, { below: 5, rows: ["region", "dept"], columns: ["year", "grade"] });
	const { columns } = parentRequests(request, state.pivot);
	assert.deepEqual(columns.columns, ["year"]);
	assert.deepEqual(columns.hideSmall, request.hideSmall, "a total of some of its fields hides what the pivot does");
	delete state.pivot.hideBelow;
	assert.equal("hideSmall" in pivotRequest({ search: "", searchColumns: [], filters: [] }), false, "off unless asked");
});

test("the banner says the rule and what it hid, and each mark says what it is", () => {
	assert.equal(hiddenGroupsText({ below: 5, small: 3, also: 1 }), 'groups of fewer than 5 rows are hidden: 3 values show <5, and 1 more shows "hidden", as it would give a small group away');
	assert.equal(hiddenGroupsText({ below: 5, small: 0, also: 0 }), "groups of fewer than 5 rows are hidden: there are none");
	assert.equal(hiddenGroupsText(null), "");
	assert.match(hiddenTitle("<10"), /fewer than 10 rows/);
	assert.match(hiddenTitle("hidden"), /would give a small group away/);
});

test("the rows behind a hidden figure are said to be", () => {
	const built = matrix(pay);
	const step = (dimension, value) => ({ dimension, value });
	assert.equal(hiddenAt(built, [step("dept", "HR"), step("grade", "A")]), "<5");
	assert.equal(hiddenAt(built, [step("dept", "HR"), step("grade", "C")]), "");
	assert.equal(hiddenAt(built, [step("dept", "HR")]), "");
	assert.equal(hiddenAt(built, []), "");
});

test("hiding is offered where a figure may be one person's, in one sentence, and never when it is on", () => {
	assert.equal(smallGroupsOffer({ pivot: {} }), "");
	assert.match(smallGroupsOffer({ pivot: {}, small: 2 }), /^2 figures here are worked out from fewer than 5 rows/);
	assert.match(smallGroupsOffer({ pivot: {}, restricted: true }), /restricted column/);
	assert.equal(smallGroupsOffer({ pivot: { hideBelow: 5 }, restricted: true, small: 2 }), "");
});

test("the number alone turns nothing on, and unticking turns it off", () => {
	const control = (values) => { const heard = {}; return { ...values, addEventListener: (name, act) => { heard[name] = act; }, fire: (name) => heard[name]() }; };
	const [box, input, draft] = [control({ checked: false }), control({ value: "5" }), {}];
	let changes = 0;
	registerHideSmall(box, input, () => draft, () => { changes += 1; });
	input.value = "1";
	input.fire("change");
	assert.deepEqual([input.value, draft.hideBelow, changes], ["5", undefined, 0]);
	box.checked = true;
	box.fire("change");
	input.value = "10";
	input.fire("change");
	assert.deepEqual([draft.hideBelow, changes], [10, 2]);
	box.checked = false;
	box.fire("change");
	assert.equal("hideBelow" in draft, false);
	assert.equal(cleanHideBelow("5000"), 1000);
});

test("groups can be sized by the different values of a column, sent with the pivot", (t) => {
	const before = { pivot: state.pivot, source: state.source };
	t.after(() => Object.assign(state, before));
	state.source = "S";
	state.pivot = { rows: ["region"], columns: [], hideBelow: 5, hideOf: "employee_id", measures: [pay] };
	assert.deepEqual(pivotRequest({ search: "", searchColumns: [], filters: [] }).hideSmall, { below: 5, of: "employee_id", rows: ["region"], columns: [] });
	assert.equal(hiddenGroupsText({ below: 5, small: 0, also: 0 }, "", "Employee ID"), "groups of fewer than 5 different values of Employee ID are hidden: there are none");
	assert.equal(hiddenTitle("<5", 5, "Employee ID"), "Hidden: worked out from fewer than 5 different values of Employee ID");
});
