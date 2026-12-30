import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [values, { state }, { sheetReader }, { tableCells, forgetSheetCells }, { forgetSheetTotals }, { blankSheetPage }, { forgetSpills, extentOf }, { questionHooks }, { forgetDescribedColumns }] = await loadBrowserModules([
	"./cell-values.js", "./state.js", "./sheet-references.js", "./sheet-cells.js", "./sheet-totals.js", "./blank-sheet-model.js", "./list-spill.js", "./warehouse-questions.js", "./described-columns.js",
]);
const sep = "\u001f";
const wait = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));
const columns = [{ key: "region", label: "Region", type: "text" }, { key: "net", label: "Net sales", type: "currency" }, { key: "secret", label: "Secret", type: "text" }];

const tableSheet = (layout = { order: ["region", "net"], hidden: [] }) => ({
	id: "Orders", name: "Orders", activeObjectId: "t",
	objects: [{ id: "t", type: "connectedTable", source: "DB.S.ORDERS", columnLayout: layout, view: { pageSize: 10, sort: "", direction: "asc", thenBy: [], search: "west", searchColumns: [], filters: [{ column: "region", operator: "equals", value: "x" }] }, values: {}, formulas: {} }],
});

// serve answers query sessions over `total` rows, noting the definitions.
function serve(t, { total = 3 } = {}) {
	const seen = { sessions: [], pages: 0 };
	const before = { fetch: globalThis.fetch, worksheets: state.worksheets, page: state.page, source: state.source, active: state.activeWorksheetId };
	globalThis.fetch = async (url, init = {}) => {
		if (String(url).startsWith("/api/v1/source-columns")) return { ok: true, status: 200, json: async () => ({ columns }) };
		if (String(url).startsWith("/api/v1/source-info")) return { ok: true, status: 200, json: async () => ({ source: "DB.S.ORDERS" }) };
		if (init.method === "POST" && String(url).endsWith("/query-sessions")) {
			seen.sessions.push(JSON.parse(init.body));
			return { ok: true, status: 201, json: async () => ({ id: `s${seen.sessions.length}`, expiresAt: "" }) };
		}
		seen.pages += 1;
		const definition = seen.sessions.at(-1);
		const from = Number(new URL(url, "http://x").searchParams.get("cursor") || 0);
		const count = Math.max(0, Math.min(definition.limit, total - from));
		return { ok: true, status: 200, json: async () => ({
			columns: columns.filter((column) => definition.columns.includes(column.key)),
			rows: Array.from({ length: count }, (_, at) => ({ region: `R${from + at + 1}`, net: `${from + at + 1}.50`, secret: "s" })),
			nextCursor: from + count < total ? String(from + count) : "",
		}) };
	};
	fakeActions({});
	t.after(() => {
		forgetSheetCells();
		forgetDescribedColumns();
		forgetSheetTotals();
		forgetSpills();
		Object.assign(state, { worksheets: before.worksheets, page: before.page, source: before.source, activeWorksheetId: before.active });
		globalThis.fetch = before.fetch;
	});
	return seen;
}

function onScreen(formulas, typed = {}, layout) {
	const page = blankSheetPage({ rows: 60, columns: 8 });
	Object.assign(state, {
		source: "gridline:sheet", page, pageRowNumbers: page.rows.map((_, row) => row + 1), activeWorksheetId: "Report", columnLayout: {}, availableColumns: page.columns,
		values: typed, formulas, formats: {}, names: [], formulaValueCache: new Map(),
		worksheets: [{ id: "Report", name: "Report", activeObjectId: "r", objects: [{ id: "r", type: "connectedTable", source: "gridline:sheet", values: typed, formulas }] }, tableSheet(layout)],
	});
	forgetSpills();
}

const shown = (row, column) => { forgetSpills(); state.formulaValueCache.clear(); return values.getCellValue(row - 1, column); };

