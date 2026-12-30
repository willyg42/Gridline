import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [cells, { sheetReader }, { state }, { pageReadAs }, { sheetQuery, forgetSheetTotals }, values, { blankSheetPage }, { setConnections }, { elements }] = await loadBrowserModules([
	"./sheet-cells.js", "./sheet-references.js", "./state.js", "./paging.js", "./sheet-totals.js", "./cell-values.js", "./blank-sheet-model.js", "./connection-scope.js", "./elements.js",
]);
const { noting, tableCells, sheetColumnKeys, sheetColumnsShown, sheetColumnTypes, releaseSheetCells, allowSheetCellReads, forgetSheetCells } = cells;
const sep = "\u001f";
const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

const columns = [{ key: "region", label: "Region", type: "text" }, { key: "net", label: "Net sales", type: "currency" }, { key: "pay", label: "Pay", type: "currency" }];

const tableSheet = (name, { view = {}, layout = { order: ["region", "net"], hidden: [] }, ...more } = {}) => ({
	id: name, name, activeObjectId: `${name}-t`,
	objects: [{ id: `${name}-t`, type: "connectedTable", source: "DB.S.ORDERS", columnLayout: layout, view: { pageSize: 10, sort: "net", direction: "asc", thenBy: [], search: "", searchColumns: [], filters: [], ...view }, values: {}, formulas: {}, ...more }],
});
const blankSheet = (name, formulas = {}, typed = {}) => ({ id: name, name, activeObjectId: `${name}-t`, objects: [{ id: `${name}-t`, type: "connectedTable", source: "gridline:sheet", values: typed, formulas }] });

// serve answers the two requests a page takes from `total` rows, noting them.
function serve(t, { total = 25, keyed = true, delay = 0, fail = null, narrows = false } = {}) {
	const seen = { sessions: [], pages: [], aborted: 0, headers: [] };
	const before = { fetch: globalThis.fetch, worksheets: state.worksheets, active: state.activeWorksheetId };
	let size = 10;
	globalThis.fetch = async (url, init = {}) => {
		if (String(url).startsWith("/api/v1/source-info")) return { ok: true, status: 200, json: async () => ({ source: "DB.S.ORDERS" }) };
		seen.headers.push(new Headers(init.headers || {}));
		if (delay) await new Promise((resolve, reject) => { setTimeout(resolve, delay); init.signal?.addEventListener("abort", () => { seen.aborted += 1; reject(new DOMException("aborted", "AbortError")); }); });
		if (init.method === "POST" && String(url).endsWith("/query-sessions")) {
			const definition = JSON.parse(init.body);
			size = definition.limit;
			seen.sessions.push(definition);
			return { ok: true, status: 201, json: async () => ({ id: `s${seen.sessions.length}`, expiresAt: "" }) };
		}
		const row = Number(new URL(url, "http://x").searchParams.get("row") || 1);
		seen.pages.push(row);
		// With `narrows`, a filtered session's rows say which filter made them.
		const asked = narrows ? seen.sessions[Number(String(url).match(/query-sessions\/s(\d+)/)?.[1] || seen.sessions.length) - 1]?.filters?.[0]?.value : "";
		if (fail?.()) return { ok: false, status: 502, json: async () => ({ error: "Snowflake did not answer" }) };
		const count = Math.max(0, Math.min(size, total - row + 1));
		return { ok: true, status: 200, json: async () => ({
			columns: columns.slice(0, 2), startRow: row, nextCursor: row + size <= total ? "next" : "", approximateRows: total,
			rows: Array.from({ length: count }, (_, at) => ({ region: `R${row + at}${asked ? ` ${asked}` : ""}`, net: `${row + at}.50` })),
			rowIds: Array.from({ length: count }, (_, at) => (keyed ? `k${row + at}` : `offset:${row + at - 1}`)),
		}) };
	};
	state.activeWorksheetId = "Report";
	const calls = fakeActions({});
	t.after(() => {
		forgetSheetCells();
		forgetSheetTotals();
		globalThis.fetch = before.fetch;
		state.worksheets = before.worksheets;
		state.activeWorksheetId = before.active;
		setConnections({});
	});
	seen.renders = () => calls.filter(([name]) => name === "renderVirtualRows").length;
	return seen;
}

