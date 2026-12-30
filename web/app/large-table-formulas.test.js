// Formulas over tables of far more rows than the browser holds, on the table's
// own sheet and on a report sheet beside it.
import assert from "node:assert/strict";
import test from "node:test";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [{ state }, values, { forgetSheetTotals }, { forgetSheetCells }, { forgetColumnTotals }, { blankSheetPage }] = await loadBrowserModules([
	"./state.js", "./cell-values.js", "./sheet-totals.js", "./sheet-cells.js", "./column-totals.js", "./blank-sheet-model.js",
]);
const [{ formulaQuestions, letFormulaGoOn, letFormulasGoOn }, { goOnWithFormulas, stopFormulas }] = await loadBrowserModules(["./formula-stop.js", "./formula-work.js"]);
const [{ elements }, { queueHooks }] = await loadBrowserModules(["./elements.js", "./question-queue.js"]);
// quietToast stands in for the message at the foot of the window.
const quietToast = (t) => {
	const before = elements.toast;
	t.after(() => { elements.toast = before; });
	elements.toast = { textContent: "", classList: { add() {}, remove() {}, contains: () => false }, append() {} };
};
const wait = (ms = 260) => new Promise((resolve) => setTimeout(resolve, ms));
const sep = "\u001f";
const columns = [{ key: "id", label: "Order ID", type: "text" }, { key: "net", label: "Net sales", type: "currency" }];

const orders = (view = {}) => ({
	id: "Orders", name: "Orders", activeObjectId: "Orders-t",
	objects: [{ id: "Orders-t", type: "connectedTable", source: "DB.S.HUGE", columnLayout: { order: ["id", "net"], hidden: [] }, values: {}, formulas: {},
		view: { pageSize: 100, sort: "", direction: "asc", thenBy: [], search: "", searchColumns: [], filters: [], ...view } }],
});
const report = { id: "Report", name: "Report", activeObjectId: "Report-t", objects: [{ id: "Report-t", type: "connectedTable", source: "gridline:sheet", values: {}, formulas: {} }] };

// setUp serves session questions from `answer(kind, body)`, noting them. `on`
// is the sheet on screen.
function setUp(t, { on = "Report", view = {}, answer }) {
	const saved = { ...state };
	const fetched = globalThis.fetch;
	const asked = [];
	const sheet = orders(view);
	globalThis.fetch = async (url, init = {}) => {
		const body = init.body ? JSON.parse(init.body) : {};
		const kind = String(url).match(/[^/?]+(?=\?|$)/)[0];
		if (kind === "source-info") return { ok: true, status: 200, json: async () => ({ source: "DB.S.HUGE", approximateRows: 4000 }) };
		if (kind === "query-sessions") return { ok: true, status: 201, json: async () => ({ id: "s1", expiresAt: "" }) };
		// The other sheet's first rows, of many.
		if (!init.body) return { ok: true, status: 200, json: async () => ({ columns, startRow: 1, nextCursor: "more", approximateRows: 900_000, rows: [{ id: "K1", net: "1" }], rowIds: ["K1"] }) };
		asked.push([kind, body]);
		const payload = await answer(kind, body);
		return payload instanceof Error ? { ok: false, status: 504, json: async () => ({ error: payload.message }) } : { ok: true, status: 200, json: async () => payload };
	};
	Object.assign(state, { worksheets: [report, sheet], activeWorksheetId: on, formulas: {}, values: {}, names: [], filters: [], calculatedColumns: [], pivotResult: null, search: "", searchColumns: [], sort: "", direction: "asc", thenBy: [], unique: false, exactCount: null, scanDeclined: null, formulaValueCache: new Map() });
	// The other sheet was shown before, so its columns and size are known.
	if (on === "Report") sheet.objects[0].runtime = { ...sheet.objects[0].view, page: { columns, approximateRows: 900_000 }, pageSegments: [], values: {}, formulas: {} };
	if (on === "Report") {
		Object.assign(state, { source: "gridline:sheet", page: blankSheetPage() });
	} else {
		sheet.objects[0].runtime = state;
		const rows = Array.from({ length: 100 }, (_, index) => ({ id: `K${index + 1}`, net: String(index + 1) }));
		Object.assign(state, { source: "DB.S.HUGE", page: { columns, rows, rowIds: rows.map((row) => row.id), nextCursor: "more", approximateRows: 4000, supportsWarehouseFormulas: true } });
	}
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	fakeActions({ globalRowNumber: (row) => row + 1, createQuerySnapshot: () => ({ source: state.source, sort: state.sort, filters: [], columns: ["id", "net"], calculatedColumns: [] }), });
	t.after(() => {
		forgetSheetCells();
		forgetSheetTotals();
		forgetColumnTotals();
		globalThis.fetch = fetched;
		for (const key of Object.keys(state)) if (!(key in saved)) delete state[key];
		Object.assign(state, saved);
	});
	const show = async (expression) => {
		const read = () => {
			state.formulas = { [values.formulaCellKey(0, 1)]: values.createFormulaRecord(expression) };
			state.formulaValueCache.clear();
			return values.getCellValue(0, 1);
		};
		for (let turn = 0; turn < 6 && read() === "#BUSY!"; turn += 1) await wait();
		const formula = values.formulaForCell(0, 1);
		return { value: values.getCellValue(0, 1), note: values.coveredNote(formula), offered: values.leavesRowsOut(formula), reason: values.errorReason(values.getCellValue(0, 1), formula)?.summary || "" };
	};
	return { asked, sheet, show };
}