test("a list waits, then fills the cells below and to the right, and other formulas read them", async (t) => {
	const seen = serve(t);
	onScreen({ [`sheet:2${sep}A`]: { expression: "=SORT(Orders!A:B, 2, -1)" }, [`sheet:1${sep}D`]: { expression: "=A3" }, [`sheet:1${sep}E`]: { expression: "=SUM(B2:B9)" } });
	assert.equal(shown(2, 0), "#BUSY!");
	assert.equal(shown(1, 3), "#BUSY!", "a formula reading where the list will be waits");
	await wait();
	assert.equal(shown(2, 0), "R1");
	assert.equal(shown(3, 0), "R2");
	assert.equal(shown(2, 1), 1.5, "numbers, not their text");
	assert.equal(shown(1, 3), "R2");
	assert.equal(shown(1, 4), 1.5 + 2.5 + 3.5);
	assert.equal(shown(5, 0), undefined, "nothing past the end of the list");
	const [{ sort, direction, filters, search, columns: asked }] = seen.sessions;
	assert.deepEqual({ sort, direction, filters, search, asked }, { sort: "net", direction: "desc", filters: [], search: "", asked: ["region", "net"] }, "every row, whatever that sheet filters");
	// Another worksheet reads the list too.
	const reader = sheetReader(state.worksheets, { tables: tableCells });
	assert.deepEqual(reader.range("Report", "A2", "A4"), ["R1", "R2", "R3"]);
});

test("a cell in the way makes it #SPILL!, and clearing it lets the list in", async (t) => {
	serve(t);
	const typed = { [`sheet:3${sep}A`]: "keep" };
	onScreen({ [`sheet:2${sep}A`]: { expression: "=UNIQUE(Orders!A:A)" } }, typed);
	shown(2, 0);
	await wait();
	assert.equal(shown(2, 0), "#SPILL!");
	assert.match(values.listAt(1, 0).reason.summary, /A3 is in the way/);
	assert.equal(shown(3, 0), "keep");
	assert.equal(shown(4, 0), undefined, "no part of a blocked list shows");
	delete typed[`sheet:3${sep}A`];
	assert.equal(shown(3, 0), "R2");
});

test("a list past its most rows is cut and says so; TAKE is not", async (t) => {
	const seen = serve(t, { total: 2500 });
	onScreen({ [`sheet:1${sep}A`]: { expression: "=UNIQUE(Orders!A:A)" }, [`sheet:1${sep}C`]: { expression: "=TAKE(Orders!A:A, 5)" } });
	shown(1, 0);
	shown(1, 2);
	await wait(900);
	assert.equal(shown(1, 0), "R1");
	assert.equal(values.listAt(0, 0).cut, true);
	assert.equal(values.listAt(0, 0).rows, 1000);
	assert.match(values.listNote(0, 0), /first 1,000 rows/);
	assert.equal(values.listAt(0, 2).rows, 5);
	assert.equal(values.listAt(0, 2).cut, false);
	assert.ok(seen.pages <= 3, "two pages of 500 and one of 25, no more");
});

test("a cut list says of how many rows: the table's count, or a count of those that match", async (t) => {
	serve(t, { total: 2500 });
	const counted = [];
	const reading = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		if (!String(url).startsWith("/api/v1/matching-count")) return reading(url, init);
		counted.push(JSON.parse(init.body));
		return { ok: true, status: 200, json: async () => ({ rows: 38_791_941 }) };
	};
	onScreen({ [`sheet:1${sep}A`]: { expression: "=SORT(FILTER(Orders!A:A, Orders!B:B>1), 1)" }, [`sheet:1${sep}C`]: { expression: "=SORT(Orders!A:A)" } });
	state.worksheets[1].objects[0].runtime = { page: { approximateRows: 1_248_395_172 } };
	shown(1, 0);
	shown(1, 2);
	await wait(900);
	shown(1, 0);
	assert.match(values.listNote(0, 0), /first 1,000 of 38,791,941 rows/);
	assert.match(values.listNote(0, 2), /first 1,000 of 1,248,395,172 rows/);
	assert.equal(counted.length, 1, "only the filtered list is counted");
	assert.equal(counted[0].filters[0].column, "net");
});

test("how far the lists reach leaves out each formula's own cell", () => {
	const spills = { boxes: [{ top: 1, left: 1, height: 1, width: 3 }, { top: 5, left: 0, height: 10, width: 1 }] };
	assert.deepEqual(extentOf(spills), { row: 14, column: 3 });
	assert.deepEqual(extentOf(spills, 1, 1), { row: 0, column: -1 });
	assert.deepEqual(extentOf(spills, 0, 0), { row: 14, column: 0 });
});

