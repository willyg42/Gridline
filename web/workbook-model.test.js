const test = require("node:test");
const assert = require("node:assert/strict");
const {
	WORKBOOK_VERSION,
	connectedTableForWorksheet,
	createDetailWorksheet,
	createWorksheet,
	normalizeWorkbook,
	serializeWorkbook,
} = require("./workbook-model.js");

function sequentialIDs() {
	let value = 0;
	return () => `generated-${++value}`;
}

test("migrates version 1 worksheets into connected table objects", () => {
	const legacy = {
		activeId: "sheet-1",
		worksheets: [{
			id: "sheet-1",
			name: "Operations",
			source: "PROD.ANALYTICS.ORDERS",
			columnLayout: { order: ["order_id"], hidden: [], pinned: ["order_id"], widths: { order_id: 180 } },
			view: { sort: "order_id", direction: "desc", search: "west", filters: [{ column: "region", operator: "equals", value: "West" }], pageSize: 500 },
			formulas: { "row-1\u001fnet_sales": { expression: "=1+1" } },
			runtime: { page: { rows: [{ secret: "not persisted" }] } },
		}],
	};
	const workbook = normalizeWorkbook(legacy, sequentialIDs());
	const sheet = workbook.worksheets[0];
	const table = connectedTableForWorksheet(sheet);

	assert.equal(workbook.version, WORKBOOK_VERSION);
	assert.equal(workbook.activeWorksheetId, "sheet-1");
	assert.equal(sheet.name, "Operations");
	assert.deepEqual(sheet.cells, {});
	assert.equal(table.type, "connectedTable");
	assert.equal(table.name, "ORDERS");
	assert.deepEqual(table.anchor, { row: 1, column: 1 });
	assert.equal(table.source, "PROD.ANALYTICS.ORDERS");
	assert.equal(table.view.pageSize, 500);
	assert.equal(table.view.grouping, undefined);
	assert.deepEqual(table.view.pivot, { rows: [], columns: [], measures: [] });
	assert.equal(table.formulas["row-1\u001fnet_sales"].expression, "=1+1");
	assert.deepEqual(table.values, {});
	assert.deepEqual(table.formats, {});
	assert.equal(table.runtime, null);
	assert.equal(table.lastElapsedMS, null);
});

test("creates an independent filtered detail worksheet", () => {
	const sheet = createDetailWorksheet({
		index: 3,
		name: "Central · Watch",
		tableName: "Sales detail",
		source: "PROD.ANALYTICS.SALES",
		columnLayout: { order: ["region", "sales"], hidden: ["sales"], pinned: ["region"], widths: { region: 140 } },
		view: { sort: "sales", direction: "desc", filters: [{ column: "region", operator: "equals", value: "Central" }], grouping: { dimensions: ["region"], measures: [{ function: "count", column: "" }] } },
		calculatedColumns: [{ key: "__calculated__margin", name: "Margin" }],
	}, sequentialIDs());
	const table = connectedTableForWorksheet(sheet);
	assert.equal(sheet.name, "Central · Watch");
	assert.equal(table.source, "PROD.ANALYTICS.SALES");
	assert.equal(table.view.filters[0].value, "Central");
	assert.equal(table.view.grouping, undefined);
	assert.deepEqual(table.formulas, {});
	assert.deepEqual(table.values, {});
	assert.deepEqual(table.formats, {});
	assert.equal(table.calculatedColumns[0].name, "Margin");
});

test("migrates a saved grouping into a rows-only pivot", () => {
	const workbook = normalizeWorkbook({ version: 2, worksheets: [{ objects: [{
		id: "table-1", type: "connectedTable", source: "DEMO.PUBLIC.SALES",
		view: { grouping: { dimensions: ["region", "status"], measures: [{ function: "sum", column: "sales" }] } },
	}] }] }, sequentialIDs());
	const table = connectedTableForWorksheet(workbook.worksheets[0]);
	assert.deepEqual(table.view.pivot, { rows: ["region", "status"], columns: [], measures: [{ function: "sum", column: "sales" }] });
	assert.equal(table.view.grouping, undefined);
	const serialized = serializeWorkbook(workbook);
	assert.equal(serialized.version, WORKBOOK_VERSION);
	assert.equal(serialized.worksheets[0].objects[0].view.grouping, undefined);
	assert.deepEqual(serialized.worksheets[0].objects[0].view.pivot, table.view.pivot);
});

test("keeps an existing pivot over a leftover grouping and ignores an incomplete grouping", () => {
	const pivot = { rows: ["status"], columns: ["region"], measures: [{ function: "count", column: "" }] };
	const both = normalizeWorkbook({ version: 2, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot, grouping: { dimensions: ["region"], measures: [{ function: "count", column: "" }] } } }] }] }, sequentialIDs());
	assert.deepEqual(connectedTableForWorksheet(both.worksheets[0]).view.pivot, pivot);
	const incomplete = normalizeWorkbook({ version: 2, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { grouping: { dimensions: ["region"], measures: [] } } }] }] }, sequentialIDs());
	assert.deepEqual(connectedTableForWorksheet(incomplete.worksheets[0]).view.pivot, { rows: [], columns: [], measures: [] });
});

