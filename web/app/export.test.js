import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ exportChart, exportDefinition, withFormulasLeftOut, withLeftOut, withShownRules, exportHeading, exportLayout, exportRecordFileName, exportRecordText, exportSavedText, exportStartedText, pivotExportDefinition, shownRowsDefinition }, { state }, { registerActions }, { setPivotRuleColumns }] = await loadBrowserModules(["./export.js", "./state.js", "./actions.js", "./pivot-grid.js"]);

test("with a pivot showing, the export asks for every pivot cell and says so", () => {
	const pivot = { source: "S", rows: ["region"], columns: [], measures: [{ function: "count" }], limit: 500 };
	assert.deepEqual(pivotExportDefinition(pivot, "Sheet 1", "xlsx"), { fileName: "Sheet 1", format: "xlsx", pivot });
	const named = { ...pivot, measures: [{ function: "count" }, { function: "sum", column: "sales", name: " Revenue " }] };
	assert.deepEqual(pivotExportDefinition(named, "S").measureNames, ["", "Revenue"], "custom value names become the export's headers");
	const shown = { wholePeriods: true, measures: [{ function: "count" }, { function: "count", showAs: "runningTotal" }] };
	assert.equal(pivotExportDefinition(pivot, "S", "csv", { ...shown, latestPeriods: 2 }, []).pivotOptions.wholePeriods, undefined, "a setting of a date field taken out does not travel");
	assert.deepEqual(pivotExportDefinition({ ...pivot, rows: ["day@month"] }, "S", "csv", shown, []).pivotOptions, {
		wholePeriods: true,
		values: [{ measure: 0, name: "Count of Rows" }, { measure: 0, name: "Count of Rows (values, not running total)" }],
	}, "the file leaves out partial periods and has the pivot's value columns");
	assert.equal(exportHeading(true), "Export full pivot");
	assert.equal(exportHeading(false), "Export all rows");
	const body = { rowLimit: 1000000, fileName: "Sheet-1.csv" };
	assert.equal(exportStartedText(body, true, String), "Export started: every pivot cell, up to 1000000, downloads as Sheet-1.csv");
	assert.match(exportStartedText(body, false, String), /^Export started: up to 1000000 matching rows download as Sheet-1.csv\. If more rows match, the file stops there/);
});

test("an export definition drops paging and carries the file name", () => {
	const out = exportDefinition({ source: "S", pageSize: 100, sort: "a", direction: "asc", search: "x", filters: [], columns: ["a"], calculatedColumns: [] }, "Sheet 1");
	assert.equal(out.pageSize, undefined);
	assert.deepEqual(out, { source: "S", sort: "a", direction: "asc", search: "x", filters: [], columns: ["a"], calculatedColumns: [], fileName: "Sheet 1", format: "csv" });
	assert.equal(exportDefinition({}, "S", "parquet").format, "parquet");
});

test("a cut export says so when the matching count is known", () => {
	const body = { rowLimit: 1000, fileName: "Sheet-1.csv" };
	assert.match(exportStartedText(body, false, String, 5000), /only the first 1000 of 5000 matching rows.*Narrow the filter/);
	assert.equal(exportStartedText(body, false, String, 900), "Export started: every matching row, up to 1000, downloads as Sheet-1.csv");
	assert.match(exportStartedText(body, false, String, null), /If more rows match, the file stops there; use Count matches/, "an unknown count is not presented as complete");
	assert.match(exportStartedText(body, true, String, 5000), /every pivot cell/);
});

test("a saved export keeps the warning about a file that may stop at the row limit", () => {
	const body = { rowLimit: 1000, fileName: "Sheet-1.csv" };
	assert.equal(exportSavedText(body, false, String, 900, "a.csv"), "Saved a.csv");
	assert.equal(exportSavedText(body, true, String, null, "a.csv"), "Saved a.csv");
	assert.match(exportSavedText(body, false, String, 5000, "a.csv"), /^Saved a\.csv: only the first 1000 of 5000 matching rows.*Narrow the filter/);
	assert.match(exportSavedText(body, false, String, null, "a.csv"), /the file stops there; use Count matches/);
});

test("an export says how many typed cells it leaves out", () => {
	const body = { rowLimit: 1000, fileName: "a.csv" };
	assert.match(exportStartedText(body, false, String, 5, 2), /2 typed cells are not in this file/);
	assert.doesNotMatch(exportStartedText(body, false, String, 5, 0), /typed/);
	assert.match(exportSavedText(body, false, String, 5, "a.csv", 1), /^Saved a\.csv\. 1 typed cell is not in this file/);
});

