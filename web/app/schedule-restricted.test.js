import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [restricted, columnsOf, { state }, { elements }, restrict, { changeHooks }, rules] = await loadBrowserModules(["./schedule-restricted.js", "./restricted-columns.js", "./state.js", "./elements.js", "./restrict-column.js", "./change-log.js", "./table-rules.js"]);

// The files share one state: each test leaves it as it was.
const initial = { ...state };

const sum = (column) => ({ function: "sum", column });
function open(t, restrictedKeys = ["pay"]) {
	t.after(() => Object.assign(state, initial));
	const calls = fakeActions();
	for (const box of [elements.columnSearch, elements.columnPanelSearch]) if (box) box.value = "";
	elements.columnList.children = [{}];
	Object.assign(state, {
		source: "S", worksheets: [], activeConnectedTableId: "", pivot: { rows: [], columns: [], measures: [] }, search: "", searchColumns: [], filters: [], editUndo: [], editRedo: [], page: { rows: [], columns: [], rowIds: [] },
		availableColumns: [{ key: "region", label: "Region", type: "text" }, { key: "pay", label: "Pay", type: "number" }, { key: "sales", label: "Sales", type: "number" }, { key: "twice", label: "Twice", type: "number", calculated: true }],
		calculatedColumns: [{ key: "twice", name: "Twice", label: "Twice", expression: "=[Pay]*2", dependencies: ["pay"] }],
		columnLayout: { order: ["region", "pay", "sales", "twice"], hidden: restrictedKeys, pinned: [], widths: {}, restricted: restrictedKeys },
	});
	return calls;
}
const spec = { key: "twice", name: "Twice", expression: "=[Pay]*2", type: "number" };
const view = { source: "S", format: "xlsx", sort: "", columns: ["region", "sales", "twice"], calculatedColumns: [{ ...spec, formulaLeftOut: true }], filters: [], search: "", searchColumns: ["region"] };

// hr (round 32): right after a restriction the card said that the sheet had
// changed, and "Use this view" put the column built from it back unasked.
test("what a restriction took out of a schedule is no change of the sheet", (t) => {
	open(t);
	const scheduled = columnsOf.withoutColumns({ ...view, columns: ["region", "pay", "sales", "twice"], calculatedColumns: [spec], searchColumns: undefined }, ["pay", "twice"]);
	assert.deepEqual(restricted.differencesSince(scheduled, view), []);
	assert.deepEqual(restricted.differencesSince(scheduled, { ...view, sort: "sales", direction: "asc" }), ["sort"], "a change of the person's still is one");
	assert.deepEqual(restricted.differencesSince({ ...view, columns: ["region", "sales"], calculatedColumns: [spec] }, view), [], "nor one the schedule never sent");
	assert.deepEqual(restricted.differencesSince({ ...view, calculatedColumns: [spec] }, { ...view, columns: ["region", "sales"] }), ["no longer shows Twice"], "one it does send, hidden now, is");
});

test("a pivot's request as the server keeps it is compared without what it fills in", (t) => {
	open(t);
	const pivot = { source: "S", search: "", searchColumns: ["region"], filters: [], rows: ["region"], columns: [], measures: [{ function: "count", column: "" }], limit: 500 };
	const now = { fileName: "P", format: "xlsx", pivot, pivotOptions: { values: [{ measure: 0, name: "Count of Rows" }], chart: { type: "bar", value: 0, title: "Count of Rows by Region", titlePeriods: true } } };
	const kept = { source: "S", limit: 0, sort: "", direction: "", columns: null, fileName: "P", format: "xlsx", pivot: { source: "S", filters: null, rows: ["region"], columns: null, measures: [{ function: "count" }], limit: 500 }, pivotOptions: { values: [{ measure: 0, name: "Count of Rows" }], chart: { type: "bar", value: 0, title: "Count by Region", titlePeriods: true } }, takenOut: { instead: true, values: [{ function: "sum", column: "pay" }] } };
	assert.deepEqual(restricted.differencesSince(kept, now), []);
	assert.deepEqual(restricted.differencesSince(kept, { ...now, pivot: { ...pivot, rows: ["sales"] } }), ["its row fields"]);
	const whole = { ...now, pivot: { ...pivot, measures: [{ function: "count", column: "", decimals: 0 }] } };
	assert.deepEqual(restricted.differencesSince(kept, whole), ["its values"], "no decimals is a choice, not a part left empty");
});

