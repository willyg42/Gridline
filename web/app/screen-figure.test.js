import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ state }, { screenFigure }, { pivotRequest }] = await loadBrowserModules(["./state.js", "./screen-figure.js", "./pivot-panel.js"]);

const columns = [
	{ key: "region", label: "Region", type: "text" },
	{ key: "status", label: "Status", type: "status" },
	{ key: "sales", label: "Sales", type: "number" },
];
const view = () => ({ search: "", searchColumns: [], filters: [] });
const measures = [{ function: "count", column: "" }, { function: "sum", column: "sales" }, { function: "average", column: "sales" }, { function: "min", column: "sales" }, { function: "max", column: "sales" }];
const functions = { COUNTIFS: "count", SUMIFS: "sum", AVERAGEIFS: "average", MINIFS: "min", MAXIFS: "max" };

// summed is what a group of these rows comes to.
const summed = (rows) => ({
	count: rows.length, sum: rows.reduce((total, row) => total + row.sales, 0),
	average: rows.reduce((total, row) => total + row.sales, 0) / rows.length,
	min: Math.min(...rows.map((row) => row.sales)), max: Math.max(...rows.map((row) => row.sales)),
});
const keyOf = (measure) => `__aggregate__${measure.function}__${measure.column || "rows"}`;

// pivotOf is a pivot's result over random rows, with the marks a server puts
// where it hides: every group below the limit, and some others with them.
// `answers` holds what it shows at each place, by "region|status".
function pivotOf(rows, pivot, below, random) {
	const answers = new Map();
	// A place is hidden or not once, however many parts of the result hold it.
	const marks = new Map();
	const level = (fields) => {
		const groups = new Map();
		for (const row of rows) {
			const key = JSON.stringify(fields.map((field) => row[field]));
			groups.set(key, [...(groups.get(key) || []), row]);
		}
		return [...groups.values()].map((members) => {
			const at = ["region", "status"].map((field) => (fields.includes(field) ? members[0][field] : "")).join("|");
			if (!marks.has(at)) marks.set(at, members.length < below || random() < 0.15);
			const hidden = marks.get(at);
			const values = summed(members);
			const line = Object.fromEntries(fields.map((field) => [field, members[0][field]]));
			for (const measure of pivot.measures) line[keyOf(measure)] = hidden ? "hidden" : values[measure.function];
			answers.set(at, hidden ? null : values);
			return line;
		});
	};
	const part = (fields) => ({ columns: [...columns, ...pivot.measures.map((measure) => ({ key: keyOf(measure), type: "number" }))], rows: level(fields), truncated: false });
	const all = [...pivot.rows, ...pivot.columns];
	const result = { leaf: part(all), rowTotals: part(pivot.rows), columnTotals: part(pivot.columns), grandTotal: part([]) };
	return { result, answers };
}

// workbook puts a hiding pivot of the table on one sheet and a blank sheet on
// screen, the pivot read as it stands.
const sheet = (id, name, table) => ({ id, name, type: "data", objects: [Object.assign(table, { id: "table", type: "connectedTable" })], activeObjectId: "table" });
function workbook(pivot, result, collapsed = new Set()) {
	const table = { source: "DB.S.T", columnLayout: { order: columns.map((column) => column.key) }, calculatedColumns: [], view: { ...view(), pivot }, runtime: { ...view(), pivot, pivotResult: result, pivotCollapsed: collapsed, pivotStale: false, availableColumns: columns, page: { columns, rows: [] }, calculatedColumns: [] } };
	state.worksheets = [sheet("data", "Data", table), sheet("report", "Report", { source: "gridline:blank", view: view() })];
	state.activeWorksheetId = "report";
	result.askedAs = { request: JSON.stringify(pivotRequest(view(), { source: table.source, calculatedColumns: [], worksheets: state.worksheets, columnLayout: table.columnLayout, pivot })), whole: true, asOf: "" };
	return table;
}

const letters = { region: "A", status: "B", sales: "C" };
function ask(name, criteria) {
	const range = (key) => `'Data'!${letters[key]}:${letters[key]}`;
	const pairs = Object.entries(criteria).map(([key, value]) => `${range(key)}, "${value}"`);
	const expression = `=${name}(${name === "COUNTIFS" ? "" : `${range("sales")}, `}${pairs.join(", ")})`;
	const conditions = Object.entries(criteria).map(([key, value]) => ({ column: letters[key], criterion: value }));
	return screenFigure(expression, { sheet: "data", conditions, sum: name === "COUNTIFS" ? conditions[0].column : "C" });
}