test("an export message says where typed cells went", () => {
	const body = { fileName: "Sheet-1.xlsx", rowLimit: 1000 };
	assert.match(exportStartedText(body, false, String, 900, 2, true), /2 typed cells are on the Edits sheet\.$/);
	assert.match(exportStartedText(body, false, String, 900, 2, false), /2 typed cells are not in this file/);
	assert.match(exportSavedText(body, false, String, 900, "a.xlsx", 1, true), /^Saved a\.xlsx\. 1 typed cell is on the Edits sheet\.$/);
});

test("the export record note lines up its items and is named for the export", () => {
	const text = exportRecordText("Sales.csv", [{ item: "Source", value: "DB.S.T" }, { item: "Exported by", value: "ana" }]);
	assert.equal(text, "Record of Sales.csv\r\n\r\nSource       DB.S.T\r\nExported by  ana\r\n");
	assert.equal(exportRecordFileName("Sales.csv"), "Sales-record.txt");
	assert.equal(exportRecordFileName("Sales.parquet"), "Sales-record.txt");
	assert.equal(exportRecordFileName(""), "export-record.txt");
});

test("an Excel file of a pivot is laid out with the pivot's own totals", () => {
	assert.equal(exportLayout({ subtotals: true, grandTotalRow: true, grandTotalColumn: true, subtotalsAt: "top" }), null, "as usual, nothing is sent");
	assert.deepEqual(exportLayout({ subtotals: false, grandTotalRow: true, grandTotalColumn: false, subtotalsAt: "bottom" }), { hideSubtotals: true, hideGrandTotalColumn: true, subtotalsAt: "bottom" });
	assert.deepEqual(exportLayout({ subtotals: true, grandTotalRow: true, grandTotalColumn: true }, null, true), { other: true }, "Other travels with the layout");
});

test("an Excel file of a pivot draws the chart shown with it, by the value's column", () => {
	assert.deepEqual(exportChart({ type: "line", title: " Sales by month ", measureIndex: 1 }, [0, 2]), { type: "line", value: 2, title: "Sales by month" });
	assert.deepEqual(exportChart({ type: "bar", title: "", measureIndex: 0 }, [0]), { type: "bar", value: 0 });
	assert.deepEqual(exportChart({ type: "bar", title: "Sales by Region", titlePeriods: true, measureIndex: 0 }, [0]), { type: "bar", value: 0, title: "Sales by Region", titlePeriods: true }, "each file names its own periods");
	assert.deepEqual(exportChart({ type: "line", measureIndex: 0, switched: true }, [0]), { type: "line", value: 0, switched: true }, "switched rows and columns go to the file");
	assert.deepEqual(exportChart({ type: "bar", measureIndex: 0, showLabels: true }, [0]), { type: "bar", value: 0, labels: true }, "data labels go to the emailed picture");
	const look = { palette: "cool", seriesColors: ["red"], axisMin: 0, trendline: true, rightTitle: "Check", rightMax: 20 };
	assert.deepEqual(exportChart({ type: "bar", measureIndex: 0, lineMeasures: [1], secondaryAxis: true, ...look }, [0, 1]), { type: "bar", value: 0, lines: [1], secondary: true, ...look }, "its colours, bounds, right axis and trendline go too");
	assert.equal("rightTitle" in exportChart({ type: "bar", measureIndex: 0, ...look }, [0]), false, "no right axis, no title for it");
	assert.deepEqual(exportChart({ type: "pie", measureIndex: 0, switched: true }, [0]), { type: "pie", value: 0 }, "a pie has no axis to switch");
	assert.deepEqual(exportChart({ type: "bar", measureIndex: 0, lineMeasures: [1], secondaryAxis: true }, [0, 1]), { type: "bar", value: 0, lines: [1], secondary: true }, "lines on the right-hand axis");
	assert.deepEqual(exportChart({ type: "bar", measureIndex: 0, secondaryAxis: true }, [0]), { type: "bar", value: 0 }, "no lines, no right-hand axis");
	assert.deepEqual(exportChart({ type: "line", area: true, measureIndex: 0 }, [0]), { type: "line", area: true, value: 0 }, "an area chart is a filled line chart in the file too");
	assert.deepEqual(exportChart({ type: "bar", measureIndex: 0, xTitle: " Month ", yTitle: "" }, [0]), { type: "bar", xTitle: "Month", value: 0 }, "axis titles go with the chart");
	assert.equal(exportChart({ type: "scatter", measureIndex: 0 }, [0]), null, "a scatter stays on screen");
	assert.equal(exportChart({ type: "bar", measureIndex: 1 }, [0, -1]), null, "a value the file does not write");
	assert.equal(exportChart(null, [0]), null);
	assert.deepEqual(exportChart({ type: "bar", title: "Sales and plan", measureIndex: 0, lineMeasures: [2, 1], target: 0.9, sorted: true }, [0, -1, 1]), { type: "bar", value: 0, title: "Sales and plan", lines: [1], target: 0.9, sorted: true }, "lines by their written columns, a value not written left out, the target and the order kept");
	const pivot = { source: "S", rows: ["region"], columns: [], measures: [{ function: "count" }], limit: 500 };
	const shown = { measures: [{ function: "count" }] };
	const chart = { type: "pie", title: "Orders", measureIndex: 0 };
	assert.deepEqual(pivotExportDefinition(pivot, "S", "xlsx", shown, [], null, chart).pivotOptions.chart, { type: "pie", value: 0, title: "Orders" });
	assert.equal(pivotExportDefinition(pivot, "S", "csv", shown, [], null, chart).pivotOptions?.chart, undefined, "a CSV has no chart");
});

