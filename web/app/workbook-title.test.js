import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [files, { state }] = await loadBrowserModules(["./workbook-files.js", "./state.js"]);

const sheet = (name, tableName) => ({ id: "w1", name, objects: [{ type: "connectedTable", id: "t1", name: tableName }], activeObjectId: "t1" });

test("a saved file is named after a renamed first worksheet, else the table, else the sheet", () => {
	Object.assign(state, { activeWorksheetId: "w1", worksheets: [sheet("Q3 review", "ORDERS")] });
	assert.equal(files.workbookTitle(), "Q3 review");
	state.worksheets = [sheet("Worksheet 1", "ORDERS")];
	assert.equal(files.workbookTitle(), "ORDERS");
	state.worksheets = [sheet("Worksheet 1", "")];
	assert.equal(files.workbookTitle(), "Worksheet 1");
	state.worksheets = [sheet("Worksheet 1 copy (2)", "ORDERS")];
	assert.equal(files.workbookTitle(), "ORDERS", "a copied default name is still a default");
});
