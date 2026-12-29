import test from "node:test";
import assert from "node:assert/strict";
import { auditActionName, auditFilterProblem, auditLines, auditQuery } from "./audit-log-model.js";

test("an event says its table, columns, people, outcome and query", () => {
	assert.deepEqual(auditLines({ action: "schedule.run", source: "DB.S.T", columns: ["REGION", "SALES"], people: ["a@example.com"], outcome: "Written", rows: 1200, queryId: "q1" }, (value) => value.toLocaleString("en-US")),
		["Table DB.S.T", "Columns: REGION, SALES", "To a@example.com", "Written · 1,200 rows", "Query ID q1"]);
	assert.deepEqual(auditLines({ action: "workbook.share", people: ["BEN"] }), ["Shared with BEN"]);
	assert.deepEqual(auditLines({ action: "export.finish", rows: 0 }), ["0 rows"]);
	assert.match(auditLines({ source: "T", columns: "abcdefghij".split("") })[1], /and 4 more$/);
});

test("an action not known yet is still named", () => {
	assert.equal(auditActionName("column.lift"), "Restriction lifted");
	assert.equal(auditActionName("later.action"), "later.action");
});

test("a page's address holds only the filters given, and whole days", () => {
	assert.equal(auditQuery({}), "/api/v1/audit");
	const query = new URL(auditQuery({ person: " ana ", source: "A&B", from: "2026-12-01", to: "2026-12-01" }, "c1"), "http://x").searchParams;
	assert.equal(query.get("person"), "ana");
	assert.equal(query.get("source"), "A&B");
	assert.equal(query.get("before"), "c1");
	assert.equal(query.has("action"), false);
	assert.equal(new Date(query.get("to")) - new Date(query.get("from")), 24 * 3600 * 1000);
	assert.match(auditFilterProblem({ from: "2026-12-02", to: "2026-12-01" }), /after/);
	assert.equal(auditFilterProblem({ from: "2026-12-02" }), "");
});
