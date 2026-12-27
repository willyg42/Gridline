import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [fit, { state }] = await loadBrowserModules(["./column-fit.js", "./state.js"]);

const columns = [
	{ key: "business_date", width: 142 },
	{ key: "region", width: 122 },
	{ key: "notes", width: 150 },
	{ key: "resized", width: 100 },
];

test("columns that are cut off widen to fit, within the limit", () => {
	const measured = new Map([["business_date", 171.4], ["region", 90], ["notes", 2000], ["resized", 300]]);
	const widths = fit.fittedWidths({ columns, handSet: { resized: 100 }, measured });
	assert.deepEqual(widths, { business_date: 172, notes: fit.maximumFittedWidth });
});

test("a column already wide enough, or never measured, keeps its width", () => {
	assert.deepEqual(fit.fittedWidths({ columns, measured: new Map() }), {});
	assert.deepEqual(fit.fittedWidths({ columns: [{ key: "wide", width: 500 }], measured: new Map([["wide", 900]]) }), {}, "a default wider than the limit is never narrowed");
});

test("a width set by hand always wins", () => {
	const widths = fit.fittedWidths({ columns, handSet: { business_date: 120 }, measured: new Map([["business_date", 200]]) });
	assert.equal(widths.business_date, undefined);
});

// supply (round 27): back from a blank sheet, a table's rows are drawn at the
// widths they had; adding a calculated column then shrank them for good.
test("a table drawn again at its fitted widths keeps them for the next change", (t) => {
	const kept = { page: state.page, pivotResult: state.pivotResult, columnFit: state.columnFit, availableColumns: state.availableColumns, columnLayout: state.columnLayout };
	t.after(() => Object.assign(state, kept));
	Object.assign(state, {
		pivotResult: null, columnFit: { key: "another sheet", widths: {}, measured: new Set() }, columnLayout: { widths: {} },
		availableColumns: [{ key: "business_date", width: 142 }, { key: "region", width: 122 }],
		page: { columns: [{ key: "business_date", width: 168 }, { key: "region", width: 122 }] },
	});
	const headers = ["business_date", "region"].map((key) => ({ dataset: { columnKey: key }, querySelector: () => null }));
	const grid = { querySelectorAll: (selector) => (selector.startsWith("thead") ? headers : []) };
	fit.fitNewColumns(grid, () => assert.fail("nothing changes on screen"));
	assert.deepEqual(fit.currentFittedWidths(), { business_date: 168 });
});