// scale (round 34): XLOOKUP said #N/A for an order that was in the table.
test("a lookup that could not go through every row is never #N/A", async (t) => {
	let answer = { unavailable: true, reason: "the rows cannot be placed in this order" };
	const { show } = setUp(t, { on: "Orders", answer: () => answer });
	const first = await show('=XLOOKUP("K900", A:A, B:B, "none")');
	assert.deepEqual([first.value, first.reason], ["#VALUE!", "could not be looked up across every row: the rows cannot be placed in this order."]);
	forgetColumnTotals();
	answer = new Error("Snowflake took too long");
	const failed = await show('=VLOOKUP("K900", A:B, 2, FALSE)');
	assert.deepEqual([failed.value, failed.reason], ["#VALUE!", "could not be looked up across every row: Snowflake took too long."]);
	const counted = await show('=COUNTIF(A:A, "K900")');
	assert.deepEqual([counted.value, counted.reason], ["#VALUE!", "got no answer from Snowflake: Snowflake took too long."], "nor a count of 0 from the rows loaded");
	forgetColumnTotals();
	answer = { found: false };
	assert.equal((await show('=XLOOKUP("K900", A:A, B:B)')).value, "#N/A", "one looked for everywhere is");
});

test("sorting the other sheet reads again only what depends on the order", async (t) => {
	const { asked, sheet, show } = setUp(t, { answer: (kind, body) => (kind === "lookup" ? { found: true, values: ["7"] } : { rows: 4000, count: 4000, numbers: 4000, sum: 10, average: 1, minimum: 1, maximum: 4, deviations: 4000, nthNumber: body.nth ? 9 : null }) });
	const formulas = ["=SUM(Orders!B:B)", "=STDEV.P(Orders!B:B)", "=LARGE(Orders!B:B, 3)", '=XLOOKUP("K900", Orders!A:A, Orders!B:B)'];
	const all = async () => { const out = []; for (const formula of formulas) out.push((await show(formula)).value); return out; };
	assert.deepEqual(await all(), [10, 1, 9, "7"]);
	assert.deepEqual(asked.map(([kind, { when, ...body }]) => [kind, body]), [
		["totals", { columns: ["net"] }], ["totals", { columns: ["net"], spread: true }],
		["totals", { columns: ["net"], nth: { count: 3, largest: true } }], ["lookup", { column: "id", value: "K900", returns: ["net"] }],
	], "each is a structured question");
	asked.length = 0;
	Object.assign(sheet.objects[0].runtime, { sort: "net", direction: "desc" });
	assert.deepEqual(await all(), [10, 1, 9, "7"]);
	assert.deepEqual(asked.map(([kind]) => kind), ["lookup"], "the first match may be another row");
	asked.length = 0;
	sheet.objects[0].runtime.search = "West";
	await all();
	assert.equal(asked.length, 0, "a search hides rows and changes nothing read from another sheet");
});

