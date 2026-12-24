import assert from "node:assert/strict";
import test from "node:test";
import { cadenceText, clockText, pivotFileNote, scheduleBody, scheduleDetail, scheduleFormProblem, sourceText } from "./scheduled-exports-model.js";

const count = (value) => value.toLocaleString("en-US");

test("a schedule says when it runs in the reader's own clock", () => {
	assert.equal(clockText("07:30", "en-US"), "7:30 AM");
	assert.equal(clockText("17:05", "en-GB"), "17:05");
	assert.equal(cadenceText({ every: "day", at: "07:30" }, "en-US"), "Every day at 7:30 AM");
	assert.equal(cadenceText({ every: "weekday", at: "07:30" }, "en-US"), "Every weekday at 7:30 AM");
	assert.equal(cadenceText({ every: "week", weekday: 1, at: "06:00" }, "en-US"), "Every Monday at 6:00 AM");
});

test("the list says what is next and how the last run went", () => {
	const fresh = { every: "day", at: "07:00", request: { format: "xlsx" }, next: "2026-12-28T07:00:00" };
	assert.equal(scheduleDetail(fresh, count, "en-US"), "Every day at 7:00 AM · XLSX · next Mon, Dec 28, 7:00 AM · not run yet");
	const ran = { ...fresh, lastRun: "2026-12-24T07:00:00", lastOutcome: "Written", lastFile: "Pack 2026-12-24 0700.xlsx", lastRows: 1250 };
	assert.match(scheduleDetail(ran, count, "en-US"), /last run Thu, Dec 24, 7:00 AM: Written, 1,250 rows$/);
	assert.match(scheduleDetail({ ...ran, lastQueryId: "01b2-c3" }, count, "en-US"), /: Written, 1,250 rows · query 01b2-c3$/, "the query the run read");
	const skipped = { ...fresh, lastRun: "2026-12-24T07:00:00", lastOutcome: "Skipped: not connected to Snowflake" };
	assert.match(scheduleDetail(skipped, count, "en-US"), /: Skipped: not connected to Snowflake$/, "no row count when nothing was written");
	assert.match(scheduleDetail({ ...fresh, waiting: "Waiting for Gridline to connect to ACME as ANA" }, count, "en-US"), / · Waiting for Gridline to connect to ACME as ANA · not run yet$/);
});

test("a schedule names what it exports", () => {
	assert.equal(sourceText({ request: { source: "DB.S.ORDERS" } }), "ORDERS");
	assert.equal(sourceText({ request: { pivot: { source: "DB.S.ORDERS" } } }), "Pivot of ORDERS");
	assert.equal(sourceText({ request: { source: "DB.S.ORDERS" }, connection: "ACME as ANA" }), "ORDERS, on ACME as ANA");
});

test("the form sends a tidy schedule and says what is missing", () => {
	const definition = { source: "DB.S.T", format: "csv" };
	assert.deepEqual(scheduleBody({ name: "  Pack ", every: "week", weekday: "1", at: "07:00" }, definition), { name: "Pack", every: "week", weekday: 1, at: "07:00", export: definition });
	assert.equal(scheduleBody({ name: "Pack", every: "day", weekday: "3", at: "07:00" }, definition).weekday, 0, "the day only matters weekly");
	assert.equal(scheduleFormProblem({ name: " ", at: "07:00" }), "Name the scheduled export.");
	assert.equal(scheduleFormProblem({ name: "Pack", at: "" }), "Choose the time it runs.");
	assert.equal(scheduleFormProblem({ name: "Pack", at: "07:00" }), "");
});

test("the schedule form says where a pivot's file differs from the pivot", () => {
	assert.equal(pivotFileNote(), "");
	assert.equal(pivotFileNote({ wholePeriods: true }), "Partial periods are left out, worked out again on each run.");
	assert.equal(pivotFileNote({ leftOut: "Values from T are not in the file: T has no Status field.", wholePeriods: true }), "Values from T are not in the file: T has no Status field. Partial periods are left out, worked out again on each run.");
	assert.equal(pivotFileNote({ plain: ["Running total"] }), "Running total is written as plain values; the headings say so.");
	assert.equal(pivotFileNote({ plain: ["Running total", "% of row total"] }), "Running total and % of row total are written as plain values; the headings say so.");
});
