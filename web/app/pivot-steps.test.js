import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";

const [steps, { state }, panel, { elements }] = await loadBrowserModules(["./pivot-steps.js", "./state.js", "./pivot-panel.js", "./elements.js"]);
const names = ["pivot", "pivotResult", "pivotHeld", "pivotCollapsed", "pivotStale", "pivotStatus", "pivotDraft", "pivotController", "editUndo", "editRedo", "requestEpoch", "source", "search", "filters", "activeWorksheetId", "worksheets"];

const byRegion = { rows: ["region"], columns: [], measures: [{ function: "count", column: "" }] };
const byStatus = { ...byRegion, rows: ["status"] };
const resultOf = (rows, columns = 2) => ({ leaf: { rows: Array.from({ length: rows }, () => ({})), columns: Array.from({ length: columns }, () => ({})) } });

function setUp(t) {
	const before = Object.fromEntries(names.map((name) => [name, state[name]]));
	fakeActions();
	steps.forgetResults();
	Object.assign(state, { pivot: structuredClone(byRegion), pivotResult: resultOf(3), pivotHeld: null, pivotCollapsed: new Set(), pivotStale: false, pivotStatus: "", pivotDraft: null, pivotController: null, editUndo: [], editRedo: [], requestEpoch: 1, source: "DEMO", search: "", filters: [], activeWorksheetId: "sheet", worksheets: [{ id: "sheet", objects: [] }] });
	t.after(() => Object.assign(state, before));
}

// scale (round 30): the old pivot went blank while the new one was built.
test("the pivot on screen is held while another is built, and Cancel puts it and its undo step back", (t) => {
	setUp(t);
	const { pivotResult: shown } = state;
	state.editRedo = [{ label: "kept" }];
	steps.changePivot(structuredClone(byStatus), "Pivot update");
	assert.equal(state.pivotResult, null);
	assert.equal(steps.heldPivot().result, shown);
	assert.deepEqual(steps.asHeld(steps.heldPivot(), () => [state.pivot.rows, state.pivotResult === shown]), [["region"], true], "a scroll draws the old pivot's rows");
	assert.deepEqual([state.pivot.rows, state.pivotResult], [["status"], null], "and leaves the new one applied");
	// Changed again before it was built: Cancel goes back to before both.
	steps.changePivot({ ...byStatus, rows: ["restaurant"] }, "Pivot update");
	assert.equal(state.editUndo.length, 2);
	assert.equal(steps.putBackHeld(), true);
	assert.deepEqual([state.pivot.rows, state.pivotResult === shown, state.pivotHeld], [["region"], true, null]);
	assert.deepEqual([state.editUndo, state.editRedo], [[], [{ label: "kept" }]]);
});

test("a held pivot is not shown for another sheet or for other rows", (t) => {
	setUp(t);
	steps.holdPivot();
	assert.ok(steps.heldPivot());
	state.requestEpoch += 1;
	assert.equal(steps.heldPivot(), null, "the rows were read again");
	state.requestEpoch -= 1;
	state.activeWorksheetId = "other";
	assert.equal(steps.heldPivot(), null);
	assert.equal(steps.putBackHeld(), false);
});

// supply (round 30): Ctrl+Z said "Nothing to undo" after a pivot sort.
test("a change of the pivot is one undo step, and no change is none", (t) => {
	setUp(t);
	steps.changePivot({ ...byRegion, labelSort: "desc" }, "Pivot sort", { read: false });
	assert.ok(state.pivotResult, "a sort of the rows here keeps the result");
	assert.deepEqual(state.editUndo.map(({ label, domain, previous, next }) => [label, domain, previous.pivot.labelSort, next.pivot.labelSort]), [["Pivot sort", "pivot", undefined, "desc"]]);
	steps.changePivot({ ...byRegion, labelSort: "desc" }, "Pivot sort", { read: false });
	assert.equal(state.editUndo.length, 1);
});

test("undo draws the kept result without a read", (t) => {
	setUp(t);
	const { fetch } = globalThis;
	let reads = 0;
	globalThis.fetch = () => { reads += 1; return Promise.reject(new Error("no read expected")); };
	const { pivotPanel } = elements;
	elements.pivotPanel = { hidden: true };
	t.after(() => { globalThis.fetch = fetch; elements.pivotPanel = pivotPanel; });
	const { pivotResult: shown } = state;
	const previous = steps.pivotSnapshot();
	steps.changePivot(structuredClone(byStatus), "Pivot update");
	state.pivotResult = resultOf(5);
	state.pivotHeld = null;
	state.editRedo.push(state.editUndo.pop());
	panel.restorePivot(previous);
	assert.deepEqual([state.pivot.rows, state.pivotResult === shown, state.pivotHeld, reads], [["region"], true, null, 0]);
});

test("results are kept for the same rows only, few of them, and none out of date", (t) => {
	setUp(t);
	steps.keepResult();
	assert.equal(steps.keptResult(), state.pivotResult);
	state.search = "West";
	assert.equal(steps.keptResult(), null, "another search is other rows");
	state.search = "";
	for (let index = 0; index < 8; index += 1) {
		state.pivot = { ...byRegion, leafLimit: index };
		steps.keepResult();
	}
	state.pivot = byRegion;
	assert.equal(steps.keptResult(), null, "the ninth takes the oldest's place");
	state.pivotResult = resultOf(600_000);
	steps.keepResult();
	assert.equal(steps.keptResult(), null, "one larger than the room is not kept");
	state.pivotResult = resultOf(3);
	state.pivotStale = true;
	steps.keepResult();
	assert.equal(steps.keptResult(), null, "nor is one out of date");
	state.pivotStale = false;
	steps.keepResult();
	steps.forgetResults();
	assert.equal(steps.keptResult(), null, "a refresh forgets them");
});

// steward (round 30): a cached pivot said it was read when the page was loaded.
test("what is shown was read when its figures were, not when it was asked for", (t) => {
	setUp(t);
	const table = { lastRefreshedAt: "2026-12-27T12:05:00Z" };
	assert.deepEqual(steps.shownRead(table), { at: "2026-12-27T12:05:00Z", before: "" });
	state.pivotResult = { ...resultOf(1), readAt: "2026-12-27T12:01:00Z", readBefore: "all" };
	assert.deepEqual(steps.shownRead(table), { at: "2026-12-27T12:01:00Z", before: "all" });
	state.pivotResult = null;
	assert.deepEqual(steps.shownRead(null), { at: "", before: "" });
});