test("a file's record leaves out formulas built from a restricted column", () => {
	const band = { key: "band", name: "Pay band", expression: "IF([net_sales] > 90000, \"High\", \"Low\")" };
	const other = { key: "margin", name: "Margin", expression: "[gross] - [cost]" };
	const view = withFormulasLeftOut({ source: "S", calculatedColumns: [band, other] }, new Set(["band"]));
	assert.deepEqual(view.calculatedColumns.map((column) => column.formulaLeftOut === true), [true, false]);
	const pivot = withFormulasLeftOut({ pivot: { source: "S", calculatedColumns: [band] } }, new Set(["band"]));
	assert.equal(pivot.pivot.calculatedColumns[0].formulaLeftOut, true);
	const plain = { source: "S", calculatedColumns: [band] };
	assert.equal(withFormulasLeftOut(plain, new Set()), plain, "nothing restricted, nothing changed");
});

test("an export says the sheet's cell notes are not in the file", async () => {
	const { notesNote } = await import("./edits-export.js");
	assert.equal(notesNote(0), "");
	assert.match(notesNote(1), /The cell note on this sheet is not in the file: notes stay in the workbook/);
	assert.match(notesNote(3), /The 3 cell notes on this sheet are not in the file/);
	const body = { rowLimit: 1000000, fileName: "Sheet-1.xlsx" };
	assert.match(exportStartedText(body, true, String, null, 0, false, 1), /downloads as Sheet-1\.xlsx The cell note on this sheet is not in the file/);
});

test("a file's record is told how many notes and typed cells stay in the workbook", () => {
	const definition = { format: "csv", source: "S" };
	assert.deepEqual(withLeftOut(definition, 1, 2), { format: "csv", source: "S", notesLeftOut: 1, typedLeftOut: 2 });
	assert.deepEqual(withLeftOut(definition, 0, 0), definition, "none: nothing added");
	assert.deepEqual(withLeftOut(definition, 0, 0, 2), { format: "csv", source: "S", restrictedLeftOut: 2 }, "restricted columns are counted");
	// steward (round 25): the record and the email name them, by key.
	assert.deepEqual(withLeftOut(definition, 0, 0, ["pay", "bonus"]), { format: "csv", source: "S", restrictedLeftOut: 2, restrictedColumns: ["pay", "bonus"] }, "restricted columns are named");
	assert.equal(definition.notesLeftOut, undefined, "the definition itself is not changed");
});

// hr and steward (round 30): a file had the restricted column a calculated one reads.
test("a file of rows is asked for with the columns on screen, not those a formula reads", () => {
	registerActions({ createQuerySnapshot: () => ({ source: "S", pageSize: 100, columns: ["region", "__calculated__x", "pay", "bonus"], calculatedColumns: [{ key: "__calculated__x" }] }) });
	Object.assign(state, {
		layoutReady: true, page: { supportsWarehouseFormulas: false },
		columnLayout: { order: ["region", "pay", "bonus", "__calculated__x"], hidden: ["pay", "bonus"], restricted: ["pay"] },
		calculatedColumns: [{ key: "__calculated__x", dependencies: ["pay", "bonus"] }],
	});
	const definition = shownRowsDefinition("csv");
	assert.deepEqual(definition.columns, ["region", "__calculated__x"]);
	assert.equal(definition.calculatedColumns.length, 1, "the formula still goes with it");
});