test("normalizes and persists pivot configuration", () => {
	const workbook = normalizeWorkbook({ version: 2, worksheets: [{ id: "sheet", objects: [{
		id: "table", type: "connectedTable", source: "DB.SCHEMA.TABLE",
		view: { pivot: { rows: ["region", "market"], columns: ["status", "channel"], measures: [{ function: "sum", column: "sales" }] } },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, sequentialIDs());
	const table = connectedTableForWorksheet(workbook.worksheets[0]);
	assert.deepEqual(table.view.pivot, { rows: ["region", "market"], columns: ["status", "channel"], measures: [{ function: "sum", column: "sales" }] });
	const serialized = serializeWorkbook(workbook);
	assert.deepEqual(serialized.worksheets[0].objects[0].view.pivot, table.view.pivot);
});

test("normalizes pivot row rules and measure display formats", () => {
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "sheet", name: "Sheet", objects: [{
		id: "table", type: "connectedTable", view: { pivot: {
			rows: ["region"], columns: ["status"],
			measures: [{ function: "sum", column: "sales", format: "currency", decimals: 2 }],
			rowRule: { measureIndex: 0, direction: "desc", limit: 10, operator: "greater_than", value: 1000 },
		} },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, () => "generated");
	const pivot = workbook.worksheets[0].objects[0].view.pivot;
	assert.deepEqual(pivot.measures[0], { function: "sum", column: "sales", format: "currency", decimals: 2 });
	assert.deepEqual(pivot.rowRule, { measureIndex: 0, direction: "desc", limit: 10, operator: "greater_than", value: 1000 });
	const kept = normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "w", name: "Sheet", objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }], rowRule: { measureIndex: 0, limit: 5, other: true } } } }] }] });
	assert.equal(kept.worksheets[0].objects[0].view.pivot.rowRule.other, true, "Other is saved with the rule");
	const ranked = (field) => normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "sheet", name: "Sheet", objects: [{
		id: "table", type: "connectedTable", view: { pivot: { rows: ["region", "market"], columns: [], measures: [{ function: "count", column: "" }], rowRule: { measureIndex: 0, direction: "desc", limit: 5, field } } },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, () => "generated").worksheets[0].objects[0].view.pivot.rowRule;
	assert.equal(ranked("market").field, "market", "a ranked row field is kept");
	const measures = normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "sheet", name: "Sheet", objects: [{
		id: "table", type: "connectedTable", view: { pivot: { rows: ["region"], columns: [], measures: [
			{ function: "sum", column: "sales", name: "  Revenue  " }, { function: "count", column: "", name: 7 },
			...Array.from({ length: 6 }, (_, index) => ({ function: "max", column: `m${index}` })),
		] } },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, () => "generated").worksheets[0].objects[0].view.pivot.measures;
	assert.equal(measures[0].name, "Revenue", "a custom value name is kept, trimmed");
	assert.equal("name" in measures[1], false, "a name that is not text is dropped");
	assert.equal(measures.length, 8, "all eight values a pivot allows are kept");
	assert.equal("field" in ranked("channel"), false, "a ranked field that is not a row is dropped");
});

test("normalizes corrupt workbooks into a usable worksheet", () => {
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "missing", worksheets: [{ objects: "invalid", cells: [] }] }, sequentialIDs());
	const sheet = workbook.worksheets[0];
	const table = connectedTableForWorksheet(sheet);

	assert.equal(workbook.activeWorksheetId, sheet.id);
	assert.equal(sheet.name, "Worksheet 1");
	assert.deepEqual(sheet.cells, {});
	assert.ok(table.id);
	assert.equal(sheet.activeObjectId, table.id);
	assert.deepEqual(table.columnLayout, { order: [], hidden: [], pinned: [], widths: {} });
});

test("serializes durable state without runtime caches", () => {
	const sheet = createWorksheet(1, sequentialIDs());
	const table = connectedTableForWorksheet(sheet);
	table.source = "DEMO.PUBLIC.SALES";
	table.runtime = { page: { rows: [1, 2, 3] }, pageCache: new Map() };
	table.values["row-1\u001fregion"] = "Forecast";
	table.formats["row-1\u001fnet_sales"] = { numberFormat: "currency", decimals: 0, alignment: "right" };
	sheet.cells.A1 = { value: "Forecast" };
	sheet.objects.push({ id: "pivot-1", type: "pivotTable", name: "Sales summary", anchor: { row: 20, column: 1 }, sourceObjectId: table.id, config: { rows: ["region"] }, runtime: { rows: [1, 2] } });
	const serialized = serializeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });

	assert.equal(serialized.version, WORKBOOK_VERSION);
	assert.equal(serialized.worksheets[0].cells.A1.value, "Forecast");
	assert.equal(serialized.worksheets[0].objects[0].source, "DEMO.PUBLIC.SALES");
	assert.equal(serialized.worksheets[0].objects[0].values["row-1\u001fregion"], "Forecast");
	assert.deepEqual(serialized.worksheets[0].objects[0].formats["row-1\u001fnet_sales"], { numberFormat: "currency", decimals: 0, alignment: "right" });
	assert.equal("runtime" in serialized.worksheets[0].objects[0], false);
	assert.deepEqual(serialized.worksheets[0].objects[1], {
		id: "pivot-1", type: "pivotTable", name: "Sales summary", anchor: { row: 20, column: 1 }, sourceObjectId: table.id, config: { rows: ["region"] },
	});
	assert.equal("runtime" in serialized.worksheets[0].objects[1], false);
});

test("preserves future object-model workbooks without treating them as legacy", () => {
	const future = normalizeWorkbook({
		version: 3,
		activeWorksheetId: "sheet-1",
		worksheets: [{ id: "sheet-1", name: "Analysis", cells: {}, activeObjectId: "table-1", objects: [
			{ id: "table-1", type: "connectedTable", name: "Sales", source: "DEMO.PUBLIC.SALES" },
			{ id: "chart-1", type: "chart", name: "Trend", anchor: { row: 4, column: 12 }, sourceObjectId: "table-1", config: { kind: "line" } },
		] }],
	}, sequentialIDs());

	assert.equal(future.worksheets[0].objects.length, 2);
	assert.equal(future.worksheets[0].objects[1].type, "chart");
	assert.equal(future.worksheets[0].objects[1].config.kind, "line");
});

