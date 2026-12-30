import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [leftOut, { state }, { withoutPivotFields }] = await loadBrowserModules(["./schedule-left-out.js", "./state.js", "./pivot-restricted.js"]);
const initial = { ...state };
const count = { function: "count", column: "" };
const nameOf = (key) => ({ pay: "Pay", band: "Pay band", double: "Double pay" }[key] || key);
const view = (columns, more = {}) => ({ source: "S", format: "csv", columns, ...more });
const bands = { format: "xlsx", pivot: { source: "S", rows: ["band"], columns: ["region"], measures: [count] }, pivotOptions: { values: [{ measure: 0, kind: "percentOfColumn", compareTo: 0, name: "Count of Rows (% of column total)" }] } };
const part = (name, request, sheet = null, schedule = {}) => ({ schedule: { id: name, name, sheets: [], ...schedule }, sheet, name: sheet === null ? name : `Sheet ${sheet}`, pivot: Boolean(request.pivot), request });
const keys = ["pay", "band", "double"];

// hr (round 33): the message listed every column built from pay, though the
// pack only ever had the pay band.
test("each schedule is told only of the columns it holds", () => {
	const pack = part("Pack", bands);
	const daily = part("Daily", view(["region", "pay", "double"]));
	assert.deepEqual(leftOut.sentAcross([pack], "S", keys), ["band"]);
	assert.equal(leftOut.sendingText([pack], "S", keys, nameOf), "The scheduled export Pack still sends Pay band, built from it");
	assert.equal(leftOut.sendingText([daily, pack], "S", keys, nameOf), "The scheduled export Daily still sends it; Pack still sends Pay band, built from it");
	assert.equal(leftOut.tookText([{ part: daily }, { part: pack }], "S", keys, nameOf), "Took Pay and Double pay out of Daily; Pay band out of Pack, from their next run.");
});

test("a pivot that loses its only row field is offered to be held back", () => {
	const alone = part("Bands", bands);
	const packed = part("Pack", bands, 0, { sheets: [{ name: "Sheet 0", request: bands }] });
	const kept = part("Regions", { ...bands, pivot: { ...bands.pivot, rows: ["region", "band"], columns: [] } });
	const without = (each) => leftOut.withoutKeys(each.request, "S", keys, nameOf);
	const empties = leftOut.emptied([alone, packed, kept], without);
	assert.deepEqual(empties.map(({ part: each, left }) => [each.name, left]), [["Bands", "one row with no label"], ["Sheet 0", "one row with no label"]]);
	assert.equal(leftOut.holdLabel(empties.slice(0, 1)), "Pause Bands until the restriction is lifted and you put it back, as it would be one row with no label");
	assert.equal(leftOut.holdLabel(empties.slice(1)), "Leave the sheet Sheet 0 out of Pack until the restriction is lifted and you put it back, as it would be one row with no label");
	assert.equal(leftOut.heldText([alone]), "Paused Bands until the restriction is lifted and you put it back.");
	assert.equal(leftOut.whatIsLeft(part("V", view(["pay"])), without(part("V", view(["pay"])))), "nothing");
	assert.equal(leftOut.holdLabel([]), "");
});

// hr (round 33): "Leave it out" sent a count instead of the % the pack had.
test("no first key is not taken for the column that Count of Rows lacks", () => {
	const [a, b] = [["pay", "band"], ["", "pay", "band"]].map((gone) => withoutPivotFields(bands, "S", gone, nameOf));
	assert.deepEqual(a.pivotOptions, b.pivotOptions);
	assert.deepEqual(b.pivotOptions.values, bands.pivotOptions.values);
	assert.deepEqual(b.pivot.measures, [count]);
});

// hr (round 33): a first email said the file no longer had columns it never had.
test("a schedule tells of what a restriction took out only when it held it", () => {
	const taken = { values: [{ function: "sum", column: "pay", name: "Sum of Pay" }], columns: ["band", "double"], order: "sort", instead: true };
	const definition = { ...view(["region"]), takenOut: taken };
	assert.equal(leftOut.knownTakenOut(definition).takenOut, undefined, "a new one held nothing");
	const before = { values: [], columns: ["old"], order: "", instead: false };
	assert.deepEqual(leftOut.knownTakenOut(definition, view(["region", "band"], { takenOut: before })).takenOut, { values: [], columns: ["old", "band"], order: "", instead: false });
	const pivot = { pivot: { source: "S", rows: ["region"], columns: [], measures: [{ function: "sum", column: "pay" }] } };
	assert.deepEqual(leftOut.knownTakenOut(definition, pivot).takenOut, { values: taken.values, columns: [], order: "", instead: true });
	assert.equal(leftOut.knownTakenOut(definition, view(["region"])).takenOut, undefined);
});

