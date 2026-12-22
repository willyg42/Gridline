import test from "node:test";
import assert from "node:assert/strict";
import { arrangePaste, pasteContent, pastesFormats, transposeMatrix, validPasteMode } from "./paste-special-model.js";

test("transposing turns rows into columns, filling short rows with blanks", () => {
	assert.deepEqual(transposeMatrix([[{ value: 1 }, { value: 2 }], [{ value: 3 }]]), [[{ value: 1 }, { value: 3 }], [{ value: 2 }, { value: "" }]]);
});

test("each copied cell is placed by its offset, swapped when transposed, and blanks can be skipped", () => {
	const matrix = [[{ value: "a" }, { value: "" }, { value: "c" }]];
	const plain = arrangePaste(matrix);
	assert.deepEqual([plain.rows, plain.columns, plain.placed.length], [1, 3, 3]);
	const turned = arrangePaste(matrix, { transpose: true, skipBlanks: true });
	assert.deepEqual([turned.rows, turned.columns], [3, 1]);
	assert.deepEqual(turned.placed.map(({ rowOffset, columnOffset, sourceColumn }) => [rowOffset, columnOffset, sourceColumn]), [[0, 0, 0], [2, 0, 2]]);
});

test("each mode pastes its own part of a cell", () => {
	const formula = { formula: "=A1*2", value: 4, format: { bold: true } };
	assert.deepEqual(pasteContent(formula, "all"), { formula: "=A1*2" });
	assert.deepEqual(pasteContent(formula, "formulas"), { formula: "=A1*2" });
	assert.deepEqual(pasteContent(formula, "values"), { value: 4 });
	assert.equal(pasteContent(formula, "formats"), null);
	assert.deepEqual(pasteContent({ value: null }, "values"), { value: "" });
	assert.deepEqual(["all", "values", "formulas", "formats"].map(pastesFormats), [true, false, false, true]);
	assert.equal(validPasteMode("nonsense"), "all");
});
