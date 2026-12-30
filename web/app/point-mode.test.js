import assert from "node:assert/strict";
import test from "node:test";
import { clickSpot, cyclePointed, nameAt, pointAt, pointStep, pointsHere, referenceText } from "./point-mode.js";

const bounds = { first: 1, last: 100, columns: 10 };
const origin = { row: 10, column: 2 }; // C10, the cell being edited
const at = (row, column) => ({ row, column });
// on carries on from a step, as the next key or press does.
const on = (step) => ({ text: step.text, caret: step.caret, pointing: step.pointing });

test("a reference can go after =, an operator, a bracket or a comma, before the end or a closing bracket", () => {
	assert.equal(pointsHere("=", 1), true);
	assert.equal(pointsHere("=SUM(", 5), true);
	assert.equal(pointsHere("=SUM()", 5), true, "inside the brackets");
	assert.equal(pointsHere("=A1+", 4), true);
	assert.equal(pointsHere("=SUM(A1, ", 9), true, "after a comma and a space");
	assert.equal(pointsHere("=SUM", 4), false, "in a name: the arrows move the caret");
	assert.equal(pointsHere("=A1", 3), false);
	assert.equal(pointsHere("Sales", 5), false, "not a formula");
	assert.equal(pointsHere("=SUM(", 5, 3), false, "with text selected");
	assert.equal(pointsHere("=(B2", 2), false, "with a reference already after the caret");
	assert.equal(pointsHere('="a+', 4), false, "in quoted text");
	assert.equal(pointsHere('="it\'s"&', 8), true, "after quoted text with an apostrophe");
	assert.equal(pointsHere("=[Labor +", 9), false, "in a column's brackets");
});

test("arrows point from the cell being edited and write its reference in", () => {
	const up = pointStep({ text: "=SUM(", caret: 5, key: "ArrowUp", origin, bounds });
	assert.equal(up.text, "=SUM(C9");
	assert.equal(up.caret, 7);
	const again = pointStep({ ...on(up), key: "ArrowUp", origin, bounds });
	assert.equal(again.text, "=SUM(C8", "the same reference moves on, not a second one");
	const left = pointStep({ ...on(again), key: "ArrowLeft", origin, bounds });
	assert.equal(left.text, "=SUM(B8");
});

test("Shift with an arrow stretches the pointed reference to a range", () => {
	const first = pointStep({ text: "=SUM(", caret: 5, key: "ArrowUp", origin, bounds });
	const wider = pointStep({ ...on(first), key: "ArrowUp", shiftKey: true, origin, bounds });
	assert.equal(wider.text, "=SUM(C8:C9");
	const across = pointStep({ ...on(wider), key: "ArrowRight", shiftKey: true, origin, bounds });
	assert.equal(across.text, "=SUM(C8:D9", "top-left to bottom-right");
	assert.equal(referenceText(at(5, 3), at(2, 0)), "A2:D5");
});

test("pointing stops at the sheet's edges and leaves other keys and typed text alone", () => {
	const top = pointStep({ text: "=", caret: 1, key: "ArrowUp", origin: at(1, 0), bounds });
	assert.equal(top.text, "=A1", "the first row stays the first row");
	assert.equal(pointStep({ text: "=", caret: 1, key: "Enter", origin, bounds }), null);
	const pointed = pointStep({ text: "=", caret: 1, key: "ArrowDown", origin, bounds });
	// Typing after the reference ends the pointing: the arrows move the caret.
	assert.equal(pointStep({ text: `${pointed.text}5`, caret: pointed.caret + 1, key: "ArrowLeft", pointing: pointed.pointing, origin, bounds }), null);
	assert.equal(pointStep({ text: "=", caret: 1, key: "ArrowDown", origin, bounds: { first: 0, last: 0, columns: 0 } }), null, "no rows to point at");
});

test("rows are numbered as the sheet shows them, deep in a large table too", () => {
	const deep = pointStep({ text: "=", caret: 1, key: "ArrowDown", origin: at(1000003, 1), bounds: { first: 999001, last: 1001000, columns: 8 } });
	assert.equal(deep.text, "=B1000004");
});

test("a click writes a cell, another click replaces it, and an operator accepts it", () => {
	const first = pointAt({ text: "=E1+", caret: 4, place: at(3, 5), origin });
	assert.equal(first.text, "=E1+F3");
	const second = pointAt({ ...on(first), place: at(4, 5), origin });
	assert.equal(second.text, "=E1+F4");
	const next = pointAt({ text: `${second.text}*`, caret: second.caret + 1, pointing: second.pointing, place: at(1, 0), origin });
	assert.equal(next.text, "=E1+F4*A1");
	assert.equal(pointAt({ text: "=E1+F4", caret: 6, place: at(1, 0), origin }), null, "a reference typed by hand is not replaced");
	assert.equal(pointAt({ text: "=E1+5", caret: 5, place: at(1, 0), origin }), null);
});

