import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [header, periods] = await loadBrowserModules(["./connected-table-header.js", "./partial-periods.js"]);
const now = Date.parse("2026-12-30T12:00:00");

// steward (round 41): a sheet of figures read from a table said "Typed in".
test("a blank sheet whose formulas read a table says so, and where the data ends", () => {
	const worksheets = [
		{ id: "a", name: "Sales", objects: [{ type: "connectedTable", source: "D.S.SALES" }] },
		{ id: "b", name: "Report", objects: [{ type: "connectedTable", source: "gridline:sheet" }] },
	];
	const reads = header.sheetReads({ x: { expression: "=SUM(Sales!C:C)+A1" } }, worksheets);
	assert.deepEqual(reads, [{ source: "D.S.SALES", asOf: "" }]);
	assert.equal(header.blankSheetSourceText(reads, now), "Formulas read D.S.SALES");
	periods.noteTableSpan(JSON.stringify(["D.S.SALES", ""]), { column: "day", first: "2025-01-01", last: "2026-10-27" });
	assert.equal(header.blankSheetSourceText(reads, now), "Formulas read D.S.SALES · Latest data Oct 27, 2026 · 64 days ago");
	assert.equal(header.blankSheetSourceText(header.sheetReads({ x: { expression: "=A1+1" } }, worksheets), now), "Typed in, kept with this workbook");
	assert.match(header.blankSheetReads([{ kind: "question", elapsedMs: 5, queryId: "Q1", at: new Date(now - 180_000).toISOString() }], now).text, /^Read 3 min ago · Query 5 ms$/);
});
