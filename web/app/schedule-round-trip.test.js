import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ currentExportDefinition }, { exportedCharts }, { definitionFingerprint, viewDifferences }, { state }] = await loadBrowserModules(["./export.js", "./charts.js", "./scheduled-exports-model.js", "./state.js"]);
const initial = { ...state };
const labelOf = (key) => key;

const columns = [{ key: "region", label: "Region", type: "text" }, { key: "store", label: "Store", type: "text" }, { key: "day", label: "Day", type: "date" }, { key: "sales", label: "Net sales", type: "currency" }, { key: "orders", label: "Orders", type: "number" }];
// A value as the pivot panel makes it, with the settings that say nothing.
const sum = (more = {}) => ({ function: "sum", column: "sales", format: "automatic", showAs: "normal", decimals: null, ...more });
const base = { rows: ["region"], columns: ["day@month"], measures: [sum()], filters: [], fiscalStart: 1, leafLimit: 500, labelSort: "", columnSort: null, sparkline: "", grandTotalRow: true, grandTotalColumn: true, subtotals: true, subtotalsAt: "top", layout: "compact" };
const rule = (more = {}) => ({ measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0, ...more });
const chart = (more = {}) => ({ type: "bar", measureIndex: 0, yMeasureIndex: 0, showLegend: true, showLabels: true, seriesColors: [{ name: "Aug 2026", place: 0 }, { name: "Sep 2026", place: 1 }], target: null, ...more });

const compared = [sum(), sum({ showAs: "percentDiffFromPreviousColumn", name: "% change", letters: true, flagAbove: null, tolerance: null })];
const pivots = {
	"a plain pivot": base,
	"no filters or totals named": { rows: ["region"], columns: [], measures: [sum()] },
	"compared with the previous month": { ...base, measures: compared, wholePeriods: true, latestPeriods: 2 },
	"sorted from a heading": { ...base, measures: compared, wholePeriods: true, latestPeriods: 2, rowRule: rule(), columnSort: { key: "[\"2026-09-01\"]", label: "Sep 2026", measureIndex: 0, direction: "desc" } },
	"labels Z to A": { ...base, labelSort: "desc" },
	"a Top 10 with Other": { ...base, rowRule: rule({ limit: 10, other: true }) },
	"a Top 5 within a field, shown the other way": { ...base, rows: ["region", "store"], columns: [], rowRule: rule({ limit: 5, field: "store", shownDirection: "asc" }) },
	"a value filter at 0": { ...base, rowRule: rule({ operator: "greater_than", value: 0 }) },
	"a Top N by a share": { ...base, columns: [], measures: [sum(), sum({ showAs: "percentOfGrand" })], rowRule: rule({ measureIndex: 1, limit: 3 }) },
	"filters of its own": { ...base, filters: [{ column: "region", operator: "in_list", value: "West, East", valueTo: "" }, { column: "day", operator: "between", value: "2026-01-01", valueTo: "2026-06-30" }] },
	"no totals or subtotals": { ...base, grandTotalRow: false, grandTotalColumn: false, subtotals: false },
	"one flat list": { ...base, rows: ["region", "store"], columns: [], layout: "tabular", subtotals: false, flat: true, subtotalsAt: "bottom", rowRule: rule() },
	"a wider cell limit": { ...base, leafLimit: 5000 },
	"whole periods only": { ...base, wholePeriods: true, latestPeriods: 0 },
	"no decimals": { ...base, measures: [sum({ format: "number", decimals: 0 })] },
	"thousands, named": { ...base, measures: [sum({ format: "thousands", decimals: 1, name: "Sales" }), { function: "count", column: "", format: "automatic", showAs: "normal", decimals: null }] },
	"a ratio, a balance and a condition": { ...base, measures: [{ function: "ratio", column: "sales", denominator: "orders", format: "automatic", showAs: "normal", decimals: null }, sum({ timeRule: "last", timeColumn: "day" }), sum({ when: { column: "region", operator: "equals", value: "West", valueTo: "" } })] },
	"a variance with its settings": { ...base, measures: [sum(), { ...sum(), column: "orders" }, sum({ showAs: "percentDiffFromValue", compareTo: "sum|orders", direction: "lower", tolerance: 2, flagAbove: 5, letters: false })] },
	"by the fiscal year": { ...base, columns: ["day@fiscal_year"], fiscalStart: 4 },
};
const charts = {
	"no chart": null,
	"a bar chart": chart(),
	"a line chart with its axes at 0": chart({ type: "line", area: true, axisMin: 0, target: 0, trendline: true, xTitle: "Month", yTitle: "" }),
	"a coloured, switched chart": chart({ palette: "cool", switched: true, sort: "value", seriesColors: [{ name: "Aug 2026", place: 0, color: "#ff0000" }, { name: "Sep 2026", place: 1 }] }),
	"a pie": chart({ type: "pie", leaveOutOther: true }),
	"two values with a right axis": chart({ alsoMeasures: [1], alsoAs: "line", secondaryAxis: true, rightTitle: "%", rightMin: 0 }),
};