test("a click works before an operator, and over a reference selected in the text", () => {
	assert.equal(pointAt({ text: "=+E1", caret: 1, place: at(2, 0), origin }).text, "=A2+E1");
	assert.equal(pointAt({ text: "=SUM(E1:E9)", caret: 5, selectionEnd: 10, place: at(2, 0), origin }).text, "=SUM(A2)");
	assert.equal(clickSpot({ text: "=E1+F1", caret: 0, selectionEnd: 6 }), null, "the whole formula selected is not a reference");
	assert.equal(clickSpot({ text: "=5+F1", caret: 1, selectionEnd: 2 }), null, "nor is a number");
});

test("a drag and Shift stretch a range, and Ctrl adds another reference", () => {
	const first = pointAt({ text: "=SUM()", caret: 5, place: at(9, 4), origin });
	const range = pointAt({ ...on(first), place: at(2, 3), extend: true, origin });
	assert.equal(range.text, "=SUM(D2:E9)");
	const other = pointAt({ ...on(range), place: at(1, 6), add: true, origin });
	assert.equal(other.text, "=SUM(D2:E9,G1)");
	assert.equal(pointAt({ ...on(other), place: at(3, 6), extend: true, origin }).text, "=SUM(D2:E9,G1:G3)", "the last one stretches");
	assert.equal(pointAt({ text: "=SUM(", caret: 5, place: at(12, 2), extend: true, origin }).text, "=SUM(C10:C12", "Shift alone stretches from the active cell");
});

test("a heading gives the whole column, and headings a run of them", () => {
	const one = pointAt({ text: "=SUM(", caret: 5, kind: "column", place: { column: 4 }, origin });
	assert.equal(one.text, "=SUM(E:E");
	assert.equal(pointAt({ ...on(one), kind: "column", place: { column: 2 }, extend: true, origin }).text, "=SUM(C:E");
	assert.equal(pointAt({ ...on(one), place: at(2, 0), extend: true, origin }).text, "=SUM(A2", "a cell does not stretch a column");
});

test("another worksheet's cells are led by its name, and pointing moves between the two", () => {
	const there = pointAt({ text: "=SUM(", caret: 5, place: at(1, 0), prefix: "'Q4 plan'!", origin });
	const range = pointAt({ ...on(there), place: at(3, 1), extend: true, prefix: "'Q4 plan'!", origin });
	assert.equal(range.text, "=SUM('Q4 plan'!A1:B3");
	assert.equal(pointAt({ ...on(range), place: at(5, 5), extend: true, origin }).text, "=SUM(F5", "back home it starts anew");
	assert.equal(pointStep({ ...on(range), key: "ArrowDown", origin, bounds, prefix: "Sales!" }).text, "=SUM(Sales!C11");
});

test("F4 steps the whole reference pointed at, and the next click still replaces it", () => {
	const range = pointAt({ ...on(pointAt({ text: "=SUM()", caret: 5, prefix: "Sales!", place: at(1, 4), origin })), place: at(5, 4), extend: true, prefix: "Sales!", origin });
	let step = range;
	const seen = [];
	for (let press = 0; press < 4; press += 1) {
		step = cyclePointed(step);
		seen.push(step.text);
	}
	assert.deepEqual(seen, ["=SUM(Sales!$E$1:$E$5)", "=SUM(Sales!E$1:E$5)", "=SUM(Sales!$E1:$E5)", "=SUM(Sales!E1:E5)"]);
	const fixed = cyclePointed(range);
	assert.equal(fixed.caret, "=SUM(Sales!$E$1:$E$5".length, "an operator typed next goes after it");
	assert.equal(pointAt({ ...on(fixed), place: at(7, 0), origin }).text, "=SUM(A7)");
	assert.equal(cyclePointed(pointAt({ text: "=SUM(", caret: 5, kind: "column", place: { column: 4 }, origin })).text, "=SUM($E:$E");
});

test("a calculated column's formula gets the column's name", () => {
	const one = nameAt({ text: "=", caret: 1, name: "[Net sales]" });
	assert.equal(one.text, "=[Net sales]");
	assert.equal(nameAt({ ...on(one), name: "[Region]" }).text, "=[Region]");
	assert.equal(nameAt({ ...on(one), name: "[Region]", add: true }).text, "=[Net sales],[Region]");
	assert.equal(nameAt({ text: "=[Net", caret: 5, name: "[Region]" }), null);
	assert.equal(cyclePointed(one), null);
});