// scale (round 36): filtering the data sheet changed what a report's references
// to it said.
test("another sheet's filter, search and unique rows change nothing a formula reads from it", async (t) => {
	const { asked, sheet, show } = setUp(t, { answer: (kind) => (kind === "lookup" ? { found: true, values: ["7"] } : { rows: 39, count: 39, numbers: 39, sum: 10 }) });
	const sessions = [];
	const read = globalThis.fetch;
	globalThis.fetch = (url, init) => { if (/query-sessions$/.test(String(url))) sessions.push(JSON.parse(init.body)); return read(url, init); };
	Object.assign(sheet.objects[0].runtime, { filters: [{ column: "id", operator: "equals", value: "K1" }], search: "West", unique: true, sort: "net" });
	for (const [formula, value] of [["=SUM(Orders!B:B)", 10], ['=SUMIFS(Orders!B:B, Orders!A:A, "K1")', 10], ['=XLOOKUP("K900", Orders!A:A, Orders!B:B)', "7"]]) {
		const got = await show(formula);
		assert.deepEqual([got.value, got.note, got.offered], [value, "", false], formula);
	}
	assert.ok(asked.length >= 3);
	assert.deepEqual(sessions.map(({ sort, search, filters, unique }) => [sort, search, filters, unique]), sessions.map(() => ["net", "", [], undefined]), "read unfiltered, in its sort");
});

// scale (round 34): a formula over 10,000 pasted cells made every edit wait seconds.
test("a range of thousands of typed cells names its rows once, not once a cell", (t) => {
	setUp(t, { answer: () => ({}) });
	const size = 4000;
	let named = 0;
	state.page = { ...state.page, rows: Array.from({ length: size }, () => ({})), rowIds: Array.from({ length: size }, (_, index) => `position:${index + 1}`) };
	state.pageRowNumbers = state.page.rows.map((_, index) => index + 1);
	fakeActions({ globalRowNumber: (row) => row + 1, createQuerySnapshot: () => { named += 1; return { source: "gridline:sheet", sort: "", filters: [], columns: [], calculatedColumns: [] }; } });
	for (let row = 0; row < size; row += 1) state.values[`position:${row + 1}${sep}${state.page.columns[0].key}`] = row + 1;
	const formula = values.createFormulaRecord(`=SUM(A1:A${size})`);
	assert.deepEqual(formula.ranges, {}, "a blank sheet keeps no list of a range's cells: its rows never move");
	state.formulas = { [values.formulaCellKey(0, 1)]: formula };
	const sum = (size * (size + 1)) / 2;
	assert.equal(values.getCellValue(0, 1), sum);
	named = 0;
	state.formulaValueCache.clear();
	assert.equal(values.getCellValue(0, 1), sum);
	assert.ok(named < 20, `the view was read ${named} times`);
	// A cell changed is in the next answer.
	state.values[values.formulaCellKey(9, 0)] = 1010;
	state.formulaValueCache.clear();
	assert.equal(values.getCellValue(0, 1), sum + 1000);
});

// Round 35: a filled column of lookups asked one query for each cell.
for (const on of ["Orders", "Report"]) {
	test(`a filled column of lookups and totals is one request each on ${on === "Orders" ? "the table's own sheet" : "a sheet beside it"}`, async (t) => {
		const { asked } = setUp(t, {
			on, answer: (kind, body) => (kind === "lookup"
				? { each: body.values.map((value) => (value === "K3" ? { found: false } : { found: true, values: [`net of ${value}`] })) }
				: { each: body.each.map(([{ criterion }]) => ({ rows: 1, count: 1, numbers: 1, sum: Number(criterion.slice(1)) })) }),
		});
		const from = on === "Orders" ? "" : "Orders!";
		// A busy machine may take longer over the rows off screen than a drawing may.
		const moment = queueHooks.aheadMs;
		queueHooks.aheadMs = 10_000;
		t.after(() => { queueHooks.aheadMs = moment; });
		const formula = (row, column) => (column === 0 ? `=XLOOKUP("K${row + 1}", ${from}A:A, ${from}B:B)` : `=SUMIFS(${from}B:B, ${from}A:A, ">${row + 1}")`);
		for (let row = 0; row < 90; row += 1) for (const column of [0, 1]) state.formulas[values.formulaCellKey(row, column)] = values.createFormulaRecord(formula(row, column));
		// Only the first rows are on screen; the rest of the column is asked for with them.
		const read = (rows) => { state.formulaValueCache.clear(); return rows.flatMap((row) => [0, 1].map((column) => values.getCellValue(row, column))); };
		for (let turn = 0; turn < 8 && read([0, 1, 2]).includes("#BUSY!"); turn += 1) await wait();
		assert.deepEqual(read([0, 1, 2]), ["net of K1", 1, "net of K2", 2, "#N/A", 3]);
		assert.deepEqual(read([50, 89]), ["net of K51", 51, "net of K90", 90]);
		assert.deepEqual(asked.map(([kind, body]) => [kind, (body.values || body.each).length]).sort(), [["lookup", 90], ["totals", 90]]);
	});
}