async function answer(value, definition, scheduled) {
	const listeners = [];
	Object.assign(elements.keepOutDialog, { open: false, showModal() { this.open = true; }, close(result) { this.open = false; this.returnValue = result; for (const run of listeners.splice(0)) run({}); }, addEventListener: (name, run) => listeners.push(run), removeEventListener() {} });
	const asked = restricted.askedAboutRestricted(definition, "Board pack", scheduled);
	await new Promise((resolve) => setTimeout(resolve, 5));
	const shown = elements.keepOutDialog.open;
	if (shown) elements.keepOutDialog.close(value);
	return { shown, result: await asked };
}

test("a schedule gets a column built from a restricted one only when asked for", async (t) => {
	open(t);
	elements.keepOutList.replaceChildren = (...items) => { elements.keepOutList.children = items; };
	const kept = await answer("out", view);
	assert.ok(kept.shown);
	assert.match(elements.keepOutList.children[0].textContent, /^Twice: Uses Pay, a restricted column/);
	assert.deepEqual([kept.result.definition.columns, kept.result.out], [["region", "sales"], ["Twice"]]);
	assert.deepEqual((await answer("send", view)).result, { definition: view, out: [], kept: ["Twice"], chosen: ["twice"] });
	assert.deepEqual(kept.result.chosen || [], []);
	assert.deepEqual(restricted.withChosen(view, { chosen: ["twice"] }).restrictedChosen, ["twice"], "the audit log is told that it was chosen");
	assert.equal((await answer("", view)).result, null, "cancelled");
	assert.equal((await answer("", view, { ...view })).shown, false, "one it sends already is not asked about again");
	const only = await answer("out", { ...view, columns: ["twice"] });
	assert.equal(elements.keepOutConfirm.hidden, true, "nothing would be left");
	assert.equal(only.result, null);
});

test("a pivot of a column built from a restricted one is asked about too", async (t) => {
	open(t);
	const pivot = { format: "xlsx", pivot: { source: "S", rows: ["region"], columns: [], measures: [sum("sales"), sum("twice")] }, pivotOptions: { values: [{ measure: 0, name: "Sum of Sales" }, { measure: 1, name: "Sum of Twice" }] } };
	const { result } = await answer("out", pivot);
	assert.deepEqual(result.definition.pivot.measures, [sum("sales")]);
	assert.equal(elements.keepOutEffect.textContent, "Left out, the file will no longer have Sum of Twice.");
});

// steward (round 32): only schedules that send it were named, and leaving it in one was not logged.
test("the dialog names schedules that filter, sort or match by the column, and leaving it in is logged", async (t) => {
	t.after(() => { changeHooks.onChange = null; });
	const calls = open(t, []);
	state.columnLayout = { order: ["region", "pay", "sales", "twice"], hidden: [], pinned: [], widths: {} };
	elements.scheduledExportsButton.hidden = false;
	const schedules = [
		{ id: "a", name: "Keeps", request: { source: "S", columns: ["region", "pay"], filters: [] } },
		{ id: "b", name: "Filters", request: { source: "S", columns: ["region"], filters: [{ column: "pay", operator: "greater_than", value: "987" }] } },
		{ id: "c", name: "Matches", request: { pivot: { source: "T", rows: ["area"], columns: [], measures: [sum("x")] }, pivotOptions: { compare: { source: "S", rows: ["pay"], columns: [], measures: [sum("sales")] } } } },
	];
	const sent = [];
	globalThis.fetch = async (path, options = {}) => {
		if (options.method === "PUT") sent.push([path, options.body]);
		return { ok: true, status: 200, json: async () => ({ schedules }) };
	};
	Object.assign(elements.restrictColumnDialog, { open: false, showModal() { this.open = true; }, close() { this.open = false; } });
	const heard = [];
	changeHooks.onChange = (change) => heard.push(change);
	let confirm;
	elements.confirmRestrictColumn.addEventListener = (name, run) => { confirm = run; };
	restrict.registerRestrictColumnEvents();
	restrict.askToRestrict("pay");
	await new Promise((resolve) => setTimeout(resolve, 20));
	const said = elements.restrictSchedulesText.textContent;
	assert.match(said, /^The scheduled export Keeps still sends it/);
	assert.match(said, /Filters filters its rows by it; Matches matches the two tables by it\. That stays/);
	assert.doesNotMatch(said, /987/);
	elements.restrictSchedulesCheck.checked = false;
	confirm();
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(sent.map(([path]) => path), ["/api/v1/export-schedules/restrictions"], "no schedule was changed");
	assert.deepEqual(heard.map(({ action, text, source }) => [action, text, source]), [["restrict", "Restricted Pay", "S"], ["schedule", "Left Pay, just restricted, in the schedule Keeps: it goes on sending it", "S"]]);
	assert.ok(calls.some(([name, text]) => name === "showToast" && /Keeps still sends it/.test(text)));
});