test("normalizes and serializes chart definitions without aggregate runtime results", () => {
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "sheet", worksheets: [{
		id: "sheet", activeObjectId: "table", objects: [
			{ id: "table", type: "connectedTable", source: "DEMO.PUBLIC.SALES" },
			{ id: "chart", type: "chart", name: "Sales", title: "Sales by region", sourceObjectId: "table", anchor: { x: 44, y: 55 }, size: { width: 700, height: 420 }, config: { type: "line", measureIndex: 1, showLegend: false, showLabels: true }, runtime: { aggregateRows: [1, 2] } },
		],
	}] }, sequentialIDs());
	const chart = workbook.worksheets[0].objects[1];
	assert.deepEqual(chart.anchor, { x: 44, y: 55 });
	assert.deepEqual(chart.size, { width: 700, height: 420 });
	assert.equal(chart.runtime, null);
	const saved = serializeWorkbook(workbook).worksheets[0].objects[1];
	assert.equal(saved.title, "Sales by region");
	assert.equal(saved.config.type, "line");
	assert.equal("runtime" in saved, false);
});

test("pivot display options are kept only when they differ from the default", () => {
	const load = (pivot) => connectedTableForWorksheet(normalizeWorkbook({ version: 3, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot } }] }] }, sequentialIDs()).worksheets[0]).view.pivot;
	const base = { rows: ["a"], columns: [], measures: [{ function: "count", column: "" }] };
	assert.deepEqual(load(base), base);
	const custom = load({ ...base, measures: [{ function: "count", column: "", showAs: "percentOfRow" }, { function: "sum", column: "x", showAs: "bogus" }], grandTotalRow: false, grandTotalColumn: true, subtotals: false, labelSort: "desc" });
	assert.equal(custom.measures[0].showAs, "percentOfRow");
	assert.equal(custom.measures[1].showAs, undefined);
	assert.equal(custom.grandTotalRow, false);
	assert.equal(custom.grandTotalColumn, undefined);
	assert.equal(custom.subtotals, false);
	assert.equal(custom.labelSort, "desc");
	assert.equal(load({ ...base, labelSort: "sideways" }).labelSort, undefined);
	const laidOut = load({ ...base, layout: "tabular", subtotalsAt: "bottom" });
	assert.deepEqual([laidOut.layout, laidOut.subtotalsAt], ["tabular", "bottom"]);
	assert.deepEqual(load({ ...base, layout: "compact", subtotalsAt: "top" }), base);
	assert.equal(load({ ...base, sparkline: "column" }).sparkline, "column", "a pivot keeps its trend");
	assert.deepEqual(load({ ...base, sparkline: "pie" }), base, "an unknown trend is dropped");
});

test("a workbook survives a round trip through a file", () => {
	const { workbookToFileText, workbookFromFileText } = require("./workbook-model.js");
	const workbook = normalizeWorkbook({ version: 3, activeWorksheetId: "s1", worksheets: [{ id: "s1", name: "Plan", objects: [{
		id: "t1", type: "connectedTable", name: "Sales", source: "DB.S.SALES",
		view: { sort: "region", filters: [{ column: "a", operator: "equals", value: "1" }], pivot: { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] } },
		formulas: { "row-1\u001fnet": { expression: "=1+1" } }, values: { "row-1\u001fnet": "7" }, formats: { "row-1\u001fnet": { alignment: "left" } },
		calculatedColumns: [{ key: "__calculated__x", name: "X", expression: "=[a]*2", type: "number" }],
		conditionalFormats: [{ id: "r1", column: "net", condition: "greater_than", value: "10", style: "green" }, "not a rule", null],
		validations: [{ column: "status", kind: "list", items: ["Open", "Closed"], onInvalid: "warn" }, "not a rule", { kind: "whole" }],
		notes: { "row-1\u001fnet": "Checked", "row-2\u001fnet": { text: "Call the DM", owner: "Priya", status: "done", extra: true }, "row-3\u001fnet": { owner: "No text" }, "row-4\u001fnet": { text: "Odd", status: "closed" }, "row-5\u001fnet": { text: "Late", about: "Order ID ORD-5", view: { sort: "net", filters: [] }, at: 5 }, "row-6\u001fnet": { text: "Odd view", view: ["x"] }, "row-7\u001fnet": { text: "Chase", due: "2026-12-31" }, "row-8\u001fnet": { text: "Bad date", due: "soon" } },
	}] }] }, sequentialIDs());
	const text = workbookToFileText(workbook, new Date("2026-12-05T10:00:00Z"));
	const file = JSON.parse(text);
	assert.equal(file.format, "gridline-workbook");
	assert.equal(file.savedAt, "2026-12-05T10:00:00.000Z");
	assert.ok(!/password|token|secret|privateKey/i.test(text), "no credential field is written");
	const back = workbookFromFileText(text);
	const table = connectedTableForWorksheet(back.worksheets[0]);
	assert.equal(back.worksheets[0].name, "Plan");
	assert.equal(table.source, "DB.S.SALES");
	assert.equal(table.view.sort, "region");
	assert.deepEqual(table.view.pivot.rows, ["region"]);
	assert.equal(table.formulas["row-1\u001fnet"].expression, "=1+1");
	assert.equal(table.values["row-1\u001fnet"], "7");
	assert.equal(table.formats["row-1\u001fnet"].alignment, "left");
	assert.equal(table.calculatedColumns[0].name, "X");
	assert.deepEqual(table.conditionalFormats, [{ id: "r1", column: "net", condition: "greater_than", value: "10", style: "green" }], "rules are kept and anything that is not one is dropped");
	assert.deepEqual(connectedTableForWorksheet(normalizeWorkbook(null).worksheets[0]).conditionalFormats, [], "a new table has no rules");
	assert.deepEqual(table.validations, [{ column: "status", kind: "list", items: ["Open", "Closed"], onInvalid: "warn" }], "validation rules are kept and anything that is not one is dropped");
	assert.equal(table.notes["row-1\u001fnet"], "Checked");
	assert.deepEqual(table.notes["row-2\u001fnet"], { text: "Call the DM", owner: "Priya", status: "done" }, "an owner and state are kept");
	assert.deepEqual(table.notes["row-5\u001fnet"], { text: "Late", owner: "", status: "open", about: "Order ID ORD-5", view: { sort: "net", filters: [] }, at: 5 }, "the row a note is about, and its view, are kept");
	assert.equal(table.notes["row-7\u001fnet"].due, "2026-12-31", "a due date is kept");
	assert.equal(table.notes["row-8\u001fnet"].due, undefined, "a date that is no date is dropped");
	assert.deepEqual(table.notes["row-6\u001fnet"], { text: "Odd view", owner: "", status: "open" }, "a view that is not one is dropped");
	assert.equal(table.notes["row-3\u001fnet"], undefined, "a note with no text is dropped");
	assert.equal(table.notes["row-4\u001fnet"].status, "open", "an unknown state reads as open");
	assert.deepEqual(connectedTableForWorksheet(normalizeWorkbook(null).worksheets[0]).validations, [], "a new table has no validation rules");
});