// kept is a definition as the server keeps it: its zeros, empty texts and lists
// that mean nothing left out, and the fields of a view filled in beside it.
function kept(definition) {
	const always = new Set(["measure", "value", "measureIndex", "place", "decimals", "target", "axisMin", "axisMax", "rightMin", "rightMax"]);
	const trim = (value) => {
		if (Array.isArray(value)) return value.map(trim);
		if (!value || typeof value !== "object") return value;
		return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, trim(part)]).filter(([key, part]) => part !== null && part !== "" && part !== false && !(part === 0 && !always.has(key)) && !(Array.isArray(part) && !part.length)));
	};
	const out = trim(JSON.parse(JSON.stringify(definition)));
	out.pivot.measures = out.pivot.measures.map(({ showAs, name, compareTo, direction, letters, flagAbove, tolerance, ...measure }) => (void [showAs, name, compareTo, direction, letters, flagAbove, tolerance], measure));
	return { source: "S", limit: 0, sort: "", direction: "", search: "", filters: null, columns: null, ...out, pivot: { search: "", filters: null, ...out.pivot } };
}

function show(t, pivot, configs) {
	t.after(() => Object.assign(state, initial));
	fakeActions();
	const objects = [{ id: "table", type: "connectedTable", source: "S", pivotSheet: true, view: { pivot } }, ...configs.map((config, index) => ({ id: `chart-${index}`, type: "chart", sourceObjectId: "table", config }))];
	Object.assign(state, {
		source: "S", search: "", searchColumns: [], filters: [], calculatedColumns: [], availableColumns: columns, page: { rows: [], columns, rowIds: [] }, columnLayout: { order: [], hidden: [], pinned: [], widths: {} },
		worksheets: [{ id: "sheet", name: "Pivot", activeObjectId: "table", objects }], activeWorksheetId: "sheet", activeConnectedTableId: "table", worksheetName: "Pivot", selectedChartId: "", pivot, pivotResult: { columns: [] },
	});
}
// reloaded is what the page shows, saved with the workbook and opened again.
function reloaded(t) {
	const { worksheets, pivot, selectedChartId } = state;
	void selectedChartId;
	worksheets[0].objects[0].view.pivot = pivot;
	const workbook = GridlineWorkbook.normalizeWorkbook(JSON.parse(JSON.stringify(GridlineWorkbook.serializeWorkbook({ version: GridlineWorkbook.WORKBOOK_VERSION, activeWorksheetId: "sheet", worksheets }))));
	const [table, ...rest] = workbook.worksheets[0].objects;
	show(t, table.view.pivot, rest.map((object) => GridlineCharts.normalizeChartObject(object).config));
}

// firstrun (round 36): a schedule just made said that its pivot had changed as
// soon as the page was loaded again.
test("a pivot scheduled, saved and opened again is not said to have changed, whatever its settings", async (t) => {
	for (const [name, pivot] of Object.entries(pivots)) {
		for (const [drawn, config] of Object.entries(charts)) {
			for (const format of ["xlsx", "csv"]) {
				show(t, structuredClone(pivot), config ? [structuredClone(config)] : []);
				const scheduled = await currentExportDefinition(format);
				assert.ok(scheduled.pivot, name);
				const print = await definitionFingerprint(scheduled);
				reloaded(t);
				const now = await currentExportDefinition(format);
				const what = `${name}, ${drawn}, ${format}`;
				assert.equal(await definitionFingerprint(now), print, what);
				assert.deepEqual(viewDifferences(kept(scheduled), now, labelOf), [], `${what}: against what the server keeps`);
			}
		}
	}
});

test("a real change of a scheduled pivot is still found, and named", async (t) => {
	const names = {
		"its column fields": { columns: ["day@quarter"] }, "its row fields": { rows: ["store"] }, "its filters": { filters: [{ column: "region", operator: "equals", value: "West" }] },
		"its cell limit": { leafLimit: 5000 }, "its Total column": { grandTotalColumn: false }, "its grand total row": { grandTotalRow: false }, "its subtotals": { subtotals: false },
		"which periods it keeps": { wholePeriods: true }, "its sort": { labelSort: "desc" }, "its values": { measures: [sum({ format: "number", decimals: 0 })] }, "its Top N or value filter": { rowRule: rule({ limit: 5 }) },
	};
	show(t, structuredClone(base), [chart()]);
	const scheduled = await currentExportDefinition("xlsx");
	for (const [name, change] of Object.entries(names)) {
		show(t, { ...structuredClone(base), ...change }, [chart()]);
		const now = await currentExportDefinition("xlsx");
		assert.notEqual(await definitionFingerprint(now), await definitionFingerprint(scheduled), name);
		assert.deepEqual(viewDifferences(kept(scheduled), now, labelOf), [name]);
	}
	for (const change of [{ type: "line" }, { axisMin: 0 }, { target: 0 }, { seriesColors: [{ name: "Aug 2026", place: 0, color: "red" }] }]) {
		show(t, structuredClone(base), [chart(change)]);
		assert.deepEqual(viewDifferences(kept(scheduled), await currentExportDefinition("xlsx"), labelOf), ["its chart was changed"], JSON.stringify(change));
	}
});

test("a schedule of the second of two charts finds it again when the first is shown", async (t) => {
	show(t, structuredClone(base), [chart(), chart({ type: "line" })]);
	state.selectedChartId = "chart-1";
	const scheduled = await currentExportDefinition("xlsx");
	assert.equal(scheduled.pivotOptions.chart.type, "line");
	state.selectedChartId = "";
	assert.deepEqual(exportedCharts().map((each) => each.type), ["bar", "line"]);
	const each = await Promise.all(exportedCharts().map((drawn) => currentExportDefinition("xlsx", drawn)));
	assert.deepEqual(each.map((now) => viewDifferences(kept(scheduled), now, labelOf)?.length), [1, 0]);
});