test("INDEX with MATCH and COUNTUNIQUE ask Snowflake one structured question each", async (t) => {
	for (const on of ["Orders", "Report"]) {
		const { asked, show } = setUp(t, { on, answer: (kind) => (kind === "lookup" ? { found: true, values: ["7"] } : { rows: 9, count: 9, numbers: 0, distinct: 4 }) });
		const from = on === "Orders" ? "" : "Orders!";
		assert.equal((await show(`=INDEX(${from}B:B, MATCH("K900", ${from}A:A, 0))`)).value, "7");
		assert.equal((await show(`=COUNTUNIQUE(${from}A:A)`)).value, 4);
		assert.deepEqual(asked.map(([kind, { when, ...body }]) => [kind, body]), [
			["lookup", { column: "id", value: "K900", returns: ["net"] }], ["totals", { columns: ["id"], distinct: true }],
		]);
		assert.match((await show(`=MATCH("K900", ${from}A:A)`)).reason, /asks MATCH for the nearest value in a whole column/);
		assert.equal(asked.length, 2, "nothing is read for a formula that is refused");
		forgetSheetTotals();
		forgetColumnTotals();
	}
});

// scale (round 35): a fixed total of the whole table needed a second copy of it.
for (const on of ["Orders", "Report"]) {
	test(`ALLROWS leaves the table's filter out of whole columns, from ${on === "Orders" ? "its own sheet" : "another"}`, async (t) => {
		const sessions = [];
		const filters = [{ column: "id", operator: "contains", value: "K1" }];
		const { asked, show } = setUp(t, { on, view: { filters }, answer: (kind, body) => (kind === "lookup" ? { found: true, values: ["7"] } : { rows: 9, count: 9, numbers: 9, sum: 90, distinct: 4, ...(body.when?.length ? { sum: 5 } : {}) }) });
		if (on === "Orders") state.filters = filters;
		const read = globalThis.fetch;
		globalThis.fetch = (url, init) => { if (/query-sessions$/.test(String(url))) sessions.push(JSON.parse(init.body)); return read(url, init); };
		const from = on === "Orders" ? "" : "Orders!";
		const plain = await show(`=SUM(${from}B:B)`);
		assert.equal(plain.offered, on === "Orders", "only its own sheet's filter is offered to be left out");
		sessions.length = 0;
		const all = await show(`=ALLROWS(SUM(${from}B:B) + SUMIFS(${from}B:B, ${from}A:A, "K1") + COUNTUNIQUE(${from}A:A))`);
		assert.deepEqual([all.value, all.offered], [99, false]);
		assert.equal(all.note, `Every row of ${on === "Orders" ? "this sheet" : "Orders"}, whatever its filters`);
		assert.equal((await show(`=ALLROWS(INDEX(${from}B:B, MATCH("K9", ${from}A:A, 0)))`)).value, "7");
		assert.ok(sessions.every((session) => session.filters.length === 0), JSON.stringify(sessions));
		const both = await show(`=SUM(${from}B:B) / ALLROWS(SUM(${from}B:B))`);
		assert.deepEqual([both.value, both.offered], [1, on === "Orders"], "only what is inside covers every row of its own sheet");
		assert.ok(asked.length >= 3);
	});
}