test("a restricted column of the kept list is refused", async (t) => {
	serve(t);
	const layout = { order: ["region", "net", "secret"], hidden: ["secret"], restricted: ["secret"] };
	onScreen({ [`sheet:1${sep}A`]: { expression: "=TAKE(Orders!A:B, 3)", listSpan: ["region", "secret"] } }, {}, layout);
	assert.equal(shown(1, 0), "#REF!");
	assert.match(values.listAt(0, 0).reason.summary, /restricted/);
});

test("no figure is worked out from a list cut to its first rows", async (t) => {
	serve(t, { total: 2500 });
	const typed = {};
	onScreen({
		[`sheet:1${sep}A`]: { expression: "=UNIQUE(Orders!A:A)" }, [`sheet:1${sep}D`]: { expression: "=COUNTA(A:A)" }, [`sheet:2${sep}D`]: { expression: "=COUNTA(A1:A1000)" },
		[`sheet:3${sep}D`]: { expression: "=COUNTA(A1:A999)" }, [`sheet:4${sep}D`]: { expression: "=D1*2" }, [`sheet:5${sep}D`]: { expression: "=SUM(D1:D2)" }, [`sheet:6${sep}D`]: { expression: `=COUNTIF(A:A, "R1")` },
		[`sheet:7${sep}D`]: { expression: "=A1000" },
	}, typed);
	shown(1, 0);
	await wait(900);
	const page = blankSheetPage({ rows: 1000, columns: 8 });
	Object.assign(state, { page, pageRowNumbers: page.rows.map((_, row) => row + 1), availableColumns: page.columns });
	for (const row of [1, 2, 4, 5, 6]) assert.equal(shown(row, 3), "#CALC!", `D${row}`);
	assert.match(values.errorReason("#CALC!", state.formulas[`sheet:6${sep}D`]).summary, /cut to its first 1,000 rows/);
	assert.equal(shown(3, 3), 999, "a range that stops above the list's last row is the cells it names");
	assert.equal(shown(7, 3), "R1000", "one cell of it is that value");
	const reader = sheetReader(state.worksheets, { tables: tableCells });
	assert.throws(() => reader.range("Report", "A", "A"), /#CALC!/);
	assert.throws(() => reader.range("Report", "A1", "B2000"), /#CALC!/);
	assert.equal(reader.range("Report", "A1", "A3").length, 3);
	assert.throws(() => reader.reference("Report", "D1"), /#CALC!/, "and so does another sheet that reads the figure");
	assert.ok(values.cutListUnder({ top: 1, bottom: 1000, left: 0, right: 0 }));
	assert.equal(values.cutListUnder({ top: 1, bottom: 10, left: 0, right: 0 }), null);
});

test("a list's read of the table is told to Query history", async (t) => {
	serve(t);
	const told = [];
	const before = questionHooks.onQuestion;
	questionHooks.onQuestion = (question) => told.push(question);
	t.after(() => { questionHooks.onQuestion = before; });
	onScreen({ [`sheet:1${sep}A`]: { expression: "=UNIQUE(Orders!A:A)" } });
	shown(1, 0);
	await wait();
	const listed = told.filter((question) => question.question === "List formula");
	assert.equal(listed.length, 1);
	assert.deepEqual(listed[0].columns, ["region"]);
	assert.equal(listed[0].of.sheet, "Orders");
	assert.equal(listed[0].of.columns.find((column) => column.key === "net").label, "Net sales", "named as that sheet names them, though it was never drawn");
});

test("a count by a condition on a table whose pivot hides small groups reads hidden, and so does what reads it", async (t) => {
	serve(t);
	onScreen({
		[`sheet:1${sep}A`]: { expression: '=COUNTIF(Orders!A:A, "R1")' },
		[`sheet:2${sep}A`]: { expression: "=IFERROR(A1*2, 0)" },
		[`sheet:3${sep}A`]: { expression: "=SUM(A1:A2)" },
	});
	state.worksheets[1].objects[0].view.pivot = { hideBelow: 20 };
	assert.equal(shown(1, 0), "hidden");
	assert.equal(shown(2, 0), "hidden");
	assert.equal(shown(3, 0), "hidden");
});

test("a count by a condition reads hidden though every row of the table is here", async (t) => {
	serve(t);
	const typed = { [`sheet:1${sep}A`]: { expression: "=Orders!A1" }, [`sheet:2${sep}A`]: { expression: '=COUNTIF(Orders!A:A, "R1")' } };
	onScreen(typed);
	shown(1, 0);
	shown(2, 0);
	await wait();
	assert.equal(shown(1, 0), "R1");
	assert.equal(shown(2, 0), 1);
	state.worksheets[1].objects[0].view.pivot = { hideBelow: 5 };
	assert.equal(shown(2, 0), "hidden");
});

// serveTotals is serve with the totals of a session answered too.
function serveTotals(t, options = {}) {
	const seen = serve(t, options);
	const reading = globalThis.fetch;
	seen.totals = [];
	globalThis.fetch = async (url, init = {}) => {
		if (!String(url).includes("/totals")) return reading(url, init);
		seen.totals.push({ ...JSON.parse(init.body), definition: seen.sessions.at(-1) });
		return { ok: true, status: 200, json: async () => ({ rows: 589_593_407, count: 589_593_407, numbers: 589_593_407, sum: 1234.5, minimum: 1, maximum: 9 }) };
	};
	return seen;
}

test("a total of a filtered list is of every row of it, asked of Snowflake by the list's own filters", async (t) => {
	const seen = serveTotals(t);
	const list = "FILTER(Orders!B:B, Orders!B:B>1)";
	onScreen({ [`sheet:1${sep}D`]: { expression: `=SUM(SORT(${list}, 1, -1))` }, [`sheet:2${sep}D`]: { expression: `=ROWS(${list})` }, [`sheet:1${sep}A`]: { expression: `=${list}` }, [`sheet:3${sep}D`]: { expression: "=COUNTA(A1#)" } });
	const read = () => [shown(1, 3), shown(2, 3), shown(3, 3)];
	assert.deepEqual(read(), ["#BUSY!", "#BUSY!", "#BUSY!"]);
	await wait(900);
	assert.deepEqual(read(), [1234.5, 589_593_407, 589_593_407]);
	for (const asked of seen.totals) {
		assert.deepEqual(asked.columns, ["net"]);
		assert.equal(asked.definition.filters[0].operator, "greater_than");
		assert.equal(asked.definition.search, "", "every row, whatever that sheet shows");
		assert.equal(asked.rows, undefined);
	}
});

test("a total of the first rows of a list adds those the list reads", async (t) => {
	const seen = serveTotals(t, { total: 2500 });
	onScreen({ [`sheet:1${sep}A`]: { expression: "=SUM(TAKE(SORT(Orders!B:B, 1, -1), 3))" }, [`sheet:2${sep}A`]: { expression: "=ROWS(TAKE(Orders!A:B, 4))" }, [`sheet:3${sep}A`]: { expression: "=AVERAGE(TAKE(Orders!A:B, 2))" } });
	const read = () => [shown(1, 0), shown(2, 0), shown(3, 0)];
	read();
	await wait(900);
	assert.deepEqual(read(), [1.5 + 2.5 + 3.5, 4, 2]);
	assert.equal(seen.totals.length, 0);
});

test("a long first part of a sorted list is totalled as a stretch of its rows", async (t) => {
	const seen = serveTotals(t, { total: 2500 });
	onScreen({ [`sheet:1${sep}A`]: { expression: "=SUM(TAKE(SORT(Orders!B:B, 1, -1), 5000))" } });
	shown(1, 0);
	await wait();
	assert.equal(shown(1, 0), 1234.5);
	assert.deepEqual(seen.totals[0].rows, { from: 1, to: 5000 });
});

test("a list cut short gives no figure, and A1# needs a list there", async (t) => {
	serveTotals(t, { total: 2500 });
	onScreen({ [`sheet:1${sep}A`]: { expression: "=ROWS(UNIQUE(Orders!A:A))" }, [`sheet:2${sep}A`]: { expression: "=SUM(C9#)" } });
	shown(1, 0);
	await wait(900);
	assert.equal(shown(1, 0), "#CALC!");
	assert.equal(shown(2, 0), "#REF!");
});

// Every way a formula on another sheet can read a figure of a row, or of some
// rows, of a table whose pivot hides small groups.
const hiddenWays = [
	"=Orders!B1",
	"=Orders!A1",
	"=Orders!B1*2",
	"=SUM(Orders!B1:B2)",
	"=MAX(Orders!B1:B2)",
	"=COUNTA(Orders!A1:A2)",
	'=XLOOKUP("R2", Orders!A:A, Orders!B:B)',
	'=XLOOKUP("R2|R2", Orders!A:A&"|"&Orders!A:A, Orders!B:B)',
	'=VLOOKUP("R2", Orders!A:B, 2, FALSE)',
	'=MATCH("R2", Orders!A:A, 0)',
	"=INDEX(Orders!B:B, 2)",
	'=INDEX(Orders!B:B, MATCH("R2", Orders!A:A, 0))',
	"=LARGE(Orders!B:B, 2)",
	"=SMALL(Orders!B:B, 1)",
	'=SUMIFS(Orders!B:B, Orders!A:A, "R2")',
	'=MAXIFS(Orders!B:B, Orders!A:A, "R2")',
	'=SUMPRODUCT((Orders!A:A="R2")*Orders!B:B)',
	"=SUBTOTAL(9, Orders!B:B)",
	"=IFERROR(Orders!B1, 0)",
	"=ALLROWS(Orders!B1)",
	'=ALLROWS(XLOOKUP("R2", Orders!A:A, Orders!B:B))',
	"=FILTER(Orders!B:B, Orders!B:B>1)",
	"=FILTER(Orders!A:A, Orders!B:B>1)",
	"=SORT(Orders!B:B)",
	"=SORT(Orders!A:B, 2, -1)",
	"=UNIQUE(Orders!B:B)",
	"=TAKE(SORT(Orders!A:B, 2, -1), 1)",
	"=SUM(FILTER(Orders!B:B, Orders!B:B>1))",
	"=ROWS(FILTER(Orders!A:A, Orders!B:B>1))",
	'=MEDIAN(FILTER(Orders!B:B, Orders!A:A="R2"))',
	'=PERCENTILE(FILTER(Orders!B:B, Orders!A:A="R2"), 0.5)',
	'=MEDIAN(IF(Orders!A:A="R2", Orders!B:B))',
	'=XMATCH("R2", Orders!A:A)',
	'=ISNUMBER(MATCH("R2", Orders!A:A, 0))',
	'=HLOOKUP("R2", Orders!A1:B2, 2, FALSE)',
	"=COUNTBLANK(Orders!B:B)",
	'=SUMIFS(Orders!B:B, Orders!A:A, {"R1";"R2"})',
	'=COUNTIFS(Orders!A:A, {"R1";"R2"})',
	'=AVERAGEIFS(Orders!B:B, Orders!A:A, {"R1";"R2"})',
	"=IFNA(Orders!B1, 0)",
	"=ISERROR(Orders!B1)",
	"=ISNA(Orders!B1)",
	"=SQRT(Orders!B1)",
];

test("a table whose pivot hides small groups gives another sheet none of its rows, lookups or totals of some of them", async (t) => {
	serveTotals(t);
	const formulas = {};
	hiddenWays.forEach((expression, at) => {
		formulas[`sheet:${at + 1}${sep}A`] = { expression };
		// And what reads it is hidden with it.
		formulas[`sheet:${at + 1}${sep}D`] = { expression: `=IFERROR(A${at + 1}&"", 0)` };
	});
	onScreen(formulas);
	// Each is read once for the sheet's rows to be asked for, then hidden from.
	const read = () => hiddenWays.map((expression, at) => [expression, shown(at + 1, 0), shown(at + 1, 3)]);
	read();
	await wait();
	state.worksheets[1].objects[0].view.pivot = { hideBelow: 5 };
	read();
	await wait();
	for (const [expression, value, after] of read()) {
		assert.equal(value, "hidden", expression);
		assert.equal(after, "hidden", `what reads ${expression}`);
	}
});

test("such a table still gives totals of all its rows, and lists its headings", async (t) => {
	serveTotals(t);
	const expressions = ["=SUM(Orders!B:B)", "=COUNTA(Orders!A:A)", "=MAX(Orders!B:B)", "=MEDIAN(Orders!B:B)", "=UNIQUE(Orders!A:A)"];
	onScreen(Object.fromEntries(expressions.map((expression, at) => [`sheet:${at + 1}${sep}A`, { expression }])));
	state.worksheets[1].objects[0].view.pivot = { hideBelow: 5 };
	const read = () => expressions.map((_, at) => shown(at + 1, 0));
	read();
	await wait();
	read();
	await wait();
	const values = read();
	assert.equal(values[0], 1234.5);
	assert.equal(values[1], 589_593_407);
	assert.equal(values[2], 9);
	assert.notEqual(values[3], "hidden");
	assert.equal(values[4], "R1");
});

test("a table with fewer rows than the limit is a small group itself", async (t) => {
	serveTotals(t);
	onScreen({ [`sheet:1${sep}A`]: { expression: "=SUM(Orders!B:B)" } });
	state.worksheets[1].objects[0].view.pivot = { hideBelow: 1_000_000_000 };
	shown(1, 0);
	await wait();
	assert.equal(shown(1, 0), "hidden");
});

test("a formula over cells pasted from a cut list is marked, through other formulas and from another sheet", async (t) => {
	const { pastedCutRead } = await import("./cut-pasted.js");
	const { pastedCutLines } = await import("./export.js");
	serve(t);
	onScreen({ [`sheet:5${sep}A`]: { expression: "=SUM(B1:B3)" }, [`sheet:6${sep}A`]: { expression: "=A5*2" }, [`sheet:7${sep}A`]: { expression: "=SUM(C1:C3)" } }, { [`sheet:2${sep}B`]: 4 });
	state.formats = { [`sheet:2${sep}B`]: { cutList: 1000 } };
	t.after(() => { state.formats = {}; });
	for (const row of [5, 6, 7]) values.getCellValue(row - 1, 0);
	assert.equal(pastedCutRead(`sheet:5${sep}A`), 1000);
	assert.equal(pastedCutRead(`sheet:6${sep}A`), 1000);
	assert.equal(pastedCutRead(`sheet:7${sep}A`), 0);
	assert.deepEqual(pastedCutLines().map((line) => line.slice(0, 3)), ["A5:", "A6:"]);
	state.worksheets[0].objects[0].formats = state.formats;
	state.formulas[`sheet:8${sep}A`] = { expression: "=SUM(Report!B:B)" };
	assert.equal(pastedCutRead(`sheet:8${sep}A`), 1000);
});

test("a list copied with the cells below it goes as values, so it can be pasted whole", async (t) => {
	const { selectionClipboardPayload } = await import("./clipboard-actions.js");
	serve(t);
	fakeActions({ globalRowNumber: (row) => row + 1 });
	onScreen({ [`sheet:1${sep}A`]: { expression: "=SORT(Orders!A:B)" } });
	shown(1, 0);
	await wait();
	forgetSpills();
	state.formulaValueCache.clear();
	const copied = (focusRow, focusColumn) => {
		state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow, focusColumn };
		return selectionClipboardPayload().matrix[0][0];
	};
	assert.equal(copied(0, 0).formula, "=SORT(Orders!A:B)", "the formula alone is copied as itself");
	assert.deepEqual([copied(2, 0).formula, copied(2, 0).value], [undefined, "R1"]);
});

test("such a table lists only distinct labels, never its sheet's order or repeats", async (t) => {
	serveTotals(t);
	const expressions = ["=TAKE(Orders!A:A, 3)", "=SORT(Orders!A:A)", "=TAKE(SORT(UNIQUE(Orders!A:A)), 1)"];
	onScreen(Object.fromEntries(expressions.map((expression, at) => [`sheet:${at * 5 + 1}${sep}A`, { expression }])));
	state.worksheets[1].objects[0].view.pivot = { hideBelow: 5 };
	state.worksheets[1].objects[0].view.sort = "net";
	const read = () => expressions.map((_, at) => shown(at * 5 + 1, 0));
	read();
	await wait();
	read();
	await wait();
	assert.deepEqual(read(), ["hidden", "hidden", "R1"]);
});

test("a grouped summary asks one pivot of the other sheet, and reads hidden where a pivot hides small groups", async (t) => {
	serve(t);
	const asked = [];
	const reading = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		if (!String(url).startsWith("/api/v1/pivot")) return reading(url, init);
		asked.push(JSON.parse(init.body));
		const key = "__aggregate__sum__net";
		const part = (rows) => ({ columns: [{ key: "region", type: "text" }, { key, type: "currency" }], rows });
		return { ok: true, status: 200, json: async () => ({ leaf: part([{ region: "East", [key]: "2" }]), rowTotals: part([]), columnTotals: part([]), grandTotal: part([{ [key]: "2" }]) }) };
	};
	onScreen({ [`sheet:1${sep}A`]: { expression: "=GROUPBY(Orders!A:A, Orders!B:B, SUM)" }, [`sheet:1${sep}D`]: { expression: "=SUM(A1#)" } });
	assert.equal(shown(1, 0), "#BUSY!");
	await wait();
	assert.equal(shown(2, 0), "Total");
	assert.equal(shown(1, 1), 2);
	assert.equal(shown(1, 3), 4, "every cell of it, its total too");
	assert.equal(asked.length, 1);
	assert.deepEqual([asked[0].filters, asked[0].search, asked[0].rows], [[], "", ["region"]], "every row, whatever that sheet filters");

	state.worksheets[1].objects[0].view.pivot = { hideBelow: 5 };
	forgetSheetTotals();
	assert.equal(shown(1, 0), "hidden");
	assert.equal(asked.length, 1, "nothing of it is asked");
});

test("totals by a range of a list's cells are of the listed values, wherever the list is", async (t) => {
	serve(t);
	const listed = globalThis.fetch;
	const sum = ([{ criterion }]) => ({ rows: 1, count: 1, numbers: 1, sum: Number(criterion.slice(1)) * 10 });
	globalThis.fetch = async (url, init) => {
		if (!String(url).endsWith("/totals")) return listed(url, init);
		const body = JSON.parse(init.body);
		return { ok: true, status: 200, json: async () => (body.each ? { rows: 0, each: body.each.map(sum) } : sum(body.when)) };
	};
	const total = (range) => ({ expression: `=SUMIFS(Orders!B:B,Orders!A:A,${range})`, sheetColumns: { orders: { A: "region", B: "net" } } });
	// One list before the total that reads it, and one after.
	onScreen({ [`sheet:1${sep}A`]: { expression: "=SORT(Orders!A:A)" }, [`sheet:1${sep}C`]: total("A1:A3"), [`sheet:1${sep}E`]: total("G3:G4"), [`sheet:3${sep}G`]: { expression: "=SORT(Orders!A:A)" } });
	const figures = () => [1, 2, 3].map((row) => values.getCellValue(row - 1, 2)).concat([1, 2].map((row) => values.getCellValue(row - 1, 4)));
	// As the grid draws: nothing worked out is thrown away by hand.
	for (let pass = 0; pass < 5; pass += 1) {
		figures();
		await wait();
		forgetSpills();
	}
	assert.deepEqual(figures(), [10, 20, 30, 10, 20]);
});

// steward (round 45): Paste special, Values of a marked total dropped the mark.
test("a marked total copied keeps its marks for pasting its value, and figures of a partial period are followed too", async (t) => {
	const { selectionClipboardPayload } = await import("./clipboard-actions.js");
	const { pastedPartialRead } = await import("./cut-pasted.js");
	serve(t);
	fakeActions({ globalRowNumber: (row) => row + 1 });
	onScreen({ [`sheet:5${sep}A`]: { expression: "=SUM(B1:B3)" } }, { [`sheet:2${sep}B`]: 4 });
	state.formats = { [`sheet:2${sep}B`]: { cutList: 1000, partial: "a partial month" } };
	t.after(() => { state.formats = {}; });
	values.getCellValue(4, 0);
	assert.equal(pastedPartialRead(`sheet:5${sep}A`), "a partial month");
	state.selection = { mode: "cells", anchorRow: 4, anchorColumn: 0, focusRow: 4, focusColumn: 0 };
	const cell = selectionClipboardPayload().matrix[0][0];
	assert.deepEqual([cell.cutList, cell.partial], [1000, "a partial month"]);
});