test("files that are not usable workbooks say so", () => {
	const { workbookToFileText, workbookFromFileText, WORKBOOK_VERSION } = require("./workbook-model.js");
	assert.throws(() => workbookFromFileText("not json"), /not a Gridline workbook/);
	assert.throws(() => workbookFromFileText("{}"), /not a Gridline workbook/);
	assert.throws(() => workbookFromFileText(JSON.stringify({ format: "other", version: 1, workbook: {} })), /not a Gridline workbook/);
	assert.throws(() => workbookFromFileText(JSON.stringify({ format: "gridline-workbook", version: WORKBOOK_VERSION + 1, workbook: {} })), /newer version/);
	assert.throws(() => workbookFromFileText(JSON.stringify({ format: "gridline-workbook", workbook: {} })), /newer version/, "a file without a version is refused rather than guessed");
	const empty = workbookFromFileText(workbookToFileText(normalizeWorkbook(null, sequentialIDs())));
	assert.equal(empty.worksheets.length, 1);
});

test("normalizes pivot filters, dropping unusable ones and keeping at most ten", () => {
	const filters = [
		{ column: "region", operator: "equals", value: "West" },
		{ column: "sales", operator: "between", value: 1, valueTo: 9 },
		{ column: "", operator: "equals", value: "x" },
		{ operator: "equals" },
		"junk",
		...Array.from({ length: 12 }, (_, index) => ({ column: `c${index}`, operator: "is_blank" })),
	];
	const build = (pivotFilters) => normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "sheet", name: "Sheet", objects: [{
		id: "table", type: "connectedTable", view: { pivot: { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }], filters: pivotFilters } },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, () => "generated").worksheets[0].objects[0].view.pivot;
	const pivot = build(filters);
	assert.equal(pivot.filters.length, 10);
	assert.deepEqual(pivot.filters.slice(0, 2), [{ column: "region", operator: "equals", value: "West" }, { column: "sales", operator: "between", value: "1", valueTo: "9" }]);
	assert.equal("filters" in build([]), false, "an empty list is not stored");
	assert.equal("filters" in build("nope"), false);
});

test("keeps a raised pivot cell limit and drops any other value", () => {
	const build = (leafLimit) => normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "sheet", name: "Sheet", objects: [{
		id: "table", type: "connectedTable", view: { pivot: { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }], leafLimit } },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, () => "generated").worksheets[0].objects[0].view.pivot;
	assert.equal(build(2000).leafLimit, 2000);
	assert.equal("leafLimit" in build(500), false, "the default is not stored");
	assert.equal("leafLimit" in build(77), false);
});

test("a saved view keeps up to three further sort keys after a first sort", () => {
	const keep = (view) => normalizeWorkbook({ activeId: "a", worksheets: [{ id: "a", name: "A", source: "DB.S.T", view }] });
	const sheet = (workbook) => connectedTableForWorksheet(workbook.worksheets[0]).view;
	const thenBy = [{ column: "b", direction: "desc" }, { column: "a", direction: "asc" }, { column: "c", direction: "sideways" }, { column: "d" }, { column: "e" }];
	assert.deepEqual(sheet(keep({ sort: "a", thenBy })).thenBy, [{ column: "b", direction: "desc" }, { column: "c", direction: "asc" }, { column: "d", direction: "asc" }]);
	assert.deepEqual(sheet(keep({ sort: "", thenBy })).thenBy, []);
});

test("a saved view keeps the chosen search columns, without repeats or non-text entries, up to sixteen", () => {
	const keep = (view) => normalizeWorkbook({ activeId: "a", worksheets: [{ id: "a", name: "A", source: "DB.S.T", view }] });
	const sheet = (workbook) => connectedTableForWorksheet(workbook.worksheets[0]).view;
	assert.deepEqual(sheet(keep({ searchColumns: ["a", "b", "a", 5, ""] })).searchColumns, ["a", "b"]);
	assert.deepEqual(sheet(keep({})).searchColumns, [], "an older workbook searches the default columns");
	assert.equal(sheet(keep({ searchColumns: Array.from({ length: 20 }, (_, i) => `c${i}`) })).searchColumns.length, 16);
});

test("a worksheet keeps its chart dock's collapsed state and dragged height", () => {
	const load = (chartDock) => normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "a", worksheets: [{ id: "a", name: "A", objects: [], chartDock }] }).worksheets[0].chartDock;
	assert.deepEqual(load({ collapsed: true, height: 300.4 }), { collapsed: true, height: 300 });
	assert.deepEqual(load(undefined), { collapsed: false, height: 0 }, "an older workbook uses the default dock");
	assert.deepEqual(load({ collapsed: "yes", height: 5 }), { collapsed: false, height: 0 }, "nonsense is ignored");
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "a", worksheets: [{ id: "a", name: "A", objects: [], chartDock: { collapsed: true, height: 260 } }] });
	assert.deepEqual(serializeWorkbook(workbook).worksheets[0].chartDock, { collapsed: true, height: 260 });
});

