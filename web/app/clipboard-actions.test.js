import test from "node:test";
import assert from "node:assert/strict";
import { fakeActions, loadBrowserModules } from "./test-env.js";
import { actions } from "./actions.js";
import { blankSheetSource } from "./blank-sheet-model.js";

const [{ state }, { elements }, clip] = await loadBrowserModules(["./state.js", "./elements.js", "./clipboard-actions.js"]);
const sep = "\u001f";
const key = (id, column) => `${id}${sep}${column}`;

const toasts = [];

function setUp(selection = { anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 }) {
	const calls = fakeActions({ globalRowNumber: (row) => 100 + row + 1, createQuerySnapshot: () => ({}), renderFormattingToolbar: () => {} });
	state.availableColumns = [];
	state.calculatedColumns = [];
	state.page = {
		columns: [{ key: "net", label: "Net", type: "number" }, { key: "name", label: "Name", type: "text" }, { key: "qty", label: "Qty", type: "number" }],
		rows: [{ net: 10, name: "x", qty: 1 }, { net: 20, name: "y", qty: 2 }, { net: 30, name: "z", qty: 3 }],
		rowIds: ["a", "b", "c"],
	};
	state.pageRowNumbers = [101, 102, 103];
	state.selection = { mode: "cells", ...selection };
	state.virtualWindow = { start: 0, end: 0 };
	state.virtualColumnWindow = { renderedIndices: [] };
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.editUndo = [];
	state.editRedo = [];
	state.pendingPaste = null;
	state.formulaValueCache = new Map();
	state.calculatedColumnCache = new Map();
	toasts.length = 0;
	elements.toast = { classList: { add() {}, remove() {}, contains: () => false }, set textContent(text) { toasts.push(text); } };
	elements.pastePreviewSummary = { textContent: "" };
	elements.pastePreviewRange = { textContent: "" };
	elements.pastePreviewNote = { textContent: "" };
	elements.pastePreviewTable = { rows: [], replaceChildren() { this.rows = []; }, append(row) { this.rows.push(row); } };
	elements.pastePreviewDialog = { opened: 0, showModal() { this.opened += 1; } };
	elements.confirmPastePreview = { focused: 0, focus() { this.focused += 1; } };
	return calls;
}

// typedAt puts something typed under a paste, which it then asks about.
const typedAt = (id, column) => { state.values[key(id, column)] = "typed"; };

const named = (calls, name) => calls.filter((call) => call[0] === name);
const toast = () => toasts;

test("copying a range gives tab and CRLF separated text and counts the cells", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 1 });
	assert.deepEqual(clip.selectionTSV(), { text: "10\tx\r\n20\ty", cells: 4 });
});

test("the rich payload carries formulas as formulas and everything else as values", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 1, focusColumn: 1 });
	state.formulas[key("b", "net")] = { expression: "=A101*2", bindings: {}, ranges: {} };
	const payload = clip.selectionClipboardPayload();
	assert.deepEqual(payload, { version: 1, startGlobalRow: 101, startColumn: 0, matrix: [[{ value: 10 }, { value: "x" }], [{ formula: "=A101*2", value: 20 }, { value: "y" }]] });
});

// supply (round 26): cells copied from a table pasted into a blank sheet lost
// their Currency format.
test("the rich payload carries a money or percentage column's number format", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 2 });
	state.page.columns[0].type = "currency";
	state.page.columns[2] = { key: "qty", label: "Qty", type: "percent", format: "plain" };
	state.formats[key("a", "net")] = { decimals: 0 };
	const { matrix } = clip.selectionClipboardPayload();
	assert.deepEqual(matrix[0].map((cell) => cell.format), [{ decimals: 0, numberFormat: "currency" }, undefined, undefined], "a plain column, and text, carry nothing");
	state.formats[key("a", "net")] = { numberFormat: "number" };
	assert.deepEqual(clip.selectionClipboardPayload().matrix[0][0].format, { numberFormat: "number" }, "a cell's own format wins");
});