test("a heading says what restricted column its formula reads", (t) => {
	open(t);
	const label = (key) => (key === "pay" ? "Pay" : key);
	assert.equal(columnsOf.restrictedSourceText({ key: "twice", calculated: true }, state.calculatedColumns, state.columnLayout, label), "Built from Pay, restricted");
	assert.equal(columnsOf.restrictedSourceText({ key: "twice", calculated: true }, state.calculatedColumns, {}, label), "");
	assert.equal(columnsOf.restrictedSourceText({ key: "region" }, state.calculatedColumns, state.columnLayout, label), "");
});

test("the history says what was left out of a schedule by choice", () => {
	assert.equal(restricted.keptText({ kept: [], out: ["Pay copy"] }), ", leaving out Pay copy (restricted, or built from a restricted column)");
	assert.equal(restricted.keptText({ kept: ["Pay copy"], out: [] }), ", with Pay copy (restricted, or built from a restricted column)");
});

// hr (round 35): a card named what was built from the column but not the
// column itself, and a rows sheet that lost only the column was not told of.
test("a schedule's card names the restricted column and every sheet that lost it", (t) => {
	open(t);
	const out = (request, more = {}) => ({ columns: [{ source: "S", column: "pay" }], request: { ...request, restrictedColumns: ["pay"] }, ...more });
	const rows = { source: "S", columns: ["region"] };
	const pivot = { pivot: { source: "S", rows: ["region"], columns: [], measures: [{ function: "count" }] } };
	const before = { pivot: { ...pivot.pivot, measures: [sum("pay")] } };
	const instead = { values: [{ function: "sum", column: "pay", name: "Sum of Pay" }], columns: [], instead: true };
	const pack = { id: "a", name: "West", request: rows, leftOut: out({ source: "S", columns: ["region", "pay"] }), sheets: [{ name: "Medians", request: pivot, leftOut: out(before) }, { name: "Bands", request: pivot, leftOut: out(before, { whole: true }) }], restricted: [{ sheet: "Medians", takenOut: instead }] };
	const named = (key) => ({ pay: "Pay", twice: "Twice" })[key];
	assert.deepEqual(restricted.takenOutLines(pack, named), ["Because Pay is restricted, its first sheet no longer has Pay.", "Because Pay is restricted, its sheet Medians shows Count of Rows instead of Sum of Pay."]);
	const alone = { id: "b", name: "Leaders", request: rows, leftOut: out({ source: "S", columns: ["region", "pay", "twice"] }), sheets: [], restricted: [{ takenOut: { values: [], columns: ["twice"] } }] };
	assert.deepEqual(restricted.takenOutLines(alone, named), ["Because Pay is restricted, it no longer has Pay and Twice."]);
	assert.deepEqual(restricted.takenOutLines({ ...alone, leftOut: undefined }, named), ["Because of a restriction, it no longer has Twice."]);
	assert.deepEqual(restricted.takenOutLines({ id: "c", name: "Plain", request: rows, sheets: [] }, named), []);
});

// steward (round 40): a column restricted for everyone was said to be "no
// longer shown", with runs still sending it as it was then; no run can.
test("a column restricted for everyone is no change of the sheet", async (t) => {
	open(t);
	const before = { fetch: globalThis.fetch, source: state.source };
	t.after(async () => {
		globalThis.fetch = async () => ({ ok: true, json: async () => ({ restricted: [] }) });
		state.source = "S-none";
		await rules.noteTableShown();
		Object.assign(state, { source: before.source });
		globalThis.fetch = before.fetch;
	});
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ available: true, restricted: [{ column: "target", label: "Target" }] }) });
	state.source = "S";
	await rules.noteTableShown();
	const shown = { source: "S", format: "xlsx", columns: ["region", "sales"], filters: [], search: "" };
	assert.deepEqual(restricted.differencesSince({ ...shown, columns: ["region", "target", "sales"] }, shown), []);
});
