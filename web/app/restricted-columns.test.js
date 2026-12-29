import test from "node:test";
import assert from "node:assert/strict";
import { derivedFromRestricted, derivedNote, offeredColumns, restrictAcross, restrictedFormulaNote, takeOutLabel, restrictedKeys, restrictedReached, schedulesSending, withoutColumns, withRestrictedNamed, searchScopeWithout, sharedRestrictions, withSharedRestrictions, filesHolding, filesHoldingText } from "./restricted-columns.js";

const columns = [
	{ key: "name", label: "Name", type: "text" },
	{ key: "dept", label: "Department", type: "text" },
	{ key: "pay", label: "Pay", type: "currency" },
	{ key: "band", label: "Pay band", type: "text" },
];

test("lists offer every column but the restricted ones", () => {
	assert.deepEqual(offeredColumns(columns, { restricted: ["pay"] }).map((column) => column.key), ["name", "dept", "band"]);
	assert.equal(offeredColumns(columns, { hidden: ["pay"] }), columns, "a hidden column is still offered");
	assert.deepEqual([...restrictedKeys({})], []);
});

test("calculated columns built from a restricted column are named, through others too", () => {
	const calculated = [
		{ key: "calc:ratio", label: "Compa-ratio", dependencies: ["pay", "dept"] },
		{ key: "calc:flag", label: "Above range", dependencies: ["calc:ratio"] },
		{ key: "calc:loop", label: "Loop", dependencies: ["calc:loop2"] },
		{ key: "calc:loop2", label: "Loop 2", dependencies: ["calc:loop"] },
		{ key: "calc:upper", label: "Upper name", dependencies: ["name"] },
	];
	const derived = derivedFromRestricted(calculated, { restricted: ["pay"] });
	assert.deepEqual(derived.map((column) => column.label), ["Compa-ratio", "Above range"]);
	assert.equal(derivedNote(derived), "Compa-ratio and Above range are built from a restricted column.");
	assert.equal(derivedNote(derived.slice(0, 1)), "Compa-ratio is built from a restricted column.");
	assert.equal(derivedNote([]), "");
	assert.deepEqual(derivedFromRestricted(calculated, {}), []);
});

test("a formula reading a restricted column, directly or through another, is pointed out", () => {
	const calculated = [{ key: "calc:ratio", dependencies: ["pay", "dept"] }, { key: "calc:loop", dependencies: ["calc:loop"] }];
	const layout = { restricted: ["pay"] };
	assert.deepEqual(restrictedReached(["pay"], calculated, layout), ["pay"], "=[Pay]*1");
	assert.deepEqual(restrictedReached(["calc:ratio"], calculated, layout), ["pay"], "through a compa-ratio");
	assert.deepEqual(restrictedReached(["dept", "calc:loop"], calculated, layout), [], "none, and a loop ends");
	assert.deepEqual(restrictedReached(["pay"], calculated, {}), [], "nothing is restricted");
	assert.match(restrictedFormulaNote(["Pay"]), /^Uses Pay, a restricted column: this column would show a result worked out from it, .*not its own values/);
	assert.match(restrictedFormulaNote(["Pay", "Bonus"]), /^Uses Pay and Bonus, restricted columns: .* from them/);
	assert.match(restrictedFormulaNote(["Pay"], "own"), /gives back its own values/);
	assert.match(restrictedFormulaNote(["Pay"], "near"), /its own values can be worked back/);
	assert.match(restrictedFormulaNote(["Pay"], "some"), /in some rows this column can show its own values exactly/);
	assert.equal(restrictedFormulaNote([]), "");
});

test("restricting a column takes it out of the search", () => {
	const options = { textTypes: new Set(["text"]), limit: 8 };
	assert.deepEqual(searchScopeWithout(["band", "name"], columns, "band", options), ["name"], "a chosen scope drops it");
	assert.deepEqual(searchScopeWithout([], columns, "band", options), ["name", "dept"], "the table's own search becomes its other text columns");
	assert.deepEqual(searchScopeWithout([], columns, "pay", options), ["name", "dept", "band"], "a number column: the search still names its columns, so a table searching every column cannot match pay");
	assert.deepEqual(searchScopeWithout(["pay"], columns, "pay", options), ["name", "dept", "band"], "a search of only the restricted column becomes the other text columns, not the table's own");
	assert.deepEqual(searchScopeWithout([], columns, "dept", { ...options, restricted: new Set(["band"]) }), ["name"], "columns restricted before stay out");
	assert.deepEqual(searchScopeWithout([], columns, "name", { ...options, restricted: new Set(["dept", "band"]) }), ["pay"], "its last text column: the others are searched, not the table's own search, which could match it");
});

