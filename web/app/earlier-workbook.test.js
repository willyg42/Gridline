import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ holdsWork }] = await loadBrowserModules(["./earlier-workbook.js"]);

test("only an earlier workbook with something in it is asked about", () => {
	assert.equal(holdsWork(null), false);
	assert.equal(holdsWork({ worksheets: [{ cells: {}, objects: [{ type: "connectedTable", source: "" }] }] }), false);
	assert.equal(holdsWork({ worksheets: [{ cells: { A1: "x" } }] }), true);
	assert.equal(holdsWork({ worksheets: [{ cells: {}, objects: [{ source: "A.B.C" }] }] }), true);
});
