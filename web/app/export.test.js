import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ exportDefinition, exportHeading, exportStartedText, pivotExportDefinition }] = await loadBrowserModules(["./export.js"]);

test("with a pivot showing, the export asks for every pivot cell and says so", () => {
	const pivot = { source: "S", rows: ["region"], columns: [], measures: [{ function: "count" }], limit: 500 };
	assert.deepEqual(pivotExportDefinition(pivot, "Sheet 1", "xlsx"), { fileName: "Sheet 1", format: "xlsx", pivot });
	const named = { ...pivot, measures: [{ function: "count" }, { function: "sum", column: "sales", name: " Revenue " }] };
	assert.deepEqual(pivotExportDefinition(named, "S").measureNames, ["", "Revenue"], "custom value names become the export's headers");
	assert.equal(exportHeading(true), "Export full pivot");
	assert.equal(exportHeading(false), "Export all rows");
	const body = { rowLimit: 1000000, fileName: "Sheet-1.csv" };
	assert.equal(exportStartedText(body, true, String), "Export started: every pivot cell, up to 1000000, downloads as Sheet-1.csv");
	assert.equal(exportStartedText(body, false, String), "Export started: every matching row, up to 1000000, downloads as Sheet-1.csv");
});

test("an export definition drops paging and carries the file name", () => {
	const out = exportDefinition({ source: "S", pageSize: 100, sort: "a", direction: "asc", search: "x", filters: [], columns: ["a"], calculatedColumns: [] }, "Sheet 1");
	assert.equal(out.pageSize, undefined);
	assert.deepEqual(out, { source: "S", sort: "a", direction: "asc", search: "x", filters: [], columns: ["a"], calculatedColumns: [], fileName: "Sheet 1", format: "csv" });
	assert.equal(exportDefinition({}, "S", "parquet").format, "parquet");
});