test("a restriction covers every sheet of the same table", () => {
	const table = (id, source, restricted) => ({ type: "connectedTable", id, source, runtime: { page: {} }, columnLayout: { order: ["name", "pay"], hidden: [], pinned: [], widths: {}, ...(restricted ? { restricted } : {}) } });
	const here = table("a", "HR.STAFF", ["pay"]);
	const other = table("b", "HR.STAFF");
	const pivot = table("c", "HR.STAFF");
	const elsewhere = table("d", "SALES.ORDERS");
	const worksheets = [{ objects: [here] }, { objects: [other, { type: "chart" }] }, { objects: [pivot] }, { objects: [elsewhere] }];

	assert.deepEqual([...sharedRestrictions(worksheets, "HR.STAFF", other)], ["pay"], "restricted on another sheet of the table");
	assert.deepEqual([...sharedRestrictions(worksheets, "HR.STAFF", here)], [], "not counting the sheet asking");
	assert.deepEqual([...sharedRestrictions(worksheets, "")], [], "a sheet with no table yet");

	assert.deepEqual(withSharedRestrictions(other.columnLayout, ["pay"]), { ...other.columnLayout, hidden: ["pay"], restricted: ["pay"] });
	assert.equal(withSharedRestrictions(here.columnLayout, ["pay"]), null, "already restricted");

	restrictAcross(worksheets, "HR.STAFF", "pay", true, here);
	assert.deepEqual(other.columnLayout.restricted, ["pay"]);
	assert.deepEqual(pivot.columnLayout.hidden, ["pay"]);
	assert.equal(other.runtime, null, "its pages held the column, so they are read again");
	assert.equal(elsewhere.columnLayout.restricted, undefined, "another table is left alone");
	assert.deepEqual(here.runtime, { page: {} }, "the sheet restricting it is handled by itself");

	restrictAcross(worksheets, "HR.STAFF", "pay", false, here);
	assert.equal(other.columnLayout.restricted, undefined, "lifted everywhere");
	assert.deepEqual(other.columnLayout.hidden, ["pay"], "and stays hidden until shown");
});

test("schedules that still send a column restricted later are found, views and pivots apart", () => {
	const view = { id: "a", name: "Leaders", request: { source: "DB.HR", columns: ["name", "pay", "dept"], sort: "pay", direction: "desc" } };
	const other = { id: "b", name: "Other table", request: { source: "DB.OTHER", columns: ["pay"] } };
	const pack = { id: "c", name: "Pack", request: { source: "DB.HR", columns: ["name"] }, sheets: [{ name: "Pay mix", request: { pivot: { source: "DB.HR", rows: ["dept"], columns: [], measures: [{ column: "pay", function: "sum" }] } } }] };
	const dated = { id: "d", name: "By month", request: { pivot: { source: "DB.HR", rows: ["hired@month"], columns: [], measures: [{ function: "count" }] } } };
	const parts = schedulesSending([view, other, pack, dated], "DB.HR", ["pay"]);
	assert.deepEqual(parts.map((part) => [part.schedule.id, part.sheet, part.pivot, part.name]), [["a", null, false, "Leaders"], ["c", 0, true, "Pay mix"]]);
	assert.deepEqual(schedulesSending([dated], "DB.HR", ["hired"]).length, 1, "a date grouped by month is its column");
	const taken = withoutColumns(view.request, ["pay"]);
	assert.deepEqual(taken.columns, ["name", "dept"]);
	assert.equal(taken.sort, undefined, "a sort by it goes too");
	assert.deepEqual(view.request.columns, ["name", "pay", "dept"], "the schedule's own request is left as it was");
});

// steward (round 25): a column taken out of a schedule is named among the restricted columns its file leaves out.
test("a column taken out of a schedule is named as restricted", () => {
	const request = { columns: ["region"], restrictedLeftOut: 1, restrictedColumns: ["bonus"] };
	assert.deepEqual(withRestrictedNamed(request, "pay"), { columns: ["region"], restrictedLeftOut: 2, restrictedColumns: ["bonus", "pay"] });
	assert.equal(withRestrictedNamed(request, "bonus"), request, "named once");
	assert.deepEqual(withRestrictedNamed({ columns: [] }, "pay"), { columns: [], restrictedLeftOut: 1, restrictedColumns: ["pay"] });
});