test("with headers, the payload's first row is the columns' names", () => {
	setUp({ anchorRow: 1, anchorColumn: 0, focusRow: 2, focusColumn: 1 });
	state.page.columns[0].type = "currency";
	const payload = clip.selectionClipboardPayload({ withHeaders: true });
	assert.deepEqual(payload.matrix[0], [{ value: "Net" }, { value: "Name" }]);
	assert.deepEqual(payload.matrix[1][0], { value: 20, format: { numberFormat: "currency" } });
	assert.equal(payload.startGlobalRow, 102 - 1);
});

test("the rich payload remembers where the range started", () => {
	setUp({ anchorRow: 2, anchorColumn: 1, focusRow: 2, focusColumn: 2 });
	const payload = clip.selectionClipboardPayload();
	assert.equal(payload.startGlobalRow, 103);
	assert.equal(payload.startColumn, 1);
});

test("a single pasted value is applied straight away", () => {
	const calls = setUp({ anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 });
	clip.requestPaste("99");
	assert.equal(state.values[key("b", "net")], 99);
	assert.equal(elements.pastePreviewDialog.opened, 0);
	assert.deepEqual(toast(calls), ["1 cell pasted"]);
	assert.equal(named(calls, "persistWorkbook").length, 1);
	assert.equal(named(calls, "render").length, 1);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 });
});

test("a block pasted over something typed waits for confirmation and shows a preview", () => {
	const calls = setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	typedAt("a", "name");
	clip.requestPaste("p\t5\nq\t6");
	assert.equal(elements.pastePreviewDialog.opened, 1);
	assert.equal(elements.pastePreviewNote.textContent, "This replaces what was typed in 1 cell. Ctrl+Z puts it back. The table in Snowflake does not change.");
	assert.equal(elements.confirmPastePreview.focused, 1);
	assert.equal(elements.pastePreviewSummary.textContent, "2 rows × 2 columns · 4 cells");
	assert.equal(elements.pastePreviewRange.textContent, "B101:C102");
	assert.equal(elements.pastePreviewTable.rows.length, 2);
	assert.deepEqual(state.values, { [key("a", "name")]: "typed" }, "nothing is written before confirming");
	assert.equal(state.pendingPaste.dimensions.cells, 4);
	assert.equal(named(calls, "persistWorkbook").length, 0);
	clip.applyPreparedPaste(state.pendingPaste);
	assert.equal(state.values[key("a", "name")], "p");
	assert.equal(state.values[key("b", "qty")], 6);
	assert.deepEqual(state.selection, { mode: "cells", anchorRow: 0, anchorColumn: 1, focusRow: 1, focusColumn: 2 });
	assert.deepEqual(toast(calls), ["4 cells pasted"]);
});

test("the preview shows at most eight rows of six columns", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	state.page.rows = Array.from({ length: 12 }, () => ({}));
	state.page.rowIds = state.page.rows.map((_, index) => `r${index}`);
	state.page.columns = Array.from({ length: 8 }, (_, index) => ({ key: `c${index}`, label: `C${index}`, type: "text" }));
	typedAt("r0", "c0");
	clip.requestPaste(Array.from({ length: 10 }, () => Array.from({ length: 7 }, () => "v").join("\t")).join("\n"));
	assert.equal(elements.pastePreviewTable.rows.length, 8);
	assert.equal(elements.pastePreviewSummary.textContent, "10 rows × 7 columns · 70 cells");
});

test("a paste that does not fit says why and changes nothing", () => {
	const calls = setUp({ anchorRow: 2, anchorColumn: 2, focusRow: 2, focusColumn: 2 });
	clip.requestPaste("1\t2\n3\t4");
	assert.equal(toast(calls).length, 1);
	assert.notEqual(toast(calls)[0], "");
	assert.equal(elements.pastePreviewDialog.opened, 0);
	assert.equal(state.pendingPaste, null);
	assert.equal(state.editUndo.length, 0);
});

