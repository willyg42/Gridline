import test from "node:test";
import assert from "node:assert/strict";
import { formatTSVValue, selectionToTSV } from "./clipboard.js";

test("plain values pass through and missing values are empty", () => {
	assert.equal(formatTSVValue("Central"), "Central");
	assert.equal(formatTSVValue(42), "42");
	assert.equal(formatTSVValue(0), "0");
	assert.equal(formatTSVValue(null), "");
	assert.equal(formatTSVValue(undefined), "");
});

test("values with tabs, newlines, or quotes are quoted with doubled quotes", () => {
	assert.equal(formatTSVValue("a\tb"), '"a\tb"');
	assert.equal(formatTSVValue("line1\nline2"), '"line1\nline2"');
	assert.equal(formatTSVValue("say \"hi\""), '"say ""hi"""');
	assert.equal(formatTSVValue("cr\rhere"), '"cr\rhere"');
});

test("builds a rectangular block with CRLF row separators", () => {
	const grid = [["A", "B", "C"], ["D", "E", "F"], ["G", "H", "I"]];
	const result = selectionToTSV({ startRow: 0, endRow: 1, startColumn: 1, endColumn: 2 }, (row, column) => grid[row][column]);
	assert.equal(result.text, "B\tC\r\nE\tF");
	assert.equal(result.cells, 4);
});

test("a single cell has no separators", () => {
	const result = selectionToTSV({ startRow: 2, endRow: 2, startColumn: 0, endColumn: 0 }, () => "x");
	assert.deepEqual(result, { text: "x", cells: 1 });
});

test("cells that need quoting are quoted inside the block", () => {
	const result = selectionToTSV({ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }, (_, column) => (column === 0 ? 'a"b' : null));
	assert.equal(result.text, '"a""b"\t');
});

test("a worked-out number is copied at 15 significant digits", () => {
	assert.equal(formatTSVValue(0.1 + 0.2), "0.3");
	assert.equal(formatTSVValue(503214914823.7 * 1.1 - 503214914823.7), "50321491482.3701");
	assert.equal(formatTSVValue(1e21 + 1), String(1e21 + 1), "a whole number is copied as it is");
	assert.equal(formatTSVValue("0.30000000000000004"), "0.30000000000000004", "text is never rounded");
});
