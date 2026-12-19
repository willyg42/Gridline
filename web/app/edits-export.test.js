import test from "node:test";
import assert from "node:assert/strict";
import { describeEdits, editsCsv, editsFileName, editsNote, rowLabel, safeText, splitEditKey } from "./edits-export.js";

const key = (identity, column) => `${identity}\u001f${column}`;

test("a key splits into its row identity and column", () => {
	assert.deepEqual(splitEditKey(key("position:7", "sales")), { identity: "position:7", column: "sales" });
	assert.deepEqual(splitEditKey(key(`view:abc\u001eposition:7`, "a")), { identity: "view:abc\u001eposition:7", column: "a" });
});

test("a row is named by its number in the view, or by its own id", () => {
	assert.equal(rowLabel("position:12"), "12");
	assert.equal(rowLabel("view:h4sh\u001eposition:3"), "3");
	assert.equal(rowLabel("view:h4sh\u001eoffset:9"), "9");
	assert.equal(rowLabel("ORDER-1001"), "ORDER-1001");
});

test("typed values and formulas are listed in row order with the column's label", () => {
	const edits = describeEdits({
		formulas: { [key("position:2", "sales")]: { expression: "=A1*2", bindings: {} }, [key("position:10", "sales")]: "=B2" },
		values: { [key("position:2", "region")]: "East", [key("position:1", "sales")]: 5, [key("position:2", "sales")]: "shadowed by the formula" },
	}, "Sheet 1", { sales: "Sales" });
	assert.deepEqual(edits.map((e) => [e.row, e.column, e.kind, e.typed]), [
		["1", "Sales", "value", "5"], ["2", "region", "value", "East"], ["2", "Sales", "formula", "=A1*2"], ["10", "Sales", "formula", "=B2"],
	]);
});

test("the file has a header, quotes every field, and defuses text a spreadsheet would run", () => {
	const text = editsCsv([{ worksheet: "S", row: "1", column: "a", kind: "formula", typed: "=A1+1" }, { worksheet: "S", row: "2", column: "a", kind: "value", typed: "-5" }]);
	assert.equal(text.split("\n")[0], '"Worksheet","Row","Column","Kind","Typed value or formula"');
	assert.match(text, /"'=A1\+1"/);
	assert.match(text, /"'-5"/);
	assert.equal(safeText("plain"), "plain");
});

test("names and notes read plainly", () => {
	assert.equal(editsFileName("My sheet #1"), "My-sheet-1-edits.csv");
	assert.equal(editsFileName(""), "worksheet-edits.csv");
	assert.equal(editsNote(0), "");
	assert.match(editsNote(1), /^ 1 typed cell is not in this file; File › Export edits lists it\.$/);
	assert.match(editsNote(3), /3 typed cells are not in this file.*lists them/);
});

test("an Excel file says its typed cells are on the Edits sheet", () => {
	assert.equal(editsNote(0, true), "");
	assert.equal(editsNote(1, true), " 1 typed cell is on the Edits sheet.");
	assert.equal(editsNote(4, true), " 4 typed cells are on the Edits sheet.");
});
