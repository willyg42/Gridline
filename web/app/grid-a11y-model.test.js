import assert from "node:assert/strict";
import test from "node:test";
import { cellRole } from "./grid-a11y-model.js";

test("header cells are column headers, row numbers and pivot labels row headers, the rest cells", () => {
	assert.equal(cellRole({ tag: "th", inHeader: true, classes: ["sortable"] }), "columnheader");
	assert.equal(cellRole({ tag: "th", inHeader: true, classes: ["row-number"] }), "columnheader", "the corner");
	assert.equal(cellRole({ tag: "td", inHeader: false, classes: ["row-number"] }), "rowheader");
	assert.equal(cellRole({ tag: "th", inHeader: false, classes: [] }), "rowheader", "a heading in the body");
	assert.equal(cellRole({ tag: "td", inHeader: false, classes: ["pivot-row-label"] }), "rowheader", "a pivot's row label");
	assert.equal(cellRole({ tag: "td", inHeader: false, classes: ["pivot-field-label"] }), "rowheader", "a tabular pivot's other labels");
	assert.equal(cellRole({ tag: "td", inHeader: false, classes: ["number"] }), "gridcell");
});

test("spacers and the room for the add-column button are left out", () => {
	assert.equal(cellRole({ tag: "td", inHeader: false, classes: ["virtual-column-spacer"] }), "presentation");
	assert.equal(cellRole({ tag: "th", inHeader: true, classes: ["virtual-column-spacer"] }), "presentation");
	assert.equal(cellRole({ tag: "td", inHeader: false, classes: ["calculated-add-cell"] }), "presentation");
});
