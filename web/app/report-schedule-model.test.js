import test from "node:test";
import assert from "node:assert/strict";
import { columnLetters, formatCode, reportFacts, sheetNamesIn } from "./report-schedule-model.js";
import { changedText, sourceText, viewDifferences } from "./scheduled-exports-model.js";

test("a cell's column is named by its letters", () => {
	assert.deepEqual([0, 25, 26, 51, 52].map(columnLetters), ["A", "Z", "AA", "AZ", "BA"]);
});

test("the worksheets a formula names are found, quoted text aside", () => {
	assert.deepEqual(sheetNamesIn(`=SUMIFS('My orders'!E:E,Orders!C:C,"East!")+Orders!B:B+'It''s'!A:A&"x!"`), ["My orders", "Orders", "It's"]);
	assert.deepEqual(sheetNamesIn("=A1+SUM(B:B)"), []);
});

test("a cell's format goes with it as a number format code", () => {
	assert.equal(formatCode({ numberFormat: "currency" }), `"$"#,##0.00`);
	assert.equal(formatCode({ numberFormat: "currency", decimals: 0 }), `"$"#,##0`);
	assert.equal(formatCode({ numberFormat: "percent" }), "0.0%");
	assert.equal(formatCode({ numberFormat: "number", decimals: 2 }), "#,##0.00");
	assert.equal(formatCode({ numberFormat: "custom", code: "0.0x" }), "0.0x");
	assert.equal(formatCode({ numberFormat: "text" }), "");
	assert.equal(formatCode(undefined), "");
});

const report = (formula, restricted) => ({ format: "xlsx", report: { sheet: "Summary", cells: [{ cell: "A1", formula }], tables: [{ sheet: "Orders", source: "DB.S.ORDERS", columns: ["region", "sales"], ...(restricted ? { restricted } : {}) }] } });

test("a report's schedule says what changed in it", () => {
	assert.deepEqual(viewDifferences(report("=SUM(Orders!B:B)"), report("=SUM(Orders!B:B)")), []);
	assert.deepEqual(viewDifferences(report("=SUM(Orders!B:B)"), report("=MAX(Orders!B:B)")), ["its cells"]);
	// A restriction noted on the table is no change of the person's.
	assert.deepEqual(viewDifferences(report("=1", ["region"]), { ...report("=1"), report: { ...report("=1").report, tables: [{ sheet: "Orders", source: "DB.S.ORDERS", columns: ["sales"] }] } }), []);
	assert.match(changedText({ sheet: null }, { name: "Board", request: report("=1") }, false), /^The report on this sheet has changed since Board was scheduled/);
});

test("a report's schedule names the tables it reads", () => {
	assert.equal(sourceText({ request: report("=1") }), "Report sheet reading ORDERS");
	assert.match(reportFacts({ sheets: ["Orders", "Staff"] })[1], /every row of Orders and Staff/);
});

test("a report's row says nothing of a chart", async () => {
	const { scheduleDetail } = await import("./scheduled-exports-model.js");
	assert.doesNotMatch(scheduleDetail({ every: "day", at: "07:00", request: report("=1") }), /chart|XLSX,/);
});
