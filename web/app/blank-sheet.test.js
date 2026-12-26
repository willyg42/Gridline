import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ elements }, { state }, { renderBlankSheetControls, blankSheetReason }, { blankSheetSource }] = await loadBrowserModules(["./elements.js", "./state.js", "./blank-sheet.js", "./blank-sheet-model.js"]);

const button = (title = "") => ({ tagName: "BUTTON", title, dataset: {}, disabled: false, ariaDisabled: null });

test("a blank sheet says why the warehouse controls are unavailable, and a table gives them back", () => {
	elements.pivotButton = button("Pivot table");
	elements.search = { tagName: "INPUT", title: "", dataset: {}, disabled: false };
	state.source = blankSheetSource;
	renderBlankSheetControls();
	assert.equal(elements.pivotButton.ariaDisabled, "true");
	assert.equal(elements.pivotButton.title, `Pivot table\n${blankSheetReason}`);
	assert.equal(elements.search.disabled, true);
	state.source = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE";
	renderBlankSheetControls();
	assert.equal(elements.pivotButton.ariaDisabled, null);
	assert.equal(elements.pivotButton.title, "Pivot table", "its own tooltip comes back");
	assert.equal(elements.search.disabled, false);
});

test("a reason another part of the app gave is not cleared by an ordinary render", () => {
	elements.chartButton = button();
	state.source = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE";
	renderBlankSheetControls();
	elements.chartButton.ariaDisabled = "true";
	renderBlankSheetControls();
	assert.equal(elements.chartButton.ariaDisabled, "true");
});
