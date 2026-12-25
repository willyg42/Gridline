import assert from "node:assert/strict";
import test from "node:test";
import { pointStep, pointsHere, referenceText } from "./point-mode.js";

const rowNumber = (row) => row + 1;
const bounds = { rows: 100, columns: 10 };
const origin = { row: 9, column: 2 }; // C10, the cell being edited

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
});

test("arrows point from the cell being edited and write its reference in", () => {
	const up = pointStep({ text: "=SUM(", caret: 5, key: "ArrowUp", origin, bounds, rowNumber });
	assert.equal(up.text, "=SUM(C9");
	assert.equal(up.caret, 7);
	const again = pointStep({ text: up.text, caret: up.caret, key: "ArrowUp", pointing: up.pointing, origin, bounds, rowNumber });
	assert.equal(again.text, "=SUM(C8", "the same reference moves on, not a second one");
	const left = pointStep({ text: again.text, caret: again.caret, key: "ArrowLeft", pointing: again.pointing, origin, bounds, rowNumber });
	assert.equal(left.text, "=SUM(B8");
});

test("Shift with an arrow stretches the pointed reference to a range", () => {
	const first = pointStep({ text: "=SUM(", caret: 5, key: "ArrowUp", origin, bounds, rowNumber });
	const wider = pointStep({ text: first.text, caret: first.caret, key: "ArrowUp", shiftKey: true, pointing: first.pointing, origin, bounds, rowNumber });
	assert.equal(wider.text, "=SUM(C8:C9");
	const across = pointStep({ text: wider.text, caret: wider.caret, key: "ArrowRight", shiftKey: true, pointing: wider.pointing, origin, bounds, rowNumber });
	assert.equal(across.text, "=SUM(C8:D9", "top-left to bottom-right");
	assert.equal(referenceText({ row: 4, column: 3 }, { row: 1, column: 0 }, rowNumber), "A2:D5");
});

test("pointing stops at the sheet's edges and leaves other keys and typed text alone", () => {
	const top = pointStep({ text: "=", caret: 1, key: "ArrowUp", origin: { row: 0, column: 0 }, bounds, rowNumber });
	assert.equal(top.text, "=A1", "the first row stays the first row");
	assert.equal(pointStep({ text: "=", caret: 1, key: "Enter", origin, bounds, rowNumber }), null);
	const pointed = pointStep({ text: "=", caret: 1, key: "ArrowDown", origin, bounds, rowNumber });
	// Typing after the reference ends the pointing: the arrows move the caret.
	assert.equal(pointStep({ text: `${pointed.text}5`, caret: pointed.caret + 1, key: "ArrowLeft", pointing: pointed.pointing, origin, bounds, rowNumber }), null);
	assert.equal(pointStep({ text: "=", caret: 1, key: "ArrowDown", origin, bounds: { rows: 0, columns: 0 }, rowNumber }), null, "no rows to point at");
});

test("rows are numbered as the sheet shows them, deep in a large table too", () => {
	const deep = pointStep({ text: "=", caret: 1, key: "ArrowDown", origin: { row: 3, column: 1 }, bounds, rowNumber: (row) => 1000000 + row });
	assert.equal(deep.text, "=B1000004");
});
