import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ queryInfo, describeQuery, queryHistoryLink }] = await loadBrowserModules(["./query-info.js"]);

test("a result with SQL reports the statement, query id, time and warehouse", () => {
	const info = queryInfo({ sql: "SELECT 1", queryId: "q-1", elapsedMs: 1234, warehouse: "WH" });
	assert.equal(info.sql, "SELECT 1");
	assert.equal(describeQuery(info), "Query ID q-1 · 1,234 ms · WH");
});

test("a result without SQL explains why instead of showing an empty box", () => {
	assert.match(queryInfo({ rows: [] }).note, /not produced by a SQL query/);
	assert.match(queryInfo(null).note, /Nothing has been queried/);
	assert.equal(queryInfo(null).sql, "");
	assert.equal(describeQuery({ queryId: "", elapsedMs: null, warehouse: "" }), "");
});

test("the history link names the account and the query, and is empty when it cannot", () => {
	const id = "01b2c3d4-0000-1111-2222-333344445555";
	assert.equal(queryHistoryLink("myorg-my_acct", id), `https://app.snowflake.com/myorg/my_acct/#/compute/history/queries/${id}/detail`);
	assert.equal(queryHistoryLink("xy12345.us-east-2.aws", id), `https://app.snowflake.com/us-east-2.aws/xy12345/#/compute/history/queries/${id}/detail`);
	assert.equal(queryHistoryLink("myorg-my_acct", "unavailable"), "");
	assert.equal(queryHistoryLink("myorg-my_acct", ""), "");
	assert.equal(queryHistoryLink("", id), "");
	assert.equal(queryHistoryLink("bad account", id), "");
});

test("the dialog's summary adds the data scanned when Snowflake reports it", () => {
	const info = queryInfo({ sql: "SELECT 1", queryId: "q-1", elapsedMs: 10, warehouse: "WH" });
	assert.equal(describeQuery(info, { bytesScanned: 30568960 }), "Query ID q-1 · 10 ms · 29 MB scanned · WH");
	assert.equal(describeQuery(info, null), "Query ID q-1 · 10 ms · WH");
});

test("a blank sheet's SQL lists what its formulas read by query ID, with no statement made up", async () => {
	const { formulaReadsInfo } = await import("./query-info.js");
	const info = formulaReadsInfo([{ kind: "question", queryId: "q-1" }, { kind: "question", cached: true }], () => "Total of Pay");
	assert.equal(info.sql, "");
	assert.equal(info.queryId, "q-1");
	assert.match(info.note, /Total of Pay\n    Query ID q-1\nTotal of Pay\n    Answered from an earlier read/);
	assert.match(formulaReadsInfo([], () => "").note, /read nothing/);
});