test("a rich paste shifts formulas by how far the range moved", () => {
	setUp({ anchorRow: 2, anchorColumn: 2, focusRow: 2, focusColumn: 2 });
	const payload = JSON.stringify({ version: 1, startGlobalRow: 101, startColumn: 0, matrix: [[{ formula: "=A100+B101" }]] });
	const prepared = clip.requestPaste("ignored", payload);
	assert.equal(prepared, undefined);
	assert.equal(state.formulas[key("c", "qty")].expression, "=C102+D103");
});

test("a damaged rich payload falls back to the plain text", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("42", "{not json");
	assert.equal(state.values[key("a", "net")], 42);
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("43", JSON.stringify({ version: 2, matrix: [[{ value: 1 }]] }));
	assert.equal(state.values[key("a", "net")], 43, "an unknown version is ignored");
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("44", JSON.stringify({ version: 1, matrix: "nope" }));
	assert.equal(state.values[key("a", "net")], 44);
});

test("a rich paste of plain values keeps numbers as numbers", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("", JSON.stringify({ version: 1, startGlobalRow: 101, startColumn: 0, matrix: [[{ value: 7 }]] }));
	assert.equal(state.values[key("a", "net")], 7);
});

test("pasting an unchanged value says nothing was changed", () => {
	const calls = setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	state.values[key("a", "name")] = "same";
	clip.requestPaste("same");
	assert.deepEqual(toast(calls), ["Paste made no changes"]);
	assert.equal(state.editUndo.length, 0);
	clip.applyPreparedPaste(null);
	assert.deepEqual(toast(calls).slice(-1), ["Paste made no changes"]);
});

test("a paste is one undoable edit", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("5");
	assert.equal(state.editUndo.length, 1);
	assert.equal(state.editUndo[0].label, "Paste");
});

test("text that cannot be held by the column is refused with a message", () => {
	const calls = setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("not a number");
	assert.deepEqual(toast(calls), ["Net requires a numeric value"]);
	assert.equal(state.editUndo.length, 0);
});

const rich = (matrix, startGlobalRow = 101, startColumn = 0) => JSON.stringify({ version: 1, startGlobalRow, startColumn, matrix });

test("every formula in a block moves by the same distance, so a block pasted in place is unchanged", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	clip.requestPaste("", rich([[{ formula: "=C101" }, { formula: "=C101" }], [{ formula: "=C101" }, { formula: "=C101" }]]));
	clip.applyPreparedPaste(state.pendingPaste);
	for (const [id, column] of [["a", "net"], ["a", "name"], ["b", "net"], ["b", "name"]]) assert.equal(state.formulas[key(id, column)].expression, "=C101");
	setUp({ anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 });
	clip.requestPaste("", rich([[{ formula: "=A101" }, { formula: "=A101" }]]));
	clip.applyPreparedPaste(state.pendingPaste);
	assert.equal(state.formulas[key("b", "name")].expression, "=B102");
	assert.equal(state.formulas[key("b", "qty")].expression, "=B102");
});

test("empty and missing pasted cells become blanks", () => {
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	clip.requestPaste("", rich([[null, {}]]));
	assert.deepEqual(toast(), ["2 cells pasted"]);
	assert.equal(state.values[key("a", "name")], "");
	assert.equal(state.values[key("a", "qty")], "");
});

test("a pasted number stays a number even in a text column", () => {
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	clip.requestPaste("", rich([[{ value: 7 }]]));
	assert.strictEqual(state.values[key("a", "name")], 7);
});

test("typed text starting with an equals sign becomes a formula", () => {
	setUp({ anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 });
	clip.requestPaste("=A101+1");
	assert.equal(state.formulas[key("b", "net")].expression, "=A101+1");
	assert.equal(key("b", "net") in state.values, false);
});

