import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, { shownFormats }] = await loadBrowserModules(["./state.js", "./pivot-value-format.js"]);

const cell = (textContent, type, format, value = "1") => ({ textContent, dataset: { value, format: JSON.stringify([type, format]) } });

test("a step of decimals reads the active cell, else any cell drawn for the value", (t) => {
	const before = state.pivot;
	t.after(() => { state.pivot = before; });
	state.pivot = { measures: [{ function: "average", column: "ratio" }, { function: "sum", column: "sales", showAs: "percentOfGrand" }] };
	const cells = {
		'td.active-cell[data-measure="0"]': [cell("0.737267", "number", {})],
		'td[data-measure="0"]': [cell("0.5", "number", {})],
		'td[data-measure="1"]': [{ textContent: "\u2014", dataset: {} }, cell("16.7%", "percent", { numberFormat: "percent" })],
	};
	const shown = shownFormats([0, 1], { querySelectorAll: (selector) => cells[selector] || [] });
	assert.deepEqual(shown.get(0), { decimals: 6, percent: false });
	assert.deepEqual(shown.get(1), { decimals: 1, percent: true }, "a share, past the cell with no value");
});