// scale (round 35): nothing could stop a sheet of formulas being worked out.
test("stopping formulas gives up their questions, asks nothing more, and goes on when told to", async (t) => {
	quietToast(t);
	let release = [];
	const { asked } = setUp(t, { answer: () => new Promise((resolve) => release.push(() => resolve({ rows: 5, count: 5, numbers: 5, sum: 10 }))) });
	t.after(() => { letFormulasGoOn(); release.forEach((each) => each()); });
	const write = (texts) => {
		state.formulas = Object.fromEntries(texts.map((text, row) => [values.formulaCellKey(row, 1), values.createFormulaRecord(text)]));
		state.formulaValueCache.clear();
	};
	const read = (count) => Array.from({ length: count }, (_, row) => values.getCellValue(row, 1));
	const sums = ["=SUM(Orders!B:B)", '=IFERROR(SUMIFS(Orders!B:B, Orders!A:A, "K1"), 0)', "=B1+1"];
	write(sums);
	assert.deepEqual(read(3), ["#BUSY!", "#BUSY!", "#BUSY!"]);
	await wait();
	assert.equal(asked.length, 2);
	assert.equal(formulaQuestions(), 2);
	stopFormulas();
	assert.equal(formulaQuestions(), 0, "nothing is on its way");
	assert.deepEqual(read(3), ["#STOPPED!", "#STOPPED!", "#STOPPED!"], "IFERROR does not make a number of it");
	assert.match(values.errorReason("#STOPPED!", values.formulaForCell(0, 1)).summary, /was stopped before Snowflake answered/);
	write([...sums, "=COUNTA(Orders!A:A)"]);
	assert.deepEqual(read(4), ["#STOPPED!", "#STOPPED!", "#STOPPED!", "#BUSY!"], "one typed after that asks for itself");
	await wait();
	assert.equal(asked.length, 3, "and the stopped ones do not");
	release.splice(0).forEach((each) => each());
	await wait(50);
	goOnWithFormulas();
	assert.deepEqual(read(2), ["#BUSY!", "#BUSY!"]);
	await wait();
	release.splice(0).forEach((each) => each());
	await wait(50);
	state.formulaValueCache.clear();
	assert.deepEqual(read(3), [10, 10, 11]);
});

test("one stopped formula typed in again goes on alone", async (t) => {
	quietToast(t);
	const { asked } = setUp(t, { answer: () => ({ rows: 5, count: 5, numbers: 5, sum: 10 }) });
	t.after(letFormulasGoOn);
	state.formulas = { [values.formulaCellKey(0, 1)]: values.createFormulaRecord("=SUM(Orders!B:B)"), [values.formulaCellKey(1, 1)]: values.createFormulaRecord("=COUNT(Orders!B:B)") };
	const read = () => { state.formulaValueCache.clear(); return [values.getCellValue(0, 1), values.getCellValue(1, 1)]; };
	read();
	stopFormulas();
	assert.deepEqual(read(), ["#STOPPED!", "#STOPPED!"]);
	assert.equal(letFormulaGoOn("=SUM(Orders!B:B)"), true);
	read();
	await wait();
	assert.deepEqual([read(), asked.length], [[10, 5], 1], "a total already read for the other answers it too");
});

// scale (round 36): SUBTOTAL was "Unsupported function".
test("SUBTOTAL totals what another sheet's filter leaves, and SUMPRODUCT with conditions is SUMIFS", async (t) => {
	const filters = [{ column: "id", operator: "contains", value: "K1" }];
	const sessions = [];
	const { asked, show } = setUp(t, { view: { filters }, answer: (kind, body) => ({ rows: 9, count: 9, numbers: 9, sum: body.when?.length ? 5 : 90 }) });
	const read = globalThis.fetch;
	globalThis.fetch = (url, init) => { if (/query-sessions$/.test(String(url))) sessions.push(JSON.parse(init.body)); return read(url, init); };
	const total = await show("=SUBTOTAL(9, Orders!B:B)");
	assert.deepEqual([total.value, total.note, total.offered], [90, "9 of about 900,000 rows: filtered on Orders", false]);
	assert.deepEqual(sessions.at(-1).filters, filters, "as that sheet shows it");
	asked.length = 0;
	for (const formula of ['=SUMPRODUCT((Orders!A:A="K*")*Orders!B:B)', '=SUMPRODUCT(--(Orders!A:A="K*"), Orders!B:B)']) {
		assert.equal((await show(formula)).value, 5, formula);
	}
	assert.deepEqual(asked.map(([, body]) => body.when), [[{ column: "id", criterion: "=K~*" }]], "one question, of the value as it is");
	assert.equal((await show('=SUMPRODUCT(--(Orders!A:A="K1"))')).value, 9, "a count");
	assert.equal((await show("=SUMPRODUCT(Orders!B:B, Orders!B:B)")).value, 90, "a weighted sum");
	assert.deepEqual(asked.at(-1)[1].times, ["net"]);
	for (const formula of ['=SUMPRODUCT((LEFT(Orders!A:A)="K")*Orders!B:B)', '=SUMPRODUCT((Orders!A:A="K1"), Orders!B:B)']) {
		const refused = await show(formula);
		assert.equal(refused.value, "#VALUE!", formula);
		assert.match(refused.reason, /SUMPRODUCT/, formula);
	}
});