test("the preview text shows values and formulas as they will be stored", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	const prepared = clip.preparePaste("", rich([[{ value: 3 }, { formula: "=C101" }]]));
	assert.deepEqual(prepared.preview, [["3", "=C101"]]);
	assert.equal(prepared.changes[0].previous, null);
	state.values[key("a", "net")] = 1;
	clip.requestPaste("", rich([[{ value: 3 }, { formula: "=C101" }]]));
	assert.deepEqual({ ...state.pendingPaste.changes[0].previous }, { kind: "value", value: 1 }, "the replaced contents are remembered for undo");
});

test("a block that does not fit gives the reason", () => {
	setUp({ anchorRow: 2, anchorColumn: 0, focusRow: 2, focusColumn: 0 });
	clip.requestPaste("1\n2");
	assert.deepEqual(toast(), ["Nothing pasted: the copied cells are 2 rows by 1 column, and only 1 row of this table is loaded from row 103 on. A sheet that shows a Snowflake table cannot grow; paste into a blank sheet, or paste fewer cells."]);
	assert.equal(Object.keys(state.values).length, 0);
});

test("opening the preview again starts from an empty table and shows only six columns", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	const created = [];
	globalThis.document.createElement = () => { const node = { children: [], textContent: "", append(child) { node.children.push(child); } }; created.push(node); return node; };
	state.page.columns = Array.from({ length: 8 }, (_, index) => ({ key: `c${index}`, label: `C${index}`, type: "text" }));
	state.page.rows = [{}, {}];
	state.page.rowIds = ["a", "b"];
	typedAt("a", "c0");
	const sevenWide = "1\t2\t3\t4\t5\t6\t7\n1\t2\t3\t4\t5\t6\t7";
	clip.requestPaste(sevenWide);
	clip.requestPaste(sevenWide);
	assert.equal(elements.pastePreviewTable.rows.length, 2, "the first preview was cleared");
	assert.equal(elements.pastePreviewTable.rows[0].children.length, 6);
	assert.equal(elements.pastePreviewTable.rows[0].children[0].textContent, "1");
});

const copied = (matrix, startGlobalRow = 101, startColumn = 0) => JSON.stringify({ version: 1, startGlobalRow, startColumn, matrix });

test("the rich payload carries a cell's format", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 1 });
	state.formats[key("a", "name")] = { alignment: "center" };
	assert.deepEqual(clip.selectionClipboardPayload().matrix, [[{ value: 10 }, { value: "x", format: { alignment: "center" } }]]);
});

test("pasting values puts what a formula showed, never the formula", () => {
	setUp({ anchorRow: 2, anchorColumn: 0, focusRow: 2, focusColumn: 0 });
	const prepared = clip.preparePaste("", copied([[{ formula: "=A101*2", value: 20 }, { value: "=not a formula" }]]), { mode: "values" });
	assert.deepEqual(prepared.changes.map((change) => change.next), [{ kind: "value", value: 20 }, { kind: "value", value: "=not a formula" }]);
	assert.deepEqual(prepared.formatChanges, []);
});

test("pasting all brings formats too, and one undo takes back both", () => {
	setUp({ anchorRow: 1, anchorColumn: 1, focusRow: 1, focusColumn: 1 });
	state.formats[key("b", "name")] = { alignment: "right" };
	clip.requestPaste("", copied([[{ value: "new", format: { alignment: "center" } }]]), { mode: "all", direct: true });
	assert.deepEqual(state.values[key("b", "name")], "new");
	assert.deepEqual(state.formats[key("b", "name")], { alignment: "center" });
	assert.equal(state.editUndo.length, 1);
	assert.equal(state.editUndo[0].formatChanges.length, 1);
});

test("pasting formats leaves the contents alone and needs cells copied here", () => {
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	const prepared = clip.preparePaste("", copied([[{ value: "other", format: { alignment: "center" } }, { value: 5 }]]), { mode: "formats" });
	assert.deepEqual(prepared.changes, []);
	assert.deepEqual(prepared.formatChanges.map((change) => change.next), [{ alignment: "center" }, null]);
	assert.deepEqual(prepared.preview, [["x", "1"]]);
	assert.throws(() => clip.preparePaste("a\tb", "", { mode: "formats" }), /copied in Gridline/);
});

