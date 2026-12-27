import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ columnByNameProblem }, { state }, { overlayFromInput }] = await loadBrowserModules(["./column-by-name.js", "./state.js", "./cell-edits.js"]);

// steward (round 32): "Ready to apply", and then only #FORMULA!.
test("a column named in brackets in a cell is answered with its letter before the formula is applied", (t) => {
	const before = { worksheets: state.worksheets, page: state.page, activeWorksheetId: state.activeWorksheetId };
	t.after(() => Object.assign(state, before));
	const table = { id: "t", type: "connectedTable", source: "DB.S.T", view: {}, columnLayout: { order: ["region", "target_transactions"], hidden: [] }, runtime: { page: { columns: [{ key: "region", label: "Region" }, { key: "target_transactions", label: "Target transactions" }] } } };
	Object.assign(state, { activeWorksheetId: "r", worksheets: [{ id: "r", name: "Report", objects: [] }, { id: "w", name: "Worksheet 2", activeObjectId: "t", objects: [table] }], page: { columns: [{ key: "net", label: "Net sales" }], rows: [] } });
	const formula = "=SUM('Worksheet 2'![Target transactions])";
	assert.deepEqual(columnByNameProblem(formula), { position: 5, message: "A cell formula names columns by letter: for Target transactions write 'Worksheet 2'!B:B, or 'Worksheet 2'!B2 for one cell." });
	assert.throws(() => overlayFromInput(formula, {}), /write 'Worksheet 2'!B:B/, "and entering it says the same");
	assert.match(columnByNameProblem("=SUM('Worksheet 2'![Cost])").message, /Worksheet 2 shows no column named Cost\./);
	assert.match(columnByNameProblem("=SUM(Nope![Cost])").message, /no worksheet named Nope/);
	assert.match(columnByNameProblem("=[Net sales]*2").message, /for Net sales write A:A, or A2 for one cell\. \[Net sales\] works in a calculated column\./);
	table.runtime = null;
	assert.match(columnByNameProblem(formula).message, /write 'Worksheet 2'!B:B/, "after a reload, by the column's saved key");
	assert.equal(columnByNameProblem('="[note]"&A1'), null, "text in quotes is text");
	assert.equal(columnByNameProblem("='Plan [v2]'!A1"), null, "so is a sheet's own name");
});
