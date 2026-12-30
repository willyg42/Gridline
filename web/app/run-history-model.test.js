import test from "node:test";
import assert from "node:assert/strict";
import { describeRun, keptRun, keptRuns, onlyChanges, questionFor, runFacts, runHistoryLimit, runKey, withRows, withRun } from "./run-history-model.js";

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
	assert.equal(pivot, "Pivot by Region across Status · 2 values · 500-cell limit · Status Equals Open");
});

test("the facts say when, how long or from the cache, how many and how often", () => {
	const facts = runFacts(run({ rows: 1248395172, repeats: 3 }));
	assert.match(facts[0], /^\d\d:\d\d:\d\d$/);
	assert.deepEqual(facts.slice(1), ["120 ms", "1,248,395,172 rows", "run 3 times"]);
	assert.deepEqual(runFacts(run({ cached: true, kind: "pivot", rows: 14 })).slice(1), ["from the cache, no query", "14 pivot cells"]);
	assert.deepEqual(runFacts(run({ cached: true, kind: "pivot", rows: 1 })).slice(1), ["from the cache, no query", "1 pivot cell"], "one cell is singular");
	assert.deepEqual(runFacts(run({ repeats: 1 }), (ms, words) => `${words} ${ms / 1000} credits`).slice(1), ["120 ms", "about 0.12 credits"], "with the warehouse size known, an estimate of its credits");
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

test("scheduled exports of a table are listed with their runs, newest first", async () => {
	const { byTime, describeRun, runFacts, scheduledRuns } = await import("./run-history-model.js");
	const schedules = [
		{ name: "Monday pack", request: { pivot: { source: "sales" } }, runs: [{ at: "2026-12-21T07:30:00Z", durationMs: 2400, outcome: "Written, 2 sheets", rows: 92, queryId: "q2, q3", emailed: "Emailed to rvp@example.com" }] },
		{ name: "Daily orders", request: { source: "sales" }, runs: [{ at: "2026-12-22T07:30:00Z", durationMs: 800, outcome: "Failed: sheet Orders could not start; see the run log", rows: 0 }] },
		{ name: "Other table", request: { source: "orders" }, runs: [{ at: "2026-12-23T07:30:00Z", outcome: "Written", rows: 5 }] },
	];
	const runs = byTime([...scheduledRuns(schedules, ["sales", ""]), { kind: "rows", at: "2026-12-21T09:00:00Z" }]);
	assert.deepEqual(runs.map((run) => run.name || run.kind), ["Daily orders", "rows", "Monday pack"], "only this table's schedules, merged by time");
	assert.equal(describeRun(runs[2], (key) => key), 'Scheduled export "Monday pack"');
	assert.equal(runs[2].queryId, "q2, q3");
	const facts = runFacts(runs[2], (ms, words) => `${words} 0.01 credits`);
	assert.ok(/^Dec 21 /.test(facts[0]), `a scheduled run gives its date: ${facts[0]}`);
	assert.deepEqual(facts.slice(1), ["2,400 ms", "at most 0.01 credits", "File saved, 2 sheets", "92 rows", "Emailed to rvp@example.com"], "its time includes writing the file: the estimate is an upper bound; whom it was emailed to");
	assert.equal(runs[0].failed, "sheet Orders could not start; see the run log");
	assert.equal(runs[0].rows, undefined, "a failed run gives no row count");
	assert.deepEqual(scheduledRuns(undefined, ["sales"]), []);
});

test("a count says where it came from instead of a warehouse time", () => {
	const count = (over) => runFacts(run({ kind: "question", question: "Count of all rows", elapsedMs: 0, queryId: "", ...over }), () => "about 0.0001 credits");
	assert.ok(count({ basis: "metadata" }).includes("from table metadata, no query"));
	assert.ok(!count({ basis: "metadata" }).some((fact) => / ms$|credits/.test(fact)), "no time or credits for a read of metadata");
	assert.ok(count({ basis: "earlier", queryId: "q9" }).includes("counted earlier this session"));
	assert.ok(count({ basis: "background", countedAt: "2026-12-22T10:02:00Z" }).some((fact) => /^background count, finished /.test(fact)));
	assert.ok(count({ basis: "query", elapsedMs: 840, queryId: "q2" }).includes("840 ms"), "a counting query has its own time");
});

test("the whole table's count is not named with the worksheet's filters", async () => {
	const { describeRun } = await import("./run-history-model.js");
	const run = { kind: "question", question: "Count of all rows", definition: { filters: [{ column: "status", operator: "in", values: ["Watch"] }], search: "west" } };
	assert.equal(describeRun(run, (key) => key), "Count of all rows");
});

test("a deleted schedule's runs are listed by its name", async () => {
	const { scheduledRuns } = await import("./run-history-model.js");
	const runs = scheduledRuns([{ name: "Monday pack (deleted)", request: { pivot: { source: "DEMO.T" } }, runs: [{ at: "2026-12-21T07:00:00Z", durationMs: 7700, rows: 26, queryId: "q1", outcome: "Written" }] }], ["DEMO.T"]);
	assert.equal(runs.length, 1);
	assert.equal(runs[0].name, "Monday pack (deleted)");
	assert.equal(runs[0].queryId, "q1");
});

test("a schedule's runs say whether someone pressed Run now, who set it up, and the file written", async () => {
	const { describeRun, runFacts, scheduledRuns } = await import("./run-history-model.js");
	const schedule = { name: "Monday pack", connection: "ACME as ANA", request: { source: "sales" }, runs: [
		{ at: "2026-12-22T09:12:00Z", durationMs: 900, outcome: "Written", rows: 6, runNow: true, file: "Monday pack 2026-12-22 0912.csv" },
		{ at: "2026-12-21T07:00:00Z", durationMs: 900, outcome: "Written", rows: 6, file: "Monday pack 2026-12-21 0700.csv" },
	] };
	const [pressed, timed] = scheduledRuns([schedule], ["sales"]);
	assert.equal(describeRun(pressed, (key) => key), 'Run now "Monday pack" by ANA');
	assert.equal(describeRun(timed, (key) => key), 'Scheduled export "Monday pack" by ANA');
	assert.ok(runFacts(timed, () => "").includes("Monday pack 2026-12-21 0700.csv"));
	const demo = scheduledRuns([{ ...schedule, connection: "demo data" }], ["sales"])[1];
	assert.equal(describeRun(demo, (key) => key), 'Scheduled export "Monday pack"', "no user on the demo");
});

test("one row is one row", () => {
	const at = new Date(2026, 11, 25, 7, 0).toISOString();
	assert.ok(runFacts({ kind: "view", at, rows: 1 }).includes("1 row"));
	assert.ok(runFacts({ kind: "view", at, rows: 2 }).includes("2 rows"));
});

test("a pivot stopped by Cancel is listed as cancelled, apart from the build that finished", () => {
	const pivot = { kind: "pivot", definition: view(), pivot: { rows: ["region"], columns: [], measures: [{ function: "sum", column: "net_sales" }] } };
	let list = withRun([], { ...pivot, at: "2026-12-22T10:00:00Z", cancelled: true, queryId: "" });
	assert.deepEqual(runFacts(list[0], () => "").slice(1), ["Cancelled before it finished"]);
	list = withRun(list, { ...pivot, at: "2026-12-22T10:01:00Z", elapsedMs: 900, queryId: "q1" });
	assert.equal(list.length, 2, "building it again is a run of its own");
});

test("a file made in the browser is listed by what it held and its name, each on its own", () => {
	const first = { kind: "export", text: "Exported 3 typed cells as CSV", file: "Sheet edits.csv", definition: {}, at: "2026-12-25T10:00:00.000Z" };
	const second = { ...first, at: "2026-12-25T10:05:00.000Z" };
	assert.equal(describeRun(first, (key) => key), "Exported 3 typed cells as CSV");
	assert.ok(runFacts(first).includes("Sheet edits.csv"));
	assert.ok(runFacts(first).includes("no query"));
	assert.notEqual(runKey(first), runKey(second), "two exports are two entries");
});

test("a whole-column total names the columns it added up", () => {
	const labels = { net_sales: "Net sales", transactions: "Transactions" };
	const run = { kind: "question", question: "Whole-column total", columns: ["net_sales"], definition: { filters: [] } };
	assert.match(describeRun(run, (key) => labels[key] || key), /^Whole-column total of Net sales/);
	assert.notEqual(runKey(run), runKey({ ...run, columns: ["transactions"] }), "totals of different columns are different questions");
});

// scale (round 26): two runs of one layout, with and without Top 10 and
// Other, had the same name; their variant is named too.
test("pivots of the same fields are told apart by their Top N, Other and cell limit", () => {
	const pivot = (over) => describeRun(run({ kind: "pivot", pivot: { rows: ["region"], columns: ["status"], measures: [{}], ...over } }), label, column);
	assert.equal(pivot({}), "Pivot by Region across Status · 1 value · 500-cell limit");
	assert.equal(pivot({ rowRule: { measureIndex: 0, direction: "desc", limit: 10, other: true } }), "Pivot by Region across Status · 1 value · Top 10 · with Other · 500-cell limit");
	assert.equal(pivot({ rowRule: { measureIndex: 0, direction: "asc", limit: 5 }, leafLimit: 2000 }), "Pivot by Region across Status · 1 value · Bottom 5 · 2,000-cell limit");
	const values = (count) => Array.from({ length: count }, () => ({ function: "sum", column: "net_sales" }));
	assert.match(pivot({ leafLimit: 100_000, measures: values(2) }), /100,000-cell limit/);
	assert.match(pivot({ leafLimit: 100_000, measures: values(3) }), /25,000-cell limit/, "three values are read to 25,000 cells whatever was chosen");
	assert.equal(pivot({ rows: ["region", "status"], rowRule: { measureIndex: 0, direction: "desc", limit: 3, field: "status" } }), "Pivot by Region, Status across Status · 1 value · Top 3 Status · 500-cell limit");
	assert.equal(pivot({ rowRule: { measureIndex: 0, direction: "desc", operator: "greater_than", value: 5, other: true } }), "Pivot by Region across Status · 1 value · value filter · with Other · 500-cell limit");
	assert.equal(pivot({ rowRule: { measureIndex: 0, direction: "desc", other: true } }), "Pivot by Region across Status · 1 value · 500-cell limit", "a sort alone leaves nothing out");
});

test("a whole-table total asked for beside a search is named and counted on its own", () => {
	const searched = { kind: "question", question: "Column statistics", columns: ["net_sales"], definition: { search: "R2029", filters: [] } };
	const whole = { ...searched, definition: { search: "", filters: [] }, wholeTable: true };
	assert.equal(describeRun(searched, () => "Net sales"), 'Column statistics of Net sales · Search "R2029"');
	assert.equal(describeRun(whole, () => "Net sales"), "Column statistics of Net sales · whole table");
	assert.equal(withRun([searched], whole).length, 2);
});

test("a jump is named by its row and sort, and two jumps are two entries", () => {
	const jump = (row) => run({ kind: "question", question: "Jump to row", row, definition: view({ sort: "net_sales", direction: "desc" }) });
	assert.match(describeRun(jump(1000000000), label, column), /^Jump to row 1,000,000,000 · sorted by Net sales/);
	assert.equal(withRun(withRun([], jump(5000)), jump(9000)).length, 2);
});

test("a change says who made it, and is never folded into another", () => {
	const change = (id) => run({ id, kind: "change", action: "restrict", text: "Restricted Net sales", who: "ANA", definition: undefined });
	assert.equal(describeRun(change("a"), label, column), "Restricted Net sales");
	assert.equal(runFacts(change("a")).at(-1), "by ANA");
	assert.equal(withRun(withRun([], change("a")), change("b")).length, 2);
});

test("what is kept after the page closes holds no search text, nor the value of a filter on a restricted column", () => {
	const filters = [{ column: "net_sales", operator: "equals", value: "777" }, { column: "region", operator: "equals", value: "West" }];
	const asked = run({ id: "a", definition: view({ search: "private words", filters }), failed: "could not convert 777" });
	const options = { source: "T", sheet: "Sheet 1", labelFor: label, columnFor: column };
	const open = keptRun(asked, options);
	assert.match(open.text, /777.*West.*Search \(text not kept\)/);
	assert.doesNotMatch(open.plain, /777|West/);
	assert.deepEqual([open.reads, open.failed], [["net_sales", "region"], true]);
	const withheld = JSON.stringify(keptRun(asked, { ...options, withheld: new Set(["net_sales"]) }));
	assert.doesNotMatch(withheld, /777|private words|could not/);
	assert.match(withheld, /West/, "a filter on an open column is still named");
	const through = keptRun(run({ id: "b", definition: view({ filters: [filters[1]] }) }), { ...options, withheld: new Set(["net_sales"]), readsOf: (key) => (key === "region" ? ["region", "net_sales"] : [key]) });
	assert.doesNotMatch(through.text, /West/, "nor through a calculated column built from it");
});

test("kept entries are listed newest first for their own table, without those this session holds", () => {
	const entries = [{ id: "1", source: "T" }, { id: "2", source: "U" }, { id: "3", source: "T" }, { id: "4", source: "T" }];
	assert.deepEqual(keptRuns(entries, ["T", ""], new Map([["t1", [{ id: "4" }]]])).map((entry) => [entry.id, entry.kept]), [["3", true], ["1", true]]);
	assert.deepEqual(keptRuns(null, ["T"]), []);
	const sheets = [{ id: "a", source: "T", sheet: "Worksheet 1" }, { id: "b", source: "T", sheet: "Pivot" }, { id: "c", source: "T" }];
	assert.deepEqual(keptRuns(sheets, ["T"], null, "Worksheet 1").map((entry) => entry.id), ["c", "a"], "This worksheet leaves out another sheet's");
	assert.equal(keptRuns(sheets, ["T"], null).length, 3, "All worksheets lists them all");
});

test("clearing leaves the changes of every table", () => {
	const left = onlyChanges(new Map([["t1", [run({ id: "a" }), { id: "b", kind: "change" }]], ["t2", [run({ kind: "export", id: "c" })]]]));
	assert.deepEqual([...left].map(([id, runs]) => [id, runs.map((each) => each.id)]), [["t1", ["b"]], ["t2", []]]);
});

test("a pivot's size in Query history is worded as its footer words it", () => {
	assert.ok(runFacts({ kind: "pivot", at: "", rows: 20163, cells: "20,163 values shown · 13,434 cells with rows" }).includes("20,163 values shown · 13,434 cells with rows"));
	assert.ok(runFacts({ kind: "pivot", at: "", rows: 500 }).includes("500 pivot cells"), "a run kept by the server has the number");
});

test("a cleared history is listed on every table, and a tiny cost reads in words", () => {
	const cleared = { id: "c", kind: "change", text: "Cleared the query history: 2 queries deleted" };
	assert.deepEqual(keptRuns([cleared, { id: "x", kind: "rows", source: "OTHER", text: "All rows" }], ["DB.S.A"], new Map(), "Sheet").map((run) => run.id), ["c"]);
	const tiny = () => "less than 0.0001 credits";
	assert.ok(runFacts({ kind: "scheduled", at: "2026-12-27T10:00:00Z", elapsedMs: 5 }, tiny).includes("less than 0.0001 credits"));
	assert.ok(runFacts({ kind: "rows", at: "2026-12-27T10:00:00Z", elapsedMs: 5 }, tiny).includes("less than 0.0001 credits"));
});

// scale (round 32): 1,988 rows were listed as a whole-column total.
test("a total of a range names the range and its rows", () => {
	const run = (range) => ({ kind: "question", question: "Whole-column total", columns: ["transactions"], range, definition: { sort: "net", direction: "desc", filters: [] } });
	const label = (key) => ({ transactions: "Transactions", net: "Net sales" })[key];
	assert.match(describeRun(run({ from: 5000, to: 6987, reference: "F5000:F6987" }), label), /^Total of Transactions, F5000:F6987 \(1,988 rows\) · sorted by Net sales/);
	assert.match(describeRun(run({ from: 5000, to: 6987 }), label), /^Total of Transactions, rows 5,000–6,987 \(1,988 rows\)/);
	assert.notEqual(runKey(run({ from: 1, to: 9 })), runKey(run({ from: 1, to: 10 })));
});

// scale (round 33): SUMIFS and COUNTIFS were listed as whole-column totals.
test("a total with conditions states them, and a median says so", () => {
	const typed = (key) => ({ ...column(key), type: key === "net_sales" ? "currency" : "text" });
	const asked = (over) => run({ kind: "question", question: "Whole-column total", columns: ["net_sales"], ...over });
	const sumifs = asked({ when: [{ column: "region", criterion: "West" }, { column: "net_sales", criterion: ">=1000" }, { column: "status", criterion: "<>" }] });
	assert.equal(describeRun(sumifs, label, typed), "Total of Net sales where Region is West and Net sales is at least 1000 and Status is not blank");
	const countifs = asked({ columns: ["region"], when: [{ column: "region", criterion: "West" }] });
	assert.equal(describeRun(countifs, label, typed), "Count of rows where Region is West");
	assert.equal(describeRun(asked({ share: 0.5 }), label, typed), "Median of Net sales");
	assert.equal(describeRun(asked({ share: 0.9, of: { sheet: "Orders", source: "T" } }), label, typed), "Percentile 0.9 of Net sales · from Orders");
	assert.match(describeRun(asked({ share: 0.25, range: { from: 2, to: 90001 } }), label, typed), /^First quartile of Net sales, rows 2–90,001 \(90,000 rows\)$/);
	const keys = [asked(), sumifs, countifs, asked({ share: 0.5 }), asked({ of: { sheet: "Orders", source: "T" } })].map(runKey);
	assert.equal(new Set(keys).size, keys.length, "each is its own entry");
});

test("a condition's value is not kept where its column is hidden or restricted", () => {
	const asked = run({ id: "a", kind: "question", question: "Whole-column total", columns: ["net_sales"], when: [{ column: "region", criterion: "West" }] });
	const options = { source: "T", sheet: "Sheet 1", labelFor: label, columnFor: column };
	const open = keptRun(asked, options);
	assert.equal(open.text, "Total of Net sales where Region is West");
	assert.doesNotMatch(open.plain, /West/);
	assert.deepEqual(open.reads, ["region"], "restricted later, its plain words are given");
	assert.doesNotMatch(JSON.stringify(keptRun(asked, { ...options, withheld: new Set(["region"]) })), /West/);
});

test("a job of many reads is one entry with all its reads and their time", () => {
	const read = (id, at, elapsedMs) => run({ kind: "question", question: "Find", gathered: true, at, elapsedMs, queryId: id });
	let list = withRun([], read("q1", "2026-12-27T10:00:00Z", 100));
	list = withRun(list, read("q2", "2026-12-27T10:00:05Z", 50));
	assert.equal(list.length, 1);
	assert.deepEqual([list[0].elapsedMs, list[0].pages, list[0].queryId, list[0].repeats], [150, 2, "q1, q2", 1]);
	assert.deepEqual(runFacts(list[0]).slice(1), ["150 ms", "2 reads"]);
	assert.equal(withRun(list, read("q3", "2026-12-27T11:00:00Z", 10)).length, 2, "an hour later it is another");
	const copied = run({ id: "c", kind: "question", question: "Copied 10,000 rows", pages: 37, elapsedMs: 3700 });
	assert.equal(describeRun(copied, label), "Copied 10,000 rows");
	assert.deepEqual(runFacts(copied, () => "about 0.001 credits").slice(1), ["3,700 ms", "about 0.001 credits", "37 reads"]);
	assert.equal(keptRun(copied, { source: "T", sheet: "S", labelFor: label }).text, "Copied 10,000 rows · 37 reads");
});

// scale (round 34): three searches for "0004" with three counts read alike.
test("a search of certain columns names them, and the other figures of a column say what they are", () => {
	const searched = (searchColumns) => run({ kind: "question", question: "Count of matching rows", definition: { search: "0004", searchColumns, filters: [] } });
	assert.equal(describeRun(searched([]), label), 'Count of matching rows · Search "0004"');
	assert.equal(describeRun(searched(["region"]), label), 'Count of matching rows · Search "0004" in Region');
	assert.equal(describeRun(searched(["region", "net_sales"]), label), 'Count of matching rows · Search "0004" in Region and Net sales');
	assert.match(describeRun(searched(["region", "net_sales", "a", "b", "c", "d"]), (key) => key), / in region, net_sales, a and 3 more columns$/);
	const asked = (over) => run({ kind: "question", question: "Whole-column total", columns: ["net_sales"], ...over });
	const nth = (count, largest) => describeRun(asked({ nth: { count, largest } }), label);
	assert.deepEqual([nth(1, true), nth(2, false), nth(3, true), nth(11, true), nth(121, true)], ["Largest of Net sales", "2nd smallest of Net sales", "3rd largest of Net sales", "11th largest of Net sales", "121st largest of Net sales"]);
	assert.equal(describeRun(asked({ spread: true }), label), "Standard deviation and variance of Net sales");
	const keys = [asked(), asked({ spread: true }), asked({ nth: { count: 1, largest: true } }), asked({ nth: { count: 1, largest: false } })].map(runKey);
	assert.equal(new Set(keys).size, 4);
});