test("transposing turns copied rows into columns, and a formula's references follow each cell", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	// Copied from A101:B102: a row of 1, 2 and a row with a formula under the 2.
	const prepared = clip.preparePaste("", copied([[{ value: 1 }, { value: 2 }], [{ value: 3 }, { formula: "=B101+1", value: 3 }]]), { mode: "formulas", transpose: true });
	assert.deepEqual(prepared.dimensions, { rows: 2, columns: 2, cells: 4 });
	// B102 lands on B102 again (row 2, column 2), so its reference is unchanged.
	assert.deepEqual(prepared.preview, [["1", "3"], ["2", "=B101+1"]]);
	const shifted = clip.preparePaste("", copied([[{ formula: "=A100", value: 0 }, { value: 9 }]]), { transpose: true });
	// The second copied cell (B101) lands on A102; the first stays on A101.
	assert.deepEqual(shifted.preview, [["=A100"], ["9"]]);
});

test("skip blanks keeps the cells under blank copied cells", () => {
	setUp({ anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 });
	const prepared = clip.preparePaste("", copied([[{ value: "" }, { value: "y2" }]]), { mode: "all", skipBlanks: true });
	assert.deepEqual(prepared.changes.map((change) => change.key), [key("a", "name")]);
});

// marketing (round 30): a paste into a blank sheet asked about worksheet
// overlays and the Snowflake source, which a blank sheet has none of.
test("a block pasted into a blank sheet goes straight in, as one step to undo", (t) => {
	const { source } = state;
	t.after(() => { state.source = source; });
	setUp({ anchorRow: 0, anchorColumn: 1, focusRow: 0, focusColumn: 1 });
	state.source = blankSheetSource;
	clip.requestPaste("p\t5\nq\t6");
	assert.equal(elements.pastePreviewDialog.opened, 0);
	assert.equal(state.values[key("a", "name")], "p");
	assert.equal(state.values[key("b", "qty")], 6);
	assert.equal(state.editUndo.length, 1);
	assert.deepEqual(toast(), ["4 cells pasted"]);
});

// scale (round 33): what can be copied in one go pastes in one go.
test("a paste larger than a blank sheet grows it first, and says when it cannot", (t) => {
	const { source } = state;
	t.after(() => { state.source = source; });
	const calls = setUp({ anchorRow: 1, anchorColumn: 0, focusRow: 1, focusColumn: 0 });
	state.source = blankSheetSource;
	actions.growBlankSheet = (keys) => {
		calls.push(["grow", keys]);
		state.page.rows = Array.from({ length: 10_100 }, () => ({}));
		state.page.rowIds = state.page.rows.map((_, index) => `sheet:${index + 1}`);
	};
	t.after(() => { delete actions.growBlankSheet; });
	clip.requestPaste(Array.from({ length: 10_000 }, (_, index) => `${index}\tx\t1`).join("\n"));
	assert.equal(calls.find(([name]) => name === "grow")[1][0], "sheet:10001\u001fC", "to the last pasted cell");
	assert.equal(Object.keys(state.values).length, 30_000);
	assert.equal(state.values["sheet:10001\u001fnet"], 9999);
	assert.equal(state.editUndo.length, 1, "one step to undo");
	assert.match(clip.doesNotFitText({ rows: 10, columns: 800 }, { row: 0, column: 0 }, { rows: 200_000, columns: 702 }, true), /a blank sheet holds up to 200,000 rows and 702 columns/);
	assert.match(clip.doesNotFitText({ rows: 1, columns: 3 }, { row: 0, column: 1 }, { rows: 5, columns: 3 }, false), /this table has only 2 columns from B on/);
});