test("a pivot worksheet remembers which worksheet it follows", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Pivot", source: "DB.S.T", followsWorksheetId: "data-1" });
	assert.equal(connectedTableForWorksheet(sheet).followsWorksheetId, "data-1");
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	assert.equal(serializeWorkbook(workbook).worksheets[0].objects[0].followsWorksheetId, "data-1");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ name: "Detail", source: "DB.S.T" })).followsWorksheetId, "", "other worksheets follow nothing");
	assert.equal(connectedTableForWorksheet(normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "a", worksheets: [{ id: "a", name: "A", objects: [] }] }).worksheets[0]).followsWorksheetId, "");
});

test("a worksheet made for a pivot is remembered as one", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Pivot", source: "DB.S.T", pivotSheet: true });
	assert.equal(connectedTableForWorksheet(sheet).pivotSheet, true);
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	assert.equal(serializeWorkbook(workbook).worksheets[0].objects[0].pivotSheet, true);
	assert.equal(connectedTableForWorksheet(normalizeWorkbook(serializeWorkbook(workbook)).worksheets[0]).pivotSheet, true, "after a reload");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ name: "Detail", source: "DB.S.T" })).pivotSheet, false);
});

test("a pivot worksheet remembers that its follow link is paused", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Pivot", source: "DB.S.T", followsWorksheetId: "data-1" });
	assert.equal(connectedTableForWorksheet(sheet).followPaused, false);
	connectedTableForWorksheet(sheet).followPaused = true;
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	const saved = serializeWorkbook(workbook);
	assert.equal(saved.worksheets[0].objects[0].followPaused, true);
	const reloaded = normalizeWorkbook(JSON.parse(JSON.stringify(saved)));
	assert.equal(connectedTableForWorksheet(reloaded.worksheets[0]).followPaused, true);
	assert.equal(connectedTableForWorksheet(reloaded.worksheets[0]).followsWorksheetId, "data-1");
});

test("a connected table remembers which connection it is on, by label only", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Detail", source: "DB.S.T", connection: "ANA @ org-east · READER" });
	assert.equal(connectedTableForWorksheet(sheet).connection, "ANA @ org-east · READER");
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	const saved = JSON.parse(JSON.stringify(serializeWorkbook(workbook)));
	assert.equal(saved.worksheets[0].objects[0].connection, "ANA @ org-east · READER");
	assert.equal(connectedTableForWorksheet(normalizeWorkbook(saved).worksheets[0]).connection, "ANA @ org-east · READER");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ name: "Detail", source: "DB.S.T" })).connection, "", "the main connection is the empty label");
	const odd = normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "a", worksheets: [{ id: "a", name: "A", objects: [{ type: "connectedTable", id: "t", connection: 5 }] }] });
	assert.equal(connectedTableForWorksheet(odd.worksheets[0]).connection, "", "a workbook from older versions or by hand cannot break it");
});

test("a connected table remembers a pinned time and drops one that is not a date", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Detail", source: "DB.S.T", asOf: "2026-12-18T09:14:00Z" });
	assert.equal(connectedTableForWorksheet(sheet).asOf, "2026-12-18T09:14:00.000Z");
	const saved = serializeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	assert.equal(saved.worksheets[0].objects[0].asOf, "2026-12-18T09:14:00.000Z");
	assert.equal(connectedTableForWorksheet(normalizeWorkbook(saved).worksheets[0]).asOf, "2026-12-18T09:14:00.000Z");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ index: 3, asOf: "not a time" })).asOf, "");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ index: 4 })).asOf, "");
});

test("a connected table keeps only the automatic refresh intervals the control offers", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Detail", source: "DB.S.T", autoRefreshMinutes: 15 });
	assert.equal(connectedTableForWorksheet(sheet).autoRefreshMinutes, 15);
	const saved = serializeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	assert.equal(connectedTableForWorksheet(normalizeWorkbook(saved).worksheets[0]).autoRefreshMinutes, 15);
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ index: 3, autoRefreshMinutes: 1 })).autoRefreshMinutes, 0, "a one-minute refresh is not offered");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ index: 4 })).autoRefreshMinutes, 0);
});