const reader = () => sheetReader(state.worksheets, { tables: tableCells });
const reasonOf = (run) => { try { run(); } catch (error) { return `${error.message} ${error.reason?.summary || ""}`; } return ""; };

// steward (round 32): ='Worksheet 2'!C3 on a blank sheet was #REF!.
test("a cell of another worksheet's table is read in that worksheet's sort, unfiltered, whether or not it was opened", async (t) => {
	const seen = serve(t);
	state.worksheets = [blankSheet("Report"), tableSheet("Orders", { view: { search: "west", filters: [{ column: "region", operator: "equals", value: "R" }] } })];
	assert.match(reasonOf(() => reader().reference("Orders", "B3")), /^#BUSY! is reading rows of Orders\.$/, "on its way");
	assert.match(reasonOf(() => reader().reference("orders", "A4")), /^#BUSY!/);
	await wait();
	assert.equal(reader().reference("Orders", "$B$3"), 3.5, "the number, not its text");
	assert.equal(reader().reference("Orders", "A4"), "R4");
	assert.deepEqual(seen.pages, [1], "one page, shared by the formulas");
	assert.equal(seen.sessions.length, 1);
	const { sort, search, filters, columns: asked, limit } = seen.sessions[0];
	assert.deepEqual({ sort, search, asked, limit, filters }, { sort: "net", search: "", asked: ["region", "net"], limit: 10, filters: [] }, "a filter and a search only hide rows");
	assert.ok(seen.renders() >= 1, "and the grid is drawn when it arrives");
	// A formula that names its own sheet reads what that sheet shows.
	assert.throws(() => reader().as("Orders").reference("Orders", "B3"), /#BUSY!/);
	await wait();
	assert.deepEqual([seen.sessions[1].search, seen.sessions[1].filters.length], ["west", 1]);
});

test("a range reads the pages it needs, and rows past the end are empty", async (t) => {
	const seen = serve(t);
	state.worksheets = [blankSheet("Report"), tableSheet("Orders")];
	assert.throws(() => reader().range("Orders", "B9", "B12"), /#BUSY!/);
	await wait();
	assert.deepEqual(reader().range("Orders", "B9", "B12"), [9.5, 10.5, 11.5, 12.5]);
	assert.deepEqual([...seen.pages].sort((a, b) => a - b), [1, 11]);
	assert.throws(() => reader().range("Orders", "A24", "A27"), /#BUSY!/);
	await wait();
	const { result, notes } = noting(() => reader().range("Orders", "A24", "A27"));
	assert.deepEqual(result, ["R24", "R25", "", ""]);
	assert.match(notes.join(), /Row 26 is past the last row of Orders \(25\)/);
	assert.equal(reader().reference("Orders", "A900"), "", "no page is asked for past the end");
	assert.equal(seen.pages.length, 3);
	assert.match(reasonOf(() => reader().range("Orders", "A1", "A9000")), /^#REF! reads 9,000 rows of Orders; at most 5,000/);
	assert.deepEqual(reader().range("Orders", "A", "A").length, 25, "a whole column of a short table, for a lookup");
});

test("rows the worksheet already holds are read from it, until its view changes", async (t) => {
	const seen = serve(t);
	const sheet = tableSheet("Orders");
	const [table] = sheet.objects;
	state.worksheets = [blankSheet("Report"), sheet];
	const query = sheetQuery(table, state.worksheets);
	const page = { columns: columns.slice(0, 2), rows: [{ region: "Held", net: 7 }], rowIds: ["k1"], nextCursor: "", readAs: pageReadAs(query, table) };
	table.runtime = { ...table.view, page, pageSegments: [{ pageIndex: 1, page }], values: {}, formulas: {} };
	assert.equal(reader().reference("Orders", "A1"), "Held");
	assert.equal(seen.pages.length, 0, "nothing is asked for");
	table.runtime.sort = "region";
	await wait(0);
	assert.throws(() => reader().reference("Orders", "A1"), /#BUSY!/, "sorted another way, the rows are other rows");
	await wait();
	assert.equal(reader().reference("Orders", "A1"), "R1");
	assert.equal(seen.sessions[0].sort, "region");
});

test("what was typed over a cell there is its value, chains are followed, and a loop is #CYCLE!", async (t) => {
	serve(t);
	const orders = tableSheet("Orders", {
		values: { [`k2${sep}net`]: 700 },
		formulas: { [`k3${sep}net`]: { expression: "=B2*2" }, [`k4${sep}net`]: { expression: "=Report!A1+B3", bindings: { B3: { rowId: "k3", columnKey: "net" } } }, [`k5${sep}net`]: { expression: "=Report!A2" }, [`k6${sep}net`]: { expression: "=SUM(B1:B3)" }, [`k7${sep}net`]: { expression: "=1/0" } },
	});
	state.worksheets = [blankSheet("Report", { [`sheet:2${sep}A`]: { expression: "=Orders!B5" }, [`sheet:3${sep}A`]: { expression: "=SUM(Orders!B1:B4)" } }, { [`sheet:1${sep}A`]: 1 }), orders];
	assert.throws(() => reader().reference("Orders", "B2"), /#BUSY!/);
	assert.throws(() => reader().range("Report", "A1", "A3"), /#BUSY!/, "a total over a cell still waiting waits too");
	await wait();
	assert.equal(reader().reference("Orders", "B2"), 700);
	assert.equal(reader().reference("Orders", "B3"), 1400);
	assert.equal(reader().reference("Orders", "B4"), 1401, "through a blank sheet, and a cell pinned to its row");
	assert.equal(reader().reference("Orders", "B6"), 1.5 + 700 + 1400);
	assert.equal(reader().reference("Report", "A3"), 1.5 + 700 + 1400 + 1401);
	assert.throws(() => reader().reference("Orders", "B5"), /#CYCLE!/);
	assert.throws(() => reader().reference("Orders", "B7"), /#DIV\/0!/);
});

test("a table without row keys: typed values keep to their view, and the row at an address is said to change", async (t) => {
	serve(t, { keyed: false });
	const orders = tableSheet("Orders", { view: { sort: "" } });
	state.worksheets = [blankSheet("Report"), orders];
	const { editScopeHash } = await import("./paging.js");
	const scope = editScopeHash(sheetQuery(orders.objects[0], state.worksheets));
	orders.objects[0].values = { [`view:${scope}\u001eoffset:1${sep}net`]: 42, [`view:other\u001eoffset:2${sep}net`]: 43 };
	assert.throws(() => reader().reference("Orders", "B2"), /#BUSY!/);
	await wait();
	const { result, notes } = noting(() => reader().reference("Orders", "B2"));
	assert.equal(result, 42);
	assert.match(notes.join(), /can change: it has no sort and its table has no row key/);
	assert.equal(reader().reference("Orders", "B3"), 3.5, "typed under another view, it is not in this one");
	orders.objects[0].view.sort = "net";
	await wait(0);
	try { reader().reference("Orders", "A1"); } catch { /* on its way */ }
	await wait();
	assert.deepEqual(noting(() => reader().reference("Orders", "A1")).notes, [], "sorted, ties and all, a row keeps its place");
});

test("a restricted column is never read, and a column that is not there is named with the last one", async (t) => {
	const seen = serve(t);
	const orders = tableSheet("Orders", { layout: { order: ["region", "net", "pay"], hidden: [] } });
	const other = tableSheet("Other", { layout: { order: ["region", "net", "pay"], hidden: ["pay"], restricted: ["pay"] } });
	state.worksheets = [blankSheet("Report"), orders, other];
	assert.match(reasonOf(() => reader().reference("Orders", "C1")), /^#REF! reads column C of Orders, which has no column C: its last column is B \(net\)\.$/);
	assert.deepEqual(sheetColumnKeys("Orders"), ["region", "net"]);
	assert.throws(() => reader().reference("Other", "B1"), /#BUSY!/);
	await wait();
	assert.match(reasonOf(() => reader().reference("Other", "E1")), /last column is B \(Net sales\)/);
	assert.deepEqual(sheetColumnsShown("Other").map((column) => column.type), ["text", "currency"]);
	assert.ok(seen.sessions.every((session) => !session.columns.includes("pay")));
});

test("another worksheet is read on its own connection, as of its own time", async (t) => {
	const seen = serve(t);
	setConnections({ extras: [{ id: "c2", connection: { user: "ANA", account: "ACME", state: "connected" } }] });
	state.worksheets = [blankSheet("Report"), tableSheet("Orders", { connection: "ANA @ ACME", asOf: "2026-12-01T00:00:00Z" }), tableSheet("Gone", { connection: "BO @ OTHER" })];
	assert.throws(() => reader().reference("Orders", "A1"), /#BUSY!/);
	assert.throws(() => reader().reference("Gone", "A1"), /#BUSY!/);
	await wait();
	assert.equal(reader().reference("Orders", "A1"), "R1");
	assert.ok(seen.headers.length === 2 && seen.headers.every((headers) => headers.get("X-Gridline-Connection") === "c2" && headers.get("X-Gridline-As-Of") === "2026-12-01T00:00:00Z"));
	assert.match(reasonOf(() => reader().reference("Gone", "A1")), /^#REF! could not read Gone: This table uses BO @ OTHER, which is not signed in/, "never the main connection instead");
});

test("a read that failed says so, is not repeated by itself, and is tried again when the formula is typed again", async (t) => {
	let broken = true;
	const seen = serve(t, { fail: () => broken });
	state.worksheets = [blankSheet("Report"), tableSheet("Orders")];
	assert.throws(() => reader().reference("Orders", "A1"), /#BUSY!/);
	await wait();
	assert.match(reasonOf(() => reader().reference("Orders", "A1")), /could not read Orders: Snowflake did not answer\./);
	await wait();
	assert.equal(seen.pages.length, 1);
	broken = false;
	assert.equal(allowSheetCellReads(), true);
	assert.equal(allowSheetCellReads(), false);
	assert.throws(() => reader().reference("Orders", "A1"), /#BUSY!/);
	await wait();
	assert.equal(reader().reference("Orders", "A1"), "R1");
});

test("a read no formula asks for any more is cancelled", async (t) => {
	const seen = serve(t, { delay: 3000 });
	state.worksheets = [blankSheet("Report"), tableSheet("Orders"), tableSheet("Kept", { view: { sort: "region" } })];
	assert.throws(() => reader().reference("Orders", "A1"), /#BUSY!/);
	assert.throws(() => reader().reference("Kept", "A1"), /#BUSY!/);
	await wait();
	releaseSheetCells();
	await wait(0);
	assert.throws(() => reader().reference("Kept", "A1"), /#BUSY!/, "still wanted");
	await wait(600);
	assert.equal(seen.aborted, 1);
});

test("what is kept is bounded, and formulas that need more are told so rather than read for ever", async (t) => {
	const seen = serve(t, { total: 90_000 });
	state.worksheets = [blankSheet("Report"), tableSheet("Orders", { view: { pageSize: 1000 } })];
	const read = () => Array.from({ length: 22 }, (_, page) => reasonOf(() => reader().reference("Orders", `A${page * 1000 + 1}`)));
	fakeActions({ renderVirtualRows: read });
	read();
	await wait(700);
	const answers = read();
	assert.equal(answers.filter((answer) => answer === "").length, 20);
	assert.match(answers.at(-1), /already read 20,000 rows of other worksheets/);
	const asked = seen.pages.length;
	await wait(200);
	assert.equal(seen.pages.length, asked, "nothing goes on being read");
	assert.equal(asked, 20);
	// Only the last rows are on screen now: the others make room.
	const last = () => reasonOf(() => reader().reference("Orders", "A21001"));
	fakeActions({ renderVirtualRows: last });
	allowSheetCellReads();
	last();
	await wait(300);
	assert.equal(last(), "");
});

test("a very deep row of a very large table is asked about, and a shallow one is not", async (t) => {
	const seen = serve(t, { total: 900_000_000 });
	const { scanDialog } = elements;
	const asked = [];
	const listeners = [];
	elements.scanDialog = { returnValue: "", querySelector: () => ({ focus() {} }), addEventListener: (name, listener) => listeners.push(listener), removeEventListener() {}, showModal() { asked.push(elements.scanDialogText.textContent); setTimeout(() => { this.returnValue = "cancel"; listeners.splice(0).forEach((listener) => listener({ target: this })); }, 5); } };
	t.after(() => { elements.scanDialog = scanDialog; });
	const orders = tableSheet("Orders");
	orders.objects[0].runtime = { ...orders.objects[0].view, exactCount: 900_000_000, page: null, pageSegments: [], values: {}, formulas: {} };
	state.worksheets = [blankSheet("Report"), orders];
	assert.throws(() => reader().reference("Orders", "A5"), /#BUSY!/);
	await wait();
	assert.equal(reader().reference("Orders", "A5"), "R5");
	assert.equal(asked.length, 0);
	assert.throws(() => reader().reference("Orders", "A800000000"), /#BUSY!/);
	await wait();
	assert.equal(asked.length, 0, "what the server says of the table is asked for first");
	assert.throws(() => reader().reference("Orders", "A800000000"), /#BUSY!/);
	await wait();
	assert.equal(asked.length, 1);
	assert.match(reasonOf(() => reader().reference("Orders", "A800000000")), /^#BLOCKED! needs rows far down Orders, which was not agreed to\./);
	assert.ok(seen.pages.length >= 1 && seen.pages.every((row) => row < 1000), `and is not read (rows read: ${seen.pages})`);
});

test("a cell formula shows the other worksheet's value, waits through IFERROR, and says why it cannot", async (t) => {
	serve(t);
	const saved = { ...state };
	t.after(() => Object.assign(state, saved));
	const report = blankSheet("Report");
	Object.assign(state, { source: "gridline:sheet", worksheets: [report, tableSheet("Orders")], page: blankSheetPage(), formulas: {}, values: {}, names: [], filters: [], calculatedColumns: [], pivotResult: null, search: "", formulaValueCache: new Map() });
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	fakeActions({ globalRowNumber: (row) => row + 1, createQuerySnapshot: () => ({ source: "gridline:sheet", sort: "", filters: [], columns: [], calculatedColumns: [] }) });
	const show = (expression) => {
		state.formulas = { [values.formulaCellKey(0, 0)]: values.createFormulaRecord(expression) };
		state.formulaValueCache.clear();
		const value = values.getCellValue(0, 0);
		return [value, values.errorReason(value, values.formulaForCell(0, 0))?.summary || ""];
	};
	assert.deepEqual(show('=IFERROR(Orders!B2, "none")'), ["#BUSY!", "is reading rows of Orders."]);
	await wait();
	assert.deepEqual(show('=IFERROR(Orders!B2, "none")'), [2.5, ""]);
	assert.deepEqual(show("=ISNUMBER(Orders!B2)"), [true, ""]);
	assert.deepEqual(show("=SUM(Orders!B1:B3)"), [7.5, ""]);
	assert.deepEqual(show("=SUM(Orders!E:E)"), ["#REF!", "reads column E of Orders, which has no column E: its last column is B (Net sales)."]);
	assert.deepEqual(show("=Nowhere!A1"), ["#REF!", "reads a worksheet named Nowhere, which is not in this workbook."]);
});

test("a long range of rows in no fixed order says why it has no total", async (t) => {
	serve(t, { total: 900, keyed: false });
	const answered = globalThis.fetch;
	globalThis.fetch = async (url, init = {}) => (String(url).endsWith("/totals")
		? { ok: true, status: 200, json: async () => ({ unavailable: true, reason: "the rows have no fixed order until you sort, search or filter" }) }
		: answered(url, init));
	state.worksheets = [blankSheet("Report"), tableSheet("Orders", { view: { sort: "" } })];
	const total = () => reader().rows("Orders", "B1", "B400");
	assert.match(reasonOf(total), /^#BUSY!/);
	await wait(200);
	assert.match(reasonOf(total), /^#BUSY!/, "the first page is here, the total is on its way");
	await wait(200);
	assert.equal(reasonOf(total), "#REF! gets no total from Orders: the rows have no fixed order until you sort, search or filter.");
});

test("the median of a long range is asked for as a share of one column", async (t) => {
	serve(t, { total: 900 });
	const answered = globalThis.fetch;
	const asked = [];
	globalThis.fetch = async (url, init = {}) => {
		if (!String(url).endsWith("/totals")) return answered(url, init);
		asked.push(JSON.parse(init.body));
		return { ok: true, status: 200, json: async () => ({ rows: 8000, numbers: 8000, percentiles: [12.5], percentilesApproximate: true }) };
	};
	state.worksheets = [blankSheet("Report"), tableSheet("Orders", { view: { sort: "" } })];
	const median = () => reader().rows("Orders", "B1", "B400", new Set(), 0.5);
	reasonOf(median);
	await wait(200);
	reasonOf(median);
	await wait(200);
	assert.deepEqual(median().totals.percentiles, [12.5]);
	assert.deepEqual(asked, [{ columns: ["net"], rows: { from: 1, to: 400 }, percentiles: [0.5] }]);
	assert.match(reasonOf(() => reader().rows("Orders", "A1", "B400", new Set(), 0.5)), /^#VALUE! takes the median, a percentile, the largest or smallest, or the count of different values of one column at a time/);
});

// steward (round 33): SUM('Worksheet 2'!C:C) covered that sheet's filtered
// rows without saying so, and left out a value typed over a cell, which
// SUM('Worksheet 2'!C1:C5) had.
test("whole columns of a sheet whose rows are all here are read with what is typed over them, and say which rows they cover", async (t) => {
	const seen = serve(t, { total: 7 });
	const saved = { ...state };
	t.after(() => Object.assign(state, saved));
	const orders = tableSheet("Orders", { view: { filters: [{ column: "region", operator: "equals", value: "R" }] }, values: { [`k2${sep}net`]: 100 } });
	Object.assign(state, { source: "gridline:sheet", worksheets: [blankSheet("Report"), orders], page: blankSheetPage(), formulas: {}, values: {}, names: [], filters: [], calculatedColumns: [], pivotResult: null, search: "", formulaValueCache: new Map() });
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	fakeActions({ globalRowNumber: (row) => row + 1, createQuerySnapshot: () => ({ source: "gridline:sheet", sort: "", filters: [], columns: [], calculatedColumns: [] }) });
	const show = (expression) => {
		state.formulas = { [values.formulaCellKey(0, 0)]: values.createFormulaRecord(expression) };
		state.formulaValueCache.clear();
		const value = values.getCellValue(0, 0);
		return [value, values.coveredNote(values.formulaForCell(0, 0))];
	};
	assert.deepEqual(show("=SUM(Orders!B:B)"), ["#BUSY!", ""]);
	await wait();
	// 1.5 + 100 + 3.5 + 4.5 + 5.5 + 6.5 + 7.5, the typed 100 in place of 2.5.
	// Addresses written while it is filtered are read as filtered, through a
	// session of their own.
	assert.deepEqual(show("=SUM(Orders!B1:B7)"), ["#BUSY!", ""]);
	await wait();
	assert.deepEqual(show("=SUM(Orders!B1:B7)"), [129, ""]);
	assert.deepEqual(show("=SUM(Orders!B:B)"), [129, "Reads 1 typed value on Orders"]);
	assert.deepEqual(show("=COUNT(Orders!A:A)"), [0, ""], "none is typed in that column");
	assert.deepEqual(show('=SUMIFS(Orders!B:B,Orders!A:A,"R2")'), [100, "Reads 1 typed value on Orders"]);
	assert.equal(seen.pages.length, 2, "one page whole and one filtered");
	orders.objects[0].runtime = { ...orders.objects[0].view, page: { columns: columns.slice(0, 2), approximateRows: 80 }, exactCount: 78, pageSegments: [], values: orders.objects[0].values, formulas: {} };
	assert.deepEqual(show("=SUM(Orders!B:B)"), [129, "Reads 1 typed value on Orders"]);
	assert.equal(values.formulaBarNote(values.formulaForCell(0, 0)), "Reads 1 typed value on Orders");
});

// scale (round 36): the formula typed on that sheet shows there what the
// sheet's filter leaves, so that is what it is read as.
test("a formula typed on another sheet keeps that sheet's filter for its own whole columns", async (t) => {
	const seen = serve(t, { total: 7 });
	const filters = [{ column: "region", operator: "equals", value: "R" }];
	state.worksheets = [blankSheet("Report"), tableSheet("Orders", { view: { filters }, formulas: { [`k1${sep}net`]: "=COUNTA(A:A)" } })];
	const read = () => reader().reference("Orders", "B1");
	for (let turn = 0; turn < 4 && /#BUSY!/.test(reasonOf(read)); turn += 1) await wait();
	assert.equal(read(), 7);
	assert.deepEqual(seen.sessions.map((session) => session.filters.length).sort(), [0, 1], "the address unfiltered, its whole column as shown");
});

test("a worksheet not opened since the page was says its columns' types, from its table's description", async (t) => {
	const { forgetDescribedColumns, describedColumns } = await import("./described-columns.js");
	const asked = [];
	const before = { fetch: globalThis.fetch, worksheets: state.worksheets, active: state.activeWorksheetId };
	let answers = true;
	globalThis.fetch = async (url) => {
		asked.push(String(url));
		return answers ? { ok: true, status: 200, json: async () => ({ columns }) } : { ok: false, status: 502, json: async () => ({}) };
	};
	const calls = fakeActions({});
	t.after(() => {
		forgetDescribedColumns();
		Object.assign(globalThis, { fetch: before.fetch });
		Object.assign(state, { worksheets: before.worksheets, activeWorksheetId: before.active });
	});
	state.activeWorksheetId = "Report";
	const orders = tableSheet("Orders", { layout: { order: ["region", "pay", "net", "__calculated__share"], hidden: [], restricted: ["pay"] }, calculatedColumns: [{ id: "share", key: "__calculated__share", name: "Share", type: "percent" }] });
	state.worksheets = [blankSheet("Report"), orders];
	assert.deepEqual(sheetColumnTypes("Orders").map((column) => column.type), [undefined, undefined, "percent"], "its calculated column is in the workbook");
	sheetColumnTypes("Orders");
	await wait(20);
	assert.deepEqual(sheetColumnTypes("Orders").map((column) => column.type), ["text", "currency", "percent"], "a restricted column has no letter");
	assert.deepEqual(asked, ["/api/v1/source-columns?source=DB.S.ORDERS"], "asked once, and for no rows");
	assert.equal(calls.filter(([name]) => name === "renderVirtualRows").length, 1, "drawn again with the format");
	assert.equal(sheetColumnTypes("Report"), null, "a blank sheet has no table");
	answers = false;
	describedColumns("DB.S.OTHER");
	await wait(20);
	assert.equal(describedColumns("DB.S.OTHER"), null);
	assert.equal(asked.length, 2, "not asked again at once");
	answers = true;
	describedColumns("DB.S.OTHER", "", Date.now() + 60_000);
	await wait(20);
	assert.equal(describedColumns("DB.S.OTHER").get("net").type, "currency", "asked again later");
});

// scale (round 37): a cell pointed at on a filtered sheet gave another row's value.
test("an address written while a sheet is filtered counts the rows shown then, whatever is filtered later, and copies keep that", async (t) => {
	serve(t, { narrows: true });
	const orders = tableSheet("Orders", { view: { filters: [{ column: "region", operator: "equals", value: "Central" }] } });
	state.worksheets = [blankSheet("Report"), orders];
	const filtered = (value) => { orders.objects[0].view.filters = value ? [{ column: "region", operator: "equals", value }] : []; };
	const worked = async (record) => {
		state.formulas = { [values.formulaCellKey(0, 0)]: record };
		for (let tries = 0; tries < 8; tries += 1) {
			state.formulaValueCache.clear();
			const value = values.getCellValue(0, 0);
			if (value !== "#BUSY!") return value;
			await wait();
		}
		return "#BUSY!";
	};
	const saved = { ...state };
	t.after(() => Object.assign(state, saved));
	Object.assign(state, { source: "gridline:sheet", page: blankSheetPage(), pageRowNumbers: [1], values: {}, formulas: {}, names: [], filters: [], calculatedColumns: [], pivotResult: null, search: "", formulaValueCache: new Map() });
	fakeActions({ globalRowNumber: (row) => row + 1, createQuerySnapshot: () => ({ source: "gridline:sheet", sort: "", filters: [], columns: [], calculatedColumns: [] }), renderVirtualRows: () => {} });

	const cell = values.createFormulaRecord("=Orders!A3");
	const range = values.createFormulaRecord('=Orders!A2&"/"&INDEX(Orders!A:A,4)&"/"&INDEX(Orders!A2:A5,1)');
	const lookup = values.createFormulaRecord('=INDEX(Orders!A:A,MATCH("R3",Orders!A:A,0))');
	for (const later of ["Central", "West", ""]) {
		filtered(later);
		assert.equal(await worked(cell), "R3 Central", `filtered to ${later || "nothing"} afterwards`);
		assert.equal(await worked(range), "R2 Central/R4 Central/R2 Central");
	}
	assert.equal(await worked(lookup), "R3", "a value looked up is looked for in every row");
	assert.match(values.formulaBarNote(cell), /as they were filtered when this formula was written \(Region Equals Central\)/);
	assert.equal(values.leavesRowsOut(cell), true, "so Use every row is offered");
	assert.equal(await worked(values.createFormulaRecord("=ALLROWS(Orders!A3)", cell)), "R3");

	// Written unfiltered, it stays so, also copied or entered again while filtered.
	const plain = values.createFormulaRecord("=Orders!A3");
	filtered("West");
	assert.equal(await worked(plain), "R3");
	assert.equal(await worked(values.createFormulaRecord("=Orders!A4", plain, { copied: true })), "R4");
	assert.equal(await worked(values.createFormulaRecord("=Orders!A3", plain)), "R3");
	// A copy of a filtered one keeps its filter; another address typed over it is of what shows now.
	assert.equal(await worked(values.createFormulaRecord("=Orders!A4", cell, { copied: true })), "R4 Central");
	assert.equal(await worked(values.createFormulaRecord("=Orders!A4", cell)), "R4 West");
	// Saved and opened again, it says the same.
	assert.equal(await worked(JSON.parse(JSON.stringify(cell))), "R3 Central");
});

test("the columns of a sheet showing unique rows are typed in the order of their letters", (t) => {
	serve(t);
	const orders = tableSheet("Orders", { layout: { order: ["region", "net", "pay"], hidden: ["net", "pay"] }, view: { unique: true } });
	orders.objects[0].runtime = { columnLayout: orders.objects[0].columnLayout, unique: true, page: { columns: [{ key: "region", type: "text" }, { key: "GRIDLINE_ROWS", type: "number" }], rows: [] } };
	const report = blankSheet("Report", {});
	report.objects[0].formulas = { "1\u001fA": { expression: "=SUM(Orders!B:B)", sheetColumns: { orders: { B: "net" } } } };
	Object.assign(state, { worksheets: [report, orders], activeWorksheetId: "none" });
	assert.deepEqual(sheetColumnKeys("Orders"), ["region", "net", "GRIDLINE_ROWS"]);
	assert.deepEqual(sheetColumnsShown("Orders").map((column) => column.key), ["region", "net", "GRIDLINE_ROWS"]);
});