// a11y (round 30): every paste of several cells asked, even over untouched cells.
test("over a table a paste asks only when something typed would be replaced", () => {
	const at = { anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	setUp(at);
	clip.requestPaste("1\tp\n2\tq");
	assert.equal(elements.pastePreviewDialog.opened, 0, "nothing typed there: it goes straight in");
	assert.equal(state.values[key("b", "name")], "q");
	assert.equal(state.editUndo.length, 1, "as one step to undo");
	clip.requestPaste("1\tp\n2\tq");
	assert.equal(elements.pastePreviewDialog.opened, 0, "the same values again replace nothing");
	setUp(at);
	state.values[key("a", "name")] = "";
	clip.requestPaste("1\tp");
	assert.equal(elements.pastePreviewDialog.opened, 0, "a cell cleared before holds nothing to lose");
	setUp(at);
	state.formulas[key("a", "net")] = { expression: "=C101", bindings: {}, ranges: {} };
	state.values[key("b", "name")] = "kept";
	clip.requestPaste("1\tp\n2\tq");
	assert.equal(elements.pastePreviewDialog.opened, 1);
	assert.match(elements.pastePreviewNote.textContent, /^This replaces what was typed in 2 cells, 1 of them a formula\. Ctrl\+Z/);
	assert.equal(clip.replacedText({ cells: 3, formulas: 3 }).split(".")[0], "This replaces formulas in 3 cells");
	assert.equal(clip.replacedText({ cells: 1, formulas: 1 }).split(".")[0], "This replaces a formula");
});

// steward (round 41): values copied from a cut list totalled with no warning.
test("cells copied from a cut list say so when pasted", () => {
	setUp();
	clip.rememberCopy("1\r\n2", "", 1000);
	assert.equal(clip.preparePaste("1\n2").cutRows, 1000);
	assert.equal(clip.preparePaste("3").cutRows, 0);
	clip.rememberCopy("", "");
});

// steward (round 43): a total over pasted rows of a cut list needs a lasting mark.
test("cells pasted from a cut list are marked, keep the mark when copied again, and lose it when typed over", async () => {
	setUp();
	const { commitEditAction } = await import("./cell-edits.js");
	clip.rememberCopy("1\r\n2", "", 1000);
	const prepared = clip.preparePaste("1\n2");
	assert.deepEqual(prepared.formatChanges.map((change) => change.next.cutList), [1000, 1000]);
	clip.rememberCopy("", "");
	const again = clip.preparePaste("x", JSON.stringify({ version: 1, startGlobalRow: 101, startColumn: 0, matrix: [[{ value: 1, format: { cutList: 1000 } }]] }));
	assert.equal(again.cutRows, 1000);
	state.formats = { [key("a", "net")]: { cutList: 1000, decimals: 2 } };
	commitEditAction("Edit", [{ key: key("a", "net"), previous: null, next: { kind: "value", value: 5 } }]);
	assert.deepEqual(state.formats[key("a", "net")], { decimals: 2 });
});

// steward (round 45): a partial month copied from a pivot pasted as a whole one.
test("a value of a partial period is marked where it is pasted, and a formula brings its marks only as its value", () => {
	setUp();
	const note = "a partial month (Oct 1 – Oct 27, 2026: 27 of 31 days)";
	const paste = (cell, options) => clip.preparePaste("x", JSON.stringify({ version: 1, startGlobalRow: 101, startColumn: 0, matrix: [[cell]] }), options);
	const pasted = paste({ value: 5, partial: note });
	assert.equal(pasted.partial, note);
	assert.equal(pasted.formatChanges[0].next.partial, note);
	const total = { formula: "=SUM(C:C)", value: 7, partial: note, cutList: 1000 };
	assert.deepEqual(paste(total, { mode: "values" }).formatChanges.map((change) => [change.next.cutList, change.next.partial]), [[1000, note]]);
	assert.deepEqual(paste(total).formatChanges.map((change) => change.next), [null], "pasted as a formula, it is judged by what it reads there");
});