const kept = (request, more = {}) => ({ columns: [{ source: "S", column: "pay" }], request, fingerprint: "before", ...more });

test("a schedule's card says what it still leaves out, and what holds it back", () => {
	const restricted = view(["region", "pay"], { restrictedColumns: ["pay"] });
	const lines = (schedule) => leftOut.leftOutLines({ id: "a", name: "Txn book", request: view(["region"]), sheets: [], ...schedule }, nameOf).map(({ text, column }) => [text, Boolean(column)]);
	assert.deepEqual(lines({}), []);
	assert.deepEqual(lines({ leftOut: kept(restricted) }), [], "while it is restricted the card says so already");
	assert.deepEqual(lines({ leftOut: kept(view(["region", "pay"])) }), [["Pay is no longer restricted, but this schedule still leaves it out.", true]]);
	assert.deepEqual(lines({ leftOut: kept(restricted, { whole: true }) }), [["Paused while Pay is restricted: nothing useful would be left to send.", false]]);
	assert.deepEqual(lines({ sheets: [{ name: "Bands", request: bands, leftOut: kept(bands, { whole: true }) }] }), [["Pay is no longer restricted, but its sheet Bands is still left out.", true]]);
	assert.equal(leftOut.isPaused({ leftOut: { whole: true }, sheets: [{}] }), false);
	assert.equal(leftOut.isPaused({ leftOut: { whole: true } }), true);
});

test("a column comes back as it was sent, without another that is still restricted", async (t) => {
	t.after(() => Object.assign(state, initial));
	const sent = [];
	const before = view(["region", "pay", "double", "bonus"]);
	const schedules = [
		{ id: "a", name: "Daily", request: view(["region", "bonus"]), leftOut: kept(before) },
		{ id: "b", name: "Other", request: view(["region"]), leftOut: { columns: [{ source: "S", column: "age" }], request: before } },
		{ id: "c", name: "Both", request: view(["region"]), leftOut: { columns: [{ source: "S", column: "pay" }, { source: "S", column: "bonus" }], request: { ...before, restrictedColumns: ["bonus"] }, fingerprint: "before" } },
	];
	globalThis.fetch = async (path, options = {}) => {
		if (options.method === "PUT") sent.push([path, JSON.parse(options.body)]);
		return { ok: true, status: 200, json: async () => ({ schedules }) };
	};
	state.worksheets = [];
	const parts = await leftOut.partsWithout("s", "pay");
	assert.deepEqual(parts.map((each) => each.schedule.name), ["Daily", "Both"]);
	const { back, left } = await leftOut.putBack(parts, "S", "pay", () => [], nameOf);
	assert.deepEqual([back.map((each) => each.schedule.name), left], [["Daily", "Both"], []]);
	assert.equal(leftOut.stillOutText(parts, "S", keys, nameOf), "Daily and Both still leave Pay and Double pay out.");
	assert.equal(leftOut.backText(back.slice(0, 1), "S", keys, nameOf), "Daily sends Pay and Double pay again, from the next run.");
	assert.deepEqual(sent[0], ["/api/v1/export-schedules/a/request", { export: before, fingerprint: "before", putBack: { source: "S", column: "pay" } }]);
	assert.deepEqual(sent[1][1].export.columns, ["region", "pay", "double"], "the bonus stays out");
	assert.notEqual(sent[1][1].fingerprint, "before");
});

// hr (round 35): West never sent Share of dept, and was said to leave it out.
test("a schedule is never said to leave out, or send again, a column it never sent", () => {
	const missing = (name, columns) => ({ ...part(name, view(["region"])), leftOut: kept(view(columns)) });
	const parts = [missing("West", ["region", "pay"]), missing("Leaders", ["region", "pay", "double"])];
	assert.equal(leftOut.stillOutText(parts, "S", keys, nameOf), "West still leaves Pay out; Leaders still leaves Pay and Double pay out.");
	assert.equal(leftOut.backText(parts, "S", keys, nameOf), "West sends Pay; Leaders sends Pay and Double pay again, from the next run.");
});