test("the Restrict dialog's tick box names the columns built from it that go too", () => {
	assert.equal(takeOutLabel(["Daily"]), "Take it out of Daily too, from the next run");
	assert.equal(takeOutLabel(["Daily"], ["Share"]), "Take it, and Share, which is built from it, out of Daily too, from the next run");
	assert.equal(takeOutLabel(["Daily", "Weekly"], ["Share", "Band"]), "Take it, and Share and Band, which are built from it, out of 2 scheduled exports too, from the next run");
	assert.equal(takeOutLabel(["Pack"], ["Band"], "Pay"), "Take Band, built from Pay, out of Pack too, from the next run", "one that never had Pay itself");
	assert.equal(takeOutLabel(["Daily"], ["A", "B", "C", "D"]), "Take it, and the 4 columns built from it, out of Daily too, from the next run");
});

// steward (round 31): a pivot's divisor and a compared table's value were missed.
test("a schedule sending a column as a divisor or from a compared table is found", () => {
	const compared = { pivot: { source: "OTHER", rows: ["region"], measures: [{ function: "count" }] }, pivotOptions: { compare: { source: "PAY", rows: ["region"], measures: [{ function: "sum", column: "pay" }] } } };
	const ratio = { pivot: { source: "PAY", rows: ["region"], measures: [{ function: "ratio", column: "sales", denominator: "pay" }] } };
	const filtered = { pivot: { source: "PAY", rows: ["region"], measures: [{ function: "count" }], filters: [{ column: "pay" }] } };
	assert.deepEqual(schedulesSending([compared, ratio, filtered].map((request, index) => ({ name: `S${index}`, request })), "PAY", ["pay"]).map((part) => part.name), ["S0", "S1"]);
});

// steward (round 33): an unsorted view was said to have lost its sort.
test("a view with no sort has none to lose, and a pivot's count of rows stays", async () => {
	const taken = withoutColumns({ columns: ["name", "copy"], sort: "", thenBy: [] }, ["", "copy"]);
	assert.deepEqual(taken.takenOut, { columns: ["copy"], order: "" });
	assert.equal(withoutColumns({ columns: ["name", "copy"], sort: "copy" }, ["", "copy"]).takenOut.order, "sort");
	const { withoutPivotFields } = await import("./pivot-restricted.js");
	const pivot = withoutPivotFields({ pivot: { source: "T", rows: ["name"], columns: [], measures: [{ function: "count", column: "" }, { function: "sum", column: "copy" }] } }, "T", ["", "copy"]);
	assert.deepEqual(pivot.pivot.measures, [{ function: "count", column: "" }]);
});

test("the files a schedule already wrote with a column are counted from its runs", () => {
	const run = (columns, file = "a.csv") => ({ file, columns });
	const daily = { name: "Daily", request: { source: "T" }, runs: [run(["Name", "Pay"]), run(["Name", "Sum of Pay"]), run(["Name", "Pay band"]), run(["Pay"], "")] };
	const pack = { name: "Pack", request: { source: "U" }, sheets: [{ request: { pivot: { source: "T", measures: [{ function: "sum", column: "pay" }] }, pivotOptions: { values: [{ name: "Cost", measure: 0 }] } } }], runs: [{ file: "p.xlsx", sheets: [{ columns: ["Name", "Cost"] }] }] };
	const other = { name: "Other", request: { source: "U" }, runs: [run(["Pay"])] };
	const found = filesHolding([daily, pack, other], "T", ["pay"], ["Pay"]);
	assert.deepEqual(found, [{ name: "Daily", files: 2 }, { name: "Pack", files: 1 }]);
	assert.equal(filesHoldingText(found.slice(0, 1)), "2 earlier files of the schedule Daily still have it: restricting changes no file already written.");
	assert.equal(filesHoldingText(found.slice(1)), "1 earlier file of the schedule Pack still has it: restricting changes no file already written.");
	assert.equal(filesHoldingText([]), "");
});

test("a schedule's first sheet is named by its own name, not the schedule's", async () => {
	// hr (round 34): "Leave the sheet Pay pack out of Pay pack".
	const { schedulesUsing } = await import("./restricted-columns.js");
	const request = { source: "T", columns: ["pay"] };
	const parts = schedulesUsing([{ name: "Pay pack", sheet: "Pivot", request, sheets: [{ name: "Leaders", request }] }, { name: "Old", request }], "T", ["pay"]);
	assert.deepEqual(parts.map((part) => [part.sheet, part.name]), [[null, "Pivot"], [0, "Leaders"], [null, "Old"]]);
});
