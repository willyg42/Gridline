import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ exportDefinition }] = await loadBrowserModules(["./export.js"]);

test("an export definition drops paging and carries the file name", () => {
	const out = exportDefinition({ source: "S", pageSize: 100, sort: "a", direction: "asc", search: "x", filters: [], columns: ["a"], calculatedColumns: [] }, "Sheet 1");
	assert.equal(out.pageSize, undefined);
	assert.deepEqual(out, { source: "S", sort: "a", direction: "asc", search: "x", filters: [], columns: ["a"], calculatedColumns: [], fileName: "Sheet 1", format: "csv" });
	assert.equal(exportDefinition({}, "S", "parquet").format, "parquet");
});