test("a pivot's rules go with the file by the value's place in it", (t) => {
	const before = { rules: state.conditionalFormats, pivot: state.pivot, result: state.pivotResult, columns: state.availableColumns };
	t.after(() => {
		Object.assign(state, { conditionalFormats: before.rules, pivot: before.pivot, pivotResult: before.result, availableColumns: before.columns });
		setPivotRuleColumns([]);
	});
	const measures = [{ function: "sum", column: "sales", showAs: "runningTotal" }, { function: "count" }];
	const pivot = { source: "S", rows: ["region"], columns: [], measures: [{ function: "sum", column: "sales" }, { function: "count" }] };
	const columns = [{ key: "sales", label: "Net sales", type: "currency" }];
	Object.assign(state, { pivot: { measures }, pivotResult: {}, availableColumns: columns, conditionalFormats: [{ id: "a", column: "pivot:x", condition: "top", count: 2, style: "green" }, { id: "b", column: "pivot:y", condition: "less_than", value: "5", style: "yellow" }, { id: "c", column: "sales", condition: "less_than", value: "5", style: "yellow" }] });
	setPivotRuleColumns([{ key: "pivot:x", label: "Running total", type: "currency" }, { key: "pivot:y", label: "Orders", type: "number" }]);
	const definition = pivotExportDefinition(pivot, "S", "xlsx", { measures }, columns);
	assert.deepEqual(withShownRules(definition).conditionalFormats, [
		{ column: "Running total", condition: "top" },
		{ measure: 1, column: "Orders", condition: "less_than", value: "5", style: "yellow" },
	], "a value written as plain values is not what its rule colours, and the table's own rules stay out");
	state.conditionalFormats = [];
	assert.equal(withShownRules(definition), definition, "no rules, no change to what a schedule sent");
});

test("a CSV file is headed as the grid is, and columns shown alike by their own names", async () => {
	const { shownHeaders } = await import("./export.js");
	assert.deepEqual(shownHeaders([{ key: "target_sales", label: "Target sales" }, { key: "calc:1", label: "Share", calculated: true }]), ["Target sales", "Share"]);
	assert.deepEqual(shownHeaders([{ key: "REGION", label: "Region" }, { key: "Region ", label: "region" }]), ["REGION", "Region "]);
});

test("an export says which totals its file lacks", () => {
	const body = { fileName: "a.csv", rowLimit: 1000, record: [{ item: "Totals not in the file", value: "Subtotals are not in this file" }] };
	assert.match(exportStartedText(body, true, String), /downloads as a\.csv Subtotals are not in this file\./);
});

test("a file of a pivot says which rows and columns are partial periods, in a column of its own", async () => {
	const { withPartialMarks } = await import("./export.js");
	const cell = (className, textContent, partial) => ({ classList: { contains: (name) => name === className }, textContent, dataset: partial ? { partial } : {} });
	const lines = [[cell("pivot-row-label", "Sep 2026"), cell("pivot-value", "1")], [cell("pivot-row-label", "Oct 2026", "a partial month"), cell("pivot-value", "2")]];
	const file = withPartialMarks([cell("pivot-row-label", "Month"), cell("", "Sales", "a partial month")], lines, (each) => each.textContent);
	assert.deepEqual(file, { headers: ["Month", "Sales (partial)", "Partial period"], rows: [["Sep 2026", "1", ""], ["Oct 2026", "2", "yes"]] });
	assert.equal(withPartialMarks([], [lines[0]], (each) => each.textContent).headers.length, 0, "no column when every row is whole");
});

test("a file of a pivot of months by years names the partial months of each line's cells", async () => {
	const { withPartialMarks } = await import("./export.js");
	const cell = (classes, textContent, partial) => ({ classList: { contains: (name) => classes.split(" ").includes(name) }, textContent, dataset: partial ? { partial } : {} });
	const lines = [
		[cell("pivot-row-label", "Sep"), cell("pivot-value", "1"), cell("pivot-value", "2")],
		[cell("pivot-row-label", "Oct"), cell("pivot-value pivot-partial", "3", "a partial month (Oct 2025)"), cell("pivot-value pivot-partial", "4", "a partial month (Oct 2026)")],
		[cell("pivot-row-label", "Nov"), cell("pivot-value pivot-partial pivot-partial-drawn", "5", "a value worked out from a partial month"), cell("pivot-value", "6")],
	];
	const file = withPartialMarks([cell("", "Month"), cell("", "2025", "a partial year"), cell("", "2026", "a partial year")], lines, (each) => each.textContent);
	assert.deepEqual(file.rows.map((row) => row[3]), ["", "yes: a partial month (Oct 2025); a partial month (Oct 2026)", ""]);
});

test("a file of rows names the hidden columns it is without, but not restricted ones", async () => {
	const { withHidden } = await import("./export.js");
	const layout = { hidden: ["a", "b", "c"], restricted: ["b"] };
	assert.deepEqual(withHidden({ columns: ["c", "d"] }, layout), { columns: ["c", "d"], hiddenColumns: ["a"] });
	assert.deepEqual(withHidden({ pivot: {} }, layout), { pivot: {} });
});
