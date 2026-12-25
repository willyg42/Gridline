import test from "node:test";
import assert from "node:assert/strict";
import { pickReplacement } from "./focus-keeper-model.js";

test("focus goes to the control's replacement, then one of the same name nearby, then the grid", () => {
	const replacement = { id: "pivotUpdate" };
	const row = { id: "row" };
	const grid = { id: "gridWrap" };
	assert.equal(pickReplacement({ byId: replacement, sameName: [{ element: row, name: "Row" }], name: "Row", grid }), replacement);
	assert.equal(pickReplacement({ sameName: [{ element: { id: "c" }, name: "Column" }, { element: row, name: "Row" }], name: "Row", grid }), row, "the redrawn Row button of the field");
	assert.equal(pickReplacement({ sameName: [{ element: row, name: "Row" }], name: "Apply", grid }), grid, "the panel closed: carry on in the grid");
	assert.equal(pickReplacement({ sameName: [{ element: row, name: "" }], name: "", grid }), grid, "an unnamed control is not guessed at");
	assert.equal(pickReplacement({ name: "Explore the demo data", shown: { id: "blankSheet" }, grid }).id, "blankSheet", "a picker over the grid comes first");
	assert.equal(pickReplacement({}), null);
});
