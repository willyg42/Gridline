import test from "node:test";
import assert from "node:assert/strict";
import { describeRun, questionFor, runFacts, runHistoryLimit, runKey, withRows, withRun } from "./run-history-model.js";

const view = (over = {}) => ({ sort: "", direction: "asc", thenBy: [], search: "", searchColumns: [], filters: [], ...over });
const run = (over = {}) => ({ kind: "rows", definition: view(), at: "2026-12-22T10:15:30Z", elapsedMs: 120, queryId: "q1", ...over });
const label = (key) => ({ net_sales: "Net sales", region: "Region", status: "Status" }[key] || key);
const column = (key) => ({ key, label: label(key), type: "text" });

test("a new view goes on top, and the list keeps the newest fifty", () => {
	let list = [];
	for (let index = 0; index < runHistoryLimit + 5; index += 1) list = withRun(list, run({ definition: view({ search: `s${index}` }) }));
	assert.equal(list.length, runHistoryLimit);
	assert.equal(list[0].definition.search, `s${runHistoryLimit + 4}`);
});

test("running the same view again updates the top entry and counts it", () => {
	let list = withRun([], run({ rows: 500 }));
	list = withRun(list, run({ at: "2026-12-22T10:20:00Z", elapsedMs: 80, queryId: "q2" }));
	assert.equal(list.length, 1);
	assert.deepEqual([list[0].queryId, list[0].elapsedMs, list[0].repeats, list[0].rows], ["q2", 80, 2, 500], "the count is kept until a new one is known");
	list = withRun(list, run({ definition: view({ sort: "net_sales" }) }));
	assert.equal(list.length, 2, "a different view is a new entry");
	assert.notEqual(runKey(list[0]), runKey(list[1]));
});

test("the row count is added to the latest run only while it is still the view shown", () => {
	const list = withRun([], run());
	const key = runKey(list[0]);
	assert.equal(withRows(list, key, 1234)[0].rows, 1234);
	assert.equal(withRows(list, "other", 1234), list, "a count for another view changes nothing");
	assert.deepEqual(withRows([], key, 1), [], "an empty history stays empty");
});

test("a run is named like the chips: sort, filters and search, or all rows", () => {
	assert.equal(describeRun(run(), label, column), "All rows");
	const named = describeRun(run({ definition: view({ sort: "net_sales", direction: "desc", filters: [{ column: "region", operator: "equals", value: "Central" }], search: "late" }) }), label, column);
	assert.equal(named, 'Sorted by Net sales ↓ · Region Equals Central · Search "late"');
	const pivot = describeRun(run({ kind: "pivot", pivot: { rows: ["region"], columns: ["status"], measures: [{}, {}], filters: [{ column: "status", operator: "equals", value: "Open" }] } }), label, column);
	assert.equal(pivot, "Pivot by Region across Status · 2 values · Status Equals Open");
});

test("the facts say when, how long or from the cache, how many and how often", () => {
	const facts = runFacts(run({ rows: 1248395172, repeats: 3 }));
	assert.match(facts[0], /^\d\d:\d\d:\d\d$/);
	assert.deepEqual(facts.slice(1), ["120 ms", "1,248,395,172 rows", "run 3 times"]);
	assert.deepEqual(runFacts(run({ cached: true, kind: "pivot", rows: 14 })).slice(1), ["from the page cache", "14 leaf cells"]);
	assert.deepEqual(runFacts(run({ repeats: 1 }), (ms) => `${ms / 1000} credits`).slice(1), ["120 ms", "≈0.12 credits"], "with the warehouse size known, an estimate of its credits");
	assert.deepEqual(runFacts(run({ cached: true }), () => "1 credits").slice(1), ["from the page cache"], "an answer from the cache cost nothing");
});

test("warehouse questions are named, and unique rows read as such", () => {
	assert.equal(questionFor("/api/v1/column-statistics"), "Column statistics");
	assert.equal(questionFor("/api/v1/query-sessions/abc/totals"), "Whole-column total");
	assert.equal(questionFor("/api/v1/matching-count"), "Count of matching rows");
	assert.equal(questionFor("/api/v1/count?source=X"), "Count of all rows");
	assert.equal(questionFor("/api/v1/query-sessions/abc/pages?row=1"), "", "reading rows is a view, not a question");
	assert.equal(questionFor("/api/v1/pivot"), "", "a pivot is a view");
	assert.equal(describeRun(run({ definition: view({ unique: true, sort: "GRIDLINE_ROWS", direction: "desc" }) }), label, column), "Unique rows · sorted by Rows ↓");
	assert.equal(describeRun(run({ kind: "question", question: "Whole-column total", definition: view({ filters: [{ column: "region", operator: "equals", value: "Central" }] }) }), label, column), "Whole-column total · Region Equals Central");
	assert.notEqual(runKey(run({ kind: "question", question: "Lookup" })), runKey(run({ kind: "question", question: "Find" })));
});

test("the workbook's history lists every worksheet's runs together, newest first, each with its worksheet", async () => {
	const { workbookRuns } = await import("./run-history-model.js");
	const histories = new Map([
		["t1", [{ kind: "question", question: "Whole-column total", at: "2026-12-23T10:05:00Z", queryId: "q2" }, { kind: "rows", at: "2026-12-23T10:00:00Z", queryId: "q1" }]],
		["t2", [{ kind: "pivot", at: "2026-12-23T10:03:00Z", queryId: "q3" }]],
		["gone", [{ kind: "rows", at: "2026-12-23T11:00:00Z" }]],
	]);
	const runs = workbookRuns(histories, [{ name: "Worksheet 1", tableId: "t1" }, { name: "Pivot", tableId: "t2" }]);
	assert.deepEqual(runs.map((run) => [run.sheetName, run.queryId]), [["Worksheet 1", "q2"], ["Pivot", "q3"], ["Worksheet 1", "q1"]], "a table no worksheet holds is left out");
	assert.equal(runs[1].tableId, "t2");
	assert.deepEqual(workbookRuns(new Map(), []), []);
});

test("a failed read is its own entry and says why", () => {
	let list = withRun([], run({ rows: 500 }));
	list = withRun(list, run({ failed: "Warehouse DEMO_WH is suspended", elapsedMs: undefined, queryId: "" }));
	assert.equal(list.length, 2, "a failure does not count as a repeat of the view that worked");
	assert.deepEqual(runFacts(list[0]).slice(1), ["Failed: Warehouse DEMO_WH is suspended"]);
	list = withRun(list, run({ queryId: "q3" }));
	assert.equal(list.length, 3, "the view working again is a new entry, not the failure's repeat");
	assert.equal(list[0].failed, undefined);
});
