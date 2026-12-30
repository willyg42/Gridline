import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [values, { state }, { sheetReader }, { tableCells, forgetSheetCells }, { forgetSheetTotals }, { blankSheetPage }, { forgetSpills, extentOf }] = await loadBrowserModules([
	"./cell-values.js", "./state.js", "./sheet-references.js", "./sheet-cells.js", "./sheet-totals.js", "./blank-sheet-model.js", "./list-spill.js",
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
		forgetSheetTotals();
		forgetSpills();
		Object.assign(state, { worksheets: before.worksheets, page: before.page, source: before.source, activeWorksheetId: before.active });
		globalThis.fetch = before.fetch;
	});
	return seen;
}

function onScreen(formulas, typed = {}, layout) {
	const page = blankSheetPage({ rows: 30, columns: 8 });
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
