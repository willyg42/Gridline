import test from "node:test";
import assert from "node:assert/strict";
import { auditActionName, auditFilterProblem, auditLines, auditQuery, fileTakenText, pausable } from "./audit-log-model.js";

test("an event says its table, columns, people, outcome and query", () => {
	assert.deepEqual(auditLines({ action: "schedule.run", source: "DB.S.T", columns: ["REGION", "SALES"], people: ["a@example.com"], outcome: "Written", rows: 1200, queryId: "q1" }, (value) => value.toLocaleString("en-US")),
		["Table DB.S.T", "Columns: REGION, SALES", "To a@example.com", "Written · 1,200 rows", "Query ID q1"]);
	assert.deepEqual(auditLines({ action: "workbook.share", people: ["BEN"] }), ["Shared with BEN"]);
	assert.deepEqual(auditLines({ action: "export.finish", rows: 0 }), ["0 rows"]);
	assert.deepEqual(auditLines({ columns: ["Pay copy (calculated)"], restricted: ["Pay copy, built from PAY"] })[1], "Restricted column used: Pay copy, built from PAY");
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
	assert.equal(auditQuery({ restricted: true }, "", "/api/v1/audit/file"), "/api/v1/audit/file?restricted=1");
	assert.match(auditFilterProblem({ from: "2026-12-02", to: "2026-12-01" }), /after/);
	assert.equal(auditFilterProblem({ from: "2026-12-02" }), "");
});

test("a reviewer may pause a schedule of somebody else's from its newest event", () => {
	const event = (id, action, subjectId, person = "BEN") => ({ id, action, subjectId, person });
	const events = [event(1, "schedule.run", "a"), event(2, "schedule.change", "a"), event(3, "schedule.pause", "b"), event(4, "schedule.run", "b"), event(5, "schedule.run", "c", "ANA"), event(6, "export.finish", "d")];
	assert.deepEqual(pausable(events, "ANA").map((each) => each.id), [1]);
});

test("the file's message says when there are more events than it holds", () => {
	assert.equal(fileTakenText(1, false), "Saved 1 event as a CSV file. The log says that you took it.");
	assert.match(fileTakenText(10000, true), /the newest 10000 events; there are more/);
});