function seeded(seed) {
	let value = seed;
	return () => { value = (value * 48271) % 2147483647; return value / 2147483647; };
}

const regions = ["West", "East", "North", "South"];
const statuses = ["Open", "Closed", "Held"];
const randomRows = (random) => Array.from({ length: 5 + Math.floor(random() * 80) }, () => ({ region: regions[Math.floor(random() ** 2 * 4)], status: statuses[Math.floor(random() ** 2 * 3)], sales: 1 + Math.floor(random() * 100000) }));

// shownAt says, apart from the module, whether the pivot's layout draws a figure there.
function shownAt(pivot, collapsed, region, status) {
	const rows = pivot.rows.length;
	const given = { region, status };
	const rowsNamed = pivot.rows.filter((field) => given[field]).length;
	const columnNamed = pivot.columns.length && given[pivot.columns[0]];
	if (!rowsNamed) return columnNamed && (!rows || pivot.grandTotalRow !== false) ? true : false;
	if (pivot.columns.length && !columnNamed && pivot.grandTotalColumn === false) return false;
	const outer = JSON.stringify([given[pivot.rows[0]]]);
	if (rowsNamed < rows) return pivot.subtotals !== false;
	return rows < 2 || !collapsed.has(outer);
}

test("figures formulas show are a subset of what the pivot shows, over random tables and limits", () => {
	const random = seeded(7);
	const shapes = [
		{ rows: ["region"], columns: [] }, { rows: [], columns: ["region"] }, { rows: ["region"], columns: ["status"] },
		{ rows: ["region", "status"], columns: [] }, { rows: ["status", "region"], columns: [] },
	];
	let figures = 0;
	for (let trial = 0; trial < 600; trial += 1) {
		const below = 2 + (trial % 10);
		const shape = shapes[Math.floor(random() * shapes.length)];
		const pivot = { ...structuredClone(shape), measures: structuredClone(measures), hideBelow: below, ...(random() < 0.3 ? { subtotals: false } : {}), ...(random() < 0.3 ? { grandTotalRow: false } : {}), ...(random() < 0.3 ? { grandTotalColumn: false } : {}) };
		const rows = randomRows(random);
		const { result, answers } = pivotOf(rows, pivot, below, random);
		const collapsed = new Set(pivot.rows.length > 1 ? result.leaf.rows.filter(() => random() < 0.2).map((line) => JSON.stringify([line[pivot.rows[0]]])) : []);
		workbook(pivot, result, collapsed);
		for (const region of ["", ...regions]) {
			for (const status of ["", ...statuses]) {
				const criteria = { ...(region ? { region } : {}), ...(status ? { status } : {}) };
				if (!region && !status) continue;
				for (const [name, fn] of Object.entries(functions)) {
					const value = ask(name, criteria);
					const fields = Object.keys(criteria);
					const all = [...pivot.rows, ...pivot.columns];
					const prefix = pivot.rows.filter((field) => fields.includes(field)).length;
					// The groupings a pivot totals: its first row fields, its column field, or both.
					const grouped = fields.every((field) => all.includes(field))
						&& pivot.rows.slice(0, prefix).every((field) => fields.includes(field))
						&& (pivot.columns.every((field) => fields.includes(field)) ? prefix + pivot.columns.length : prefix) === fields.length;
					const truth = answers.get(`${region}|${status}`);
					// Subtotals of the outer row field alone are worked out from the leaves shown.
					const derived = grouped && prefix && prefix < pivot.rows.length;
					if (!grouped || !shownAt(pivot, collapsed, region, status)) assert.equal(value, null, `trial ${trial} ${name} ${JSON.stringify(criteria)} is not shown`);
					else if (!derived) {
						assert.equal(value, truth ? truth[fn] : null, `trial ${trial} ${name} ${JSON.stringify(criteria)}`);
						if (value !== null) {
							assert.ok(rows.filter((row) => fields.every((field) => row[field] === criteria[field])).length >= below, "never of a small group");
							figures += 1;
						}
					} else if (value !== null) {
						// Added up in the page only from values none of which is hidden.
						const under = result.leaf.rows.filter((line) => fields.every((field) => line[field] === criteria[field]));
						assert.ok(under.every((line) => line[keyOf(measures[0])] !== "hidden"), "no hidden value under it");
					}
				}
			}
		}
	}
	assert.ok(figures > 500, `the property is not empty: ${figures} figures shown`);
});

