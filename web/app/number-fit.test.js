import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ hashesFor, isFigure, showFit }, fit, { pivotCutFigures }, { state }] = await loadBrowserModules(["./number-fit.js", "./column-fit.js", "./pivot-scroll.js", "./state.js"]);

test("numbers and dates are figures; text, errors and blanks may be cut", () => {
	assert.equal(isFigure(505418666789, "$505,418,666,789", "currency"), true);
	assert.equal(isFigure("505418666789.25", "$505,418,666,789.25", "currency"), true, "a decimal Snowflake sent as text");
	assert.equal(isFigure("2026-10-27", "2026-10-27", "date"), true);
	assert.equal(isFigure(46322, "Oct 27, 2026", "general", { numberFormat: "date" }), true);
	assert.equal(isFigure("2026-10-27", "2026-10-27", "general"), true, "a date typed on a blank sheet");
	assert.equal(isFigure("Northeast region", "Northeast region", "general"), false);
	assert.equal(isFigure("High", "High", "number"), false, "an IF that answers in words");
	assert.equal(isFigure(42, "42", "general", { numberFormat: "text" }), false, "a number kept as text");
	assert.equal(isFigure("#DIV/0!", "#DIV/0!", "number"), false);
	for (const nothing of [null, undefined, ""]) assert.equal(isFigure(nothing, "", "number"), false);
	assert.equal(isFigure(true, "TRUE", "number"), false);
});

test("as many # as fit, and at least one", () => {
	assert.equal(hashesFor(36, 7.2), "#####");
	assert.equal(hashesFor(-4, 7.2), "#");
});

// firstrun (round 33): $505,418,666,789 showed as "$505,418,666…", which reads as millions.
test("a number that does not fit keeps its text, and its tooltip says it whole until it fits again", () => {
	const names = new Set();
	const properties = {};
	const cell = { title: "=Pivot!C2", textContent: "$505,418,666,789", dataset: {}, classList: { add: (name) => names.add(name), remove: (name) => names.delete(name) }, style: { setProperty: (name, value) => { properties[name] = value; } } };
	showFit(cell, false, cell.textContent, { room: 80, character: 8, beyond: 12.4 });
	showFit(cell, false, cell.textContent, { room: 40, character: 8 });
	assert.deepEqual([names.has("does-not-fit"), cell.title, cell.dataset.hashes, cell.textContent], [true, "$505,418,666,789\n=Pivot!C2", "#####", "$505,418,666,789"]);
	assert.equal(properties["--beyond"], "0px");
	showFit(cell, true, cell.textContent);
	assert.deepEqual([names.size, cell.title], [0, "=Pivot!C2"]);
});

test("a blank sheet's column widens for a number, unless the person sized it", (t) => {
	const kept = { page: state.page, columnFit: state.columnFit, columnLayout: state.columnLayout };
	t.after(() => Object.assign(state, kept));
	Object.assign(state, { page: { columns: [{ key: "A", width: 100 }, { key: "B", width: 100 }, { key: "C", width: 100 }] }, columnFit: null, columnLayout: { widths: { B: 100 } } });
	let drawn = 0;
	const needs = new Map([["A", 146], ["B", 146], ["C", 900]]);
	assert.equal(fit.growColumns(needs, () => { drawn += 1; }), true);
	assert.deepEqual([fit.currentFittedWidths(), drawn], [{ A: 146, C: fit.maximumFittedWidth }, 1]);
	state.page.columns = [{ key: "A", width: 146 }, { key: "B", width: 100 }, { key: "C", width: fit.maximumFittedWidth }];
	assert.equal(fit.growColumns(needs, () => assert.fail("drawn again for nothing")), false, "at its limit it shows ##### and is left");
});

test("in a pivot only the values of the column at the right edge can lack room", () => {
	const columns = [{ key: "0", width: 240, label: true, pinned: true }, { key: "1", width: 150 }, { key: "2", width: 150 }];
	assert.deepEqual(pivotCutFigures({ gutter: 52, columns }, { scrollLeft: 0, viewportWidth: 502 }), { place: 3, room: 150 - 91 - 2, beyond: 91 });
	assert.deepEqual(pivotCutFigures({ gutter: 52, columns }, { scrollLeft: 0, viewportWidth: 900 }), {});
});