test("a pivot value keeps its variance settings only while it is a variance", () => {
	const load = (measures) => connectedTableForWorksheet(normalizeWorkbook({ version: 3, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["a"], columns: [], measures } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot.measures;
	const [variance, plain, previous, junk] = load([
		{ function: "sum", column: "x", showAs: "diffFromValue", compareTo: "__aggregate__sum__budget", direction: "lower", flagAbove: 10, tolerance: 1.5 },
		{ function: "sum", column: "y", showAs: "percentOfRow", compareTo: "__aggregate__sum__budget", direction: "lower", flagAbove: 10, tolerance: 1 },
		{ function: "sum", column: "z", showAs: "percentDiffFromPreviousColumn", flagAbove: 0 },
		{ function: "sum", column: "w", showAs: "diffFromValue", compareTo: 7, direction: "sideways", flagAbove: -5 },
	]);
	assert.deepEqual(variance, { function: "sum", column: "x", showAs: "diffFromValue", compareTo: "__aggregate__sum__budget", direction: "lower", flagAbove: 10, tolerance: 1.5 });
	assert.equal(plain.tolerance, undefined, "an on-plan band only while it is a variance");
	assert.equal(plain.compareTo, undefined);
	assert.equal(plain.direction, undefined);
	assert.equal(plain.flagAbove, undefined);
	assert.equal(previous.flagAbove, 0, "a threshold of zero flags every change");
	assert.equal(previous.compareTo, undefined);
	assert.deepEqual([junk.compareTo, junk.direction, junk.flagAbove], [undefined, undefined, undefined]);
});

test("a pivot value keeps a condition only when it names a column and an operator", () => {
	const load = (measures) => connectedTableForWorksheet(normalizeWorkbook({ version: 3, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["a"], columns: [], measures } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot.measures;
	const [kept, noColumn, list, range] = load([
		{ function: "sum", column: "x", when: { column: "status", operator: "equals", value: "Actual", extra: 1 } },
		{ function: "sum", column: "y", when: { operator: "equals", value: "a" } },
		{ function: "sum", column: "z", when: { column: "status", operator: "in_list", value: "a,b" } },
		{ function: "count", column: "", when: { column: "n", operator: "between", value: "1", valueTo: "9" } },
	]);
	assert.deepEqual(kept.when, { column: "status", operator: "equals", value: "Actual" });
	assert.equal(noColumn.when, undefined);
	assert.equal(list.when, undefined);
	assert.deepEqual(range.when, { column: "n", operator: "between", value: "1", valueTo: "9" });
});

test("a pivot keeps its fiscal year start only when it is not January", () => {
	const load = (fiscalStart) => connectedTableForWorksheet(normalizeWorkbook({ version: 3, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["a"], columns: [], measures: [{ function: "count", column: "" }], fiscalStart } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot;
	assert.equal(load(4).fiscalStart, 4);
	for (const value of [1, 0, 13, 4.5, "4", null, undefined]) assert.equal(load(value).fiscalStart, undefined, String(value));
});

test("a pivot value keeps the time calculations it shows values as", () => {
	const load = (showAs, sameDays) => connectedTableForWorksheet(normalizeWorkbook({ version: 3, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["a"], columns: [], measures: [{ function: "sum", column: "x", showAs, sameDays, direction: "lower" }] } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot.measures[0];
	for (const kind of ["yearToDate", "quarterToDate", "trailingTwelveMonths", "priorYear"]) {
		const measure = load(kind);
		assert.equal(measure.showAs, kind);
		assert.equal(measure.direction, undefined, "a running total has no favourable direction");
	}
	assert.equal(load("diffFromPriorYear").direction, "lower", "a change from last year can be favourable or not");
	assert.equal(load("lastDecade").showAs, undefined);
	assert.equal(load("priorYear", true).sameDays, true);
	assert.equal(load("yearToDate", true).sameDays, undefined, "only a comparison with last year has the same days");
});

test("keeps a ratio's denominator and a balance's rule across dates", () => {
	const workbook = normalizeWorkbook({ version: 2, worksheets: [{ objects: [{
		id: "t", type: "connectedTable", source: "DB.SCHEMA.TABLE",
		view: { pivot: { rows: ["region"], columns: [], measures: [
			{ function: "ratio", column: "sales", denominator: "orders" },
			{ function: "sum", column: "balance", timeRule: "last", timeColumn: "day" },
			{ function: "average", column: "balance", timeRule: "last", timeColumn: "day", denominator: "x" },
			{ function: "sum", column: "balance", timeRule: "median", timeColumn: "day" },
		] } },
	}] }] }, sequentialIDs());
	assert.deepEqual(connectedTableForWorksheet(workbook.worksheets[0]).view.pivot.measures, [
		{ function: "ratio", column: "sales", denominator: "orders" },
		{ function: "sum", column: "balance", timeRule: "last", timeColumn: "day" },
		{ function: "average", column: "balance" },
		{ function: "sum", column: "balance" },
	]);
});

test("a pivot that leaves partial periods out keeps the choice", () => {
	const load = (wholePeriods) => connectedTableForWorksheet(normalizeWorkbook({ version: 2, worksheets: [{ objects: [{ id: "t", type: "connectedTable", source: "DB.S.T", view: { pivot: { rows: ["d@month"], columns: [], measures: [{ function: "count", column: "" }], wholePeriods } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot.wholePeriods;
	assert.equal(load(true), true);
	assert.equal(load("yes"), undefined);
	assert.equal(load(false), undefined);
});

test("a pivot that keeps the latest whole periods keeps how many", () => {
	const load = (more) => connectedTableForWorksheet(normalizeWorkbook({ version: 2, worksheets: [{ objects: [{ id: "t", type: "connectedTable", source: "DB.S.T", view: { pivot: { rows: ["d@month"], columns: [], measures: [{ function: "count", column: "" }], ...more } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot.latestPeriods;
	assert.equal(load({ wholePeriods: true, latestPeriods: 2 }), 2);
	assert.equal(load({ latestPeriods: 2 }), undefined, "only with partial periods left out");
	for (const latestPeriods of [0, 121, "2", 1.5]) assert.equal(load({ wholePeriods: true, latestPeriods }), undefined);
});

test("keeps the other table a pivot value comes from, for a plain summary", () => {
	const workbook = normalizeWorkbook({ version: 2, worksheets: [{ objects: [{
		id: "t", type: "connectedTable", source: "DB.SCHEMA.SALES",
		view: { pivot: { rows: ["region"], columns: [], measures: [
			{ function: "sum", column: "target_sales", from: "DB.SCHEMA.TARGETS", name: "Sum of Target sales" },
			{ function: "ratio", column: "a", denominator: "b", from: "DB.SCHEMA.TARGETS" },
			{ function: "sum", column: "x", from: 7 },
		] } },
	}] }] }, sequentialIDs());
	assert.deepEqual(connectedTableForWorksheet(workbook.worksheets[0]).view.pivot.measures, [
		{ function: "sum", column: "target_sales", from: "DB.SCHEMA.TARGETS", name: "Sum of Target sales" },
		{ function: "ratio", column: "a", denominator: "b" },
		{ function: "sum", column: "x" },
	]);
});

test("a saved zoom is kept when it is a whole percentage from 50 to 200, otherwise 100", () => {
	const zoomOf = (zoom) => {
		const workbook = normalizeWorkbook({ activeId: "sheet-1", worksheets: [{ id: "sheet-1", name: "Zoomed", source: "PROD.ANALYTICS.ORDERS", view: { zoom } }] }, sequentialIDs());
		return connectedTableForWorksheet(workbook.worksheets[0]).view.zoom;
	};
	assert.equal(zoomOf(80), 80, "a level the list does not offer is kept");
	assert.equal(zoomOf("150"), 150);
	for (const bad of ["x", 20, 400, null, undefined]) assert.equal(zoomOf(bad), 100, String(bad));
});

test("a worksheet keeps its page setup, only what differs from the defaults", () => {
	const { normalizeWorkbook } = require("./workbook-model.js");
	const workbook = (print) => ({ version: 3, worksheets: [{ id: "w1", name: "Sheet", objects: [{ id: "t1", type: "connectedTable", source: "DB.S.T", view: { print } }] }], activeWorksheetId: "w1" });
	const viewOf = (result) => result.worksheets[0].objects[0].view;
	assert.deepEqual(viewOf(normalizeWorkbook(workbook({ paper: "a4", orientation: "landscape", gridlines: false, rowNumbers: true, fit: "width" }))).print, { paper: "a4", orientation: "landscape", gridlines: false, rowNumbers: true });
	assert.equal("print" in viewOf(normalizeWorkbook(workbook({ paper: "tabloid", fit: "width" }))), false, "nothing kept when nothing differs");
	assert.deepEqual(viewOf(normalizeWorkbook(workbook({ fit: "page", charts: false }))).print, { fit: "page", charts: false }, "fit to one page and printing without charts are kept");
});

test("a worksheet keeps its protection and what it still allows", () => {
	const workbook = (protection) => ({ version: 3, worksheets: [{ id: "w1", name: "Sheet", ...(protection === undefined ? {} : { protection }), objects: [{ id: "t1", type: "connectedTable", source: "DB.S.T" }] }], activeWorksheetId: "w1" });
	assert.deepEqual(normalizeWorkbook(workbook({ formats: true, password: "x" })).worksheets[0].protection, { formats: true, calculated: false });
	assert.equal("protection" in normalizeWorkbook(workbook(undefined)).worksheets[0], false);
	assert.equal("protection" in normalizeWorkbook(workbook("yes")).worksheets[0], false);
	const { serializeWorkbook } = require("./workbook-model.js");
	const saved = serializeWorkbook(normalizeWorkbook(workbook({ calculated: true })));
	assert.deepEqual(saved.worksheets[0].protection, { formats: false, calculated: true }, "saving keeps it");
	assert.deepEqual(normalizeWorkbook(JSON.parse(JSON.stringify(saved))).worksheets[0].protection, { formats: false, calculated: true }, "and loading it back");
});

test("a table's named views are kept through saving and reading back, shaped and at most twenty", () => {
	const sheet = createWorksheet(1, sequentialIDs());
	const table = connectedTableForWorksheet(sheet);
	assert.deepEqual(table.savedViews, []);
	table.savedViews = [
		{ id: "v1", name: "Southeast DM", definition: { filters: [{ column: "region", operator: "equals", value: "Southeast" }], sort: "net_sales", direction: "desc" } },
		{ id: "", name: "No id", definition: {} },
		{ id: "v2", name: "Bad definition", definition: [] },
		...Array.from({ length: 30 }, (_, index) => ({ id: `x${index}`, name: `Extra ${index}`, definition: {} })),
	];
	const saved = serializeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] });
	const views = connectedTableForWorksheet(normalizeWorkbook(saved).worksheets[0]).savedViews;
	assert.equal(views.length, 20);
	assert.deepEqual(views[0], { id: "v1", name: "Southeast DM", definition: { filters: [{ column: "region", operator: "equals", value: "Southeast" }], sort: "net_sales", direction: "desc" } });
	assert.ok(!views.some((view) => view.name === "No id" || view.name === "Bad definition"));
});

test("a pivot value is the same value once the workbook is saved and opened again", () => {
	const { measureIdentity } = require("./chart-model.js");
	// As the pivot panel makes them: a plain sum, and a variance that is better higher.
	const drafted = [
		{ function: "sum", column: "net_sales", format: "automatic", showAs: "normal", decimals: null },
		{ function: "sum", column: "net_sales", format: "automatic", showAs: "diffFromValue", compareTo: "target", direction: "higher", flagAbove: null },
	];
	const workbook = normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "sheet", name: "Sheet", objects: [{
		id: "table", type: "connectedTable", source: "DB.SCHEMA.TABLE", view: { pivot: { rows: ["region"], columns: [], measures: drafted } },
	}], activeObjectId: "table" }], activeWorksheetId: "sheet" }, sequentialIDs());
	const reopened = connectedTableForWorksheet(workbook.worksheets[0]).view.pivot.measures;
	assert.deepEqual(reopened.map(measureIdentity), drafted.map(measureIdentity), "colour rules, charts and notes keyed by a value find it after a reload");
});

test("a worksheet's restricted columns are kept, and so are those of a sheet made from it", () => {
	const layout = { order: ["name", "pay"], hidden: ["pay"], pinned: [], widths: {}, restricted: ["pay", "pay", 7] };
	const sheet = createDetailWorksheet({ index: 2, name: "Pivot", source: "DB.S.T", columnLayout: layout });
	assert.deepEqual(connectedTableForWorksheet(sheet).columnLayout.restricted, ["pay"]);
	const saved = normalizeWorkbook(JSON.parse(JSON.stringify(serializeWorkbook(normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] })))));
	assert.deepEqual(connectedTableForWorksheet(saved.worksheets[0]).columnLayout.restricted, ["pay"], "saved and read back");
	assert.equal(connectedTableForWorksheet(createDetailWorksheet({ index: 3, columnLayout: { ...layout, restricted: [] } })).columnLayout.restricted, undefined, "none is no list");
});

test("a workbook keeps a pivot's raised cell limit, and only those offered", () => {
	const kept = (leafLimit) => normalizeWorkbook({ version: WORKBOOK_VERSION, worksheets: [{ id: "w", name: "Sheet", objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }], leafLimit } } }] }] }).worksheets[0].objects[0].view.pivot.leafLimit;
	assert.deepEqual([500, 5000, 10_000, 25_000, 100_000, 100_001, "25000"].map(kept), [undefined, 5000, 10_000, 25_000, 100_000, undefined, undefined]);
});

// firstrun (round 29): a pivot sorted by Sep 2026 came back sorted by its total.
test("a pivot sorted by one column, and its other choices, are kept", () => {
	const load = (more) => connectedTableForWorksheet(normalizeWorkbook({ version: 3, worksheets: [{ objects: [{ id: "t", type: "connectedTable", view: { pivot: { rows: ["region"], columns: ["day@month"], measures: [{ function: "sum", column: "x" }], ...more } } }] }] }, sequentialIDs()).worksheets[0]).view.pivot;
	const rowRule = { measureIndex: 0, direction: "desc", limit: 0, operator: "", value: 0 };
	const columnSort = { key: "c9", label: "Sep 2026", measureIndex: 0, direction: "desc" };
	assert.deepEqual(load({ rowRule, columnSort }).columnSort, columnSort);
	assert.equal(load({ columnSort }).columnSort, undefined, "it needs the rule it goes with");
	assert.equal(load({ rowRule, columnSort: { ...columnSort, direction: "asc" } }).columnSort, undefined, "the rule was changed since");
	assert.equal(load({ rowRule, columnSort: { label: "Sep 2026" } }).columnSort, undefined);
	assert.equal(load({ rowRule: { ...rowRule, limit: 100, shownDirection: "asc" } }).rowRule.limit, 100);
	assert.equal(load({ rowRule: { ...rowRule, limit: 3 } }).rowRule.limit, 3, "any number of rows is kept");
	for (const limit of [-1, 2.5, 101, "x"]) assert.equal(load({ rowRule: { ...rowRule, limit } }).rowRule.limit, 0, String(limit));
	assert.equal(load({ rowRule: { ...rowRule, limit: 5, shownDirection: "asc" } }).rowRule.shownDirection, "asc");
	assert.equal(load({ flat: true }).flat, true);
	assert.equal(load({ measures: [{ function: "sum", column: "x", showAs: "rankLargest" }] }).measures[0].showAs, "rankLargest");
	const fields = load({ rows: ["a", "b", "c", "d"], columns: ["e", "f", "g"] });
	assert.deepEqual([fields.rows.length, fields.columns.length], [4, 2], "four row fields, and six fields in all");
	assert.equal(load({ rows: ["a"], columns: ["e", "f", "g"] }).columns.length, 3);
});

test("closed pivot groups are saved with the workbook", () => {
	const sheet = createDetailWorksheet({ index: 2, name: "Pivot", source: "DB.S.T", pivotSheet: true });
	connectedTableForWorksheet(sheet).pivotCollapsed = ["[\"West\"]", 7, "x".repeat(2000)];
	const workbook = { version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] };
	const saved = JSON.parse(JSON.stringify(serializeWorkbook(workbook)));
	assert.deepEqual(connectedTableForWorksheet(normalizeWorkbook(saved).worksheets[0]).pivotCollapsed, ["[\"West\"]"]);
	connectedTableForWorksheet(sheet).pivotCollapsed = [];
	assert.equal("pivotCollapsed" in serializeWorkbook(workbook).worksheets[0].objects[0], false);
});

// firstrun (round 33): earlier versions put the data sheet's filters on a finished pivot.
test("a pivot saved out of date by its data sheet's filters opens with the filters it was built with", () => {
	const west = [{ column: "region", operator: "equals", value: "West" }];
	const pivot = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
	const open = (table) => connectedTableForWorksheet(normalizeWorkbook({ version: WORKBOOK_VERSION, activeWorksheetId: "p", worksheets: [{ id: "p", name: "Pivot", activeObjectId: "t", objects: [{ id: "t", type: "connectedTable", source: "DB.S.T", followsWorksheetId: "data", view: { filters: west, pivot }, pivotBuiltOver: { search: "", searchColumns: [], filters: [] }, ...table }] }] }).worksheets[0]).view.filters;
	assert.deepEqual(open({}), []);
	assert.equal(open({ followPaused: true }).length, 1, "a filter of its own goes on waiting for Update");
	assert.equal(open({ pivotBuiltOver: undefined }).length, 1, "one that was up to date keeps what it has");
	assert.equal(open({ view: { filters: west } }).length, 1, "with no pivot there is nothing to keep");
});

test("what an out-of-date pivot was built over is saved, and nothing when it is its view's own rows", () => {
	const sheet = createWorksheet(1, sequentialIDs());
	const workbook = { version: WORKBOOK_VERSION, activeWorksheetId: sheet.id, worksheets: [sheet] };
	const table = connectedTableForWorksheet(sheet);
	const west = [{ column: "region", operator: "equals", value: "West" }];
	const saved = () => serializeWorkbook(workbook).worksheets[0].objects[0];
	table.pivotBuiltOver = { search: "", searchColumns: [], filters: [] };
	assert.equal("pivotBuiltOver" in saved(), false, "opening a workbook and building its pivot changes nothing in its file");
	table.view.filters = west;
	assert.deepEqual(saved().pivotBuiltOver, { search: "", searchColumns: [], filters: [] });
	const reopened = normalizeWorkbook(serializeWorkbook(workbook));
	assert.deepEqual(connectedTableForWorksheet(reopened.worksheets[0]).pivotBuiltOver, { search: "", searchColumns: [], filters: [] });
	const old = serializeWorkbook(workbook);
	delete old.worksheets[0].objects[0].pivotBuiltOver;
	assert.equal(connectedTableForWorksheet(normalizeWorkbook(old).worksheets[0]).pivotBuiltOver, null, "an older workbook still opens");
});