const rows = [...Array(12)].map((_, at) => ({ region: at < 9 ? "West" : "East", status: "Open", sales: at + 1 }));
function plain(change = {}) {
	const pivot = { rows: ["region"], columns: [], measures: structuredClone(measures), hideBelow: 5, ...change };
	const { result } = pivotOf(rows, pivot, 5, () => 1);
	return { pivot, result, table: workbook(pivot, result) };
}

test("a large group the pivot shows is given, a small one is not", () => {
	plain();
	assert.equal(ask("COUNTIFS", { region: "West" }), 9);
	assert.equal(ask("SUMIFS", { region: "=west" }), 45);
	assert.equal(ask("COUNTIFS", { region: "East" }), null);
	// Spaces are part of a criterion: the server matches none of these rows.
	for (const spaced of ["West ", " West"]) assert.equal(ask("COUNTIFS", { region: spaced }), null, spaced);
});

test("only a plain equality, alone in its cell, is answered", () => {
	plain();
	for (const criterion of ["W*", "We?t", "<>West", ">East", "~West", "", "=", "5"]) assert.equal(ask("COUNTIFS", { region: criterion }), null, criterion);
	const question = { sheet: "data", conditions: [{ column: "A", criterion: "West" }], sum: "A" };
	for (const expression of [`=COUNTIFS('Data'!A:A,"West")-1`, `=IFERROR(COUNTIFS('Data'!A:A,"West"),0)`, `=COUNTIFS('Data'!A:A,"We"&"st")`, `=COUNTIFS('Data'!A:A,"West")+COUNTIFS('Data'!A:A,"East")`]) {
		assert.equal(screenFigure(expression, question), null, expression);
	}
});

test("a count is given only when the pivot shows a count, and a value only as it is", () => {
	plain({ measures: [{ function: "sum", column: "sales" }] });
	assert.equal(ask("COUNTIFS", { region: "West" }), null);
	assert.equal(ask("SUMIFS", { region: "West" }), 45);
	plain({ measures: [{ function: "sum", column: "sales", showAs: "percentOfGrand" }] });
	assert.equal(ask("SUMIFS", { region: "West" }), null);
});

test("a pivot that is out of date, changed, narrowed or cut short gives nothing", () => {
	const changes = [
		(table) => { table.runtime.pivotStale = true; },
		(table) => { table.runtime.pivotResult = null; },
		(table) => { table.runtime.pivot = { ...table.runtime.pivot, hideBelow: 10 }; },
		(table) => { table.runtime.filters = [{ column: "status", operator: "equals", value: "Open" }]; },
		(table) => { table.runtime.search = "West"; },
		(table) => { table.runtime.calculatedColumns = [{ key: "__calculated__1", name: "Double", formula: "[Sales]*2" }]; },
		(table) => { table.asOf = "2026-01-01T00:00:00Z"; },
		(table) => { table.runtime.pivotResult.askedAs.whole = false; },
		(table) => { table.runtime.pivotResult.leaf.truncated = true; },
	];
	for (const [at, change] of changes.entries()) {
		const { table } = plain();
		change(table);
		assert.equal(ask("COUNTIFS", { region: "West" }), null, `change ${at}`);
	}
});

test("a pivot built over filtered rows gives nothing to a formula over all rows", () => {
	const { table, pivot, result } = plain();
	const filters = [{ column: "status", operator: "equals", value: "Open" }];
	table.runtime.filters = filters;
	result.askedAs.request = JSON.stringify(pivotRequest({ ...view(), filters }, { source: table.source, calculatedColumns: [], worksheets: state.worksheets, columnLayout: table.columnLayout, pivot }));
	assert.equal(ask("COUNTIFS", { region: "West" }), null);
});

test("two hiding pivots of one table give figures only when they are alike", () => {
	const { table } = plain();
	const copy = { ...table, runtime: { ...table.runtime, pivotResult: null } };
	state.worksheets.push(sheet("copy", "Copy", copy));
	assert.equal(ask("COUNTIFS", { region: "West" }), 9);
	copy.runtime.pivot = { ...table.runtime.pivot, rows: ["status"] };
	assert.equal(ask("COUNTIFS", { region: "West" }), null);
});
