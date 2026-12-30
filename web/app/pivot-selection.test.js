import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ cellIdentity, placeOf, blockOf, copiedCell, copiedColumns, copiedText, headingText, sheetSelection, blockText, cellGrid, cellText, formulaBarText, mixedUnits, moved, numberPivotRows, pivotCellReference, pivotDestination, sharedFormat, summaryFormat, summaryParts, typesIntoCell }, { elements }] = await loadBrowserModules(["./pivot-selection.js", "./elements.js"]);

const cell = (className, text, attributes = {}) => ({
	classList: { contains: (name) => className.split(" ").includes(name) },
	textContent: text,
	getAttribute: (name) => attributes[name] ?? null,
});

test("the formula bar shows a pivot cell as it is shown", () => {
	// marketing (round 26): "1" or 4439300000 in the formula bar beside $4,439.3M in the cell.
	const value = { ...cell("pivot-value", "$4,439.3M"), dataset: { value: "4439300000" } };
	assert.equal(formulaBarText(value), "$4,439.3M");
	const label = { ...cell("pivot-row-label", "Central↗"), dataset: {} };
	assert.equal(formulaBarText({ ...label, getAttribute: () => "Central" }), "Central");
	assert.equal(formulaBarText({ ...cell("pivot-value", "—"), dataset: { value: "" } }), "—", "a cell with no number shows what it shows");
	const offer = { textContent: "Use Sep 2026" };
	assert.equal(formulaBarText({ classList: { contains: () => false }, textContent: "The data ends Oct 27, 2026.Use Sep 2026", querySelectorAll: () => [offer] }), "The data ends Oct 27, 2026.", "an offer beside an empty pivot's message is not its text");
	assert.equal(formulaBarText(null), "");
});

test("copied pivot cells are plain numbers, and headers bring the row labels", () => {
	// marketing (round 26): pasted as "$4,439.3M" text that would not add up.
	const millions = { ...cell("pivot-value", "$4,439.3M"), dataset: { value: "4439300000", format: JSON.stringify(["currency", { numberFormat: "currency", decimals: 1, scale: "millions" }]) } };
	assert.equal(copiedText(millions), "4439300000");
	assert.equal(copiedText({ ...cell("pivot-value", "24,043.40"), dataset: { value: "24043.399999999998" } }), "24043.4", "to 15 significant digits");
	assert.equal(copiedText({ ...cell("pivot-row-label", "Central↗", { "aria-label": "Central" }), dataset: {} }), "Central");
	assert.equal(copiedText({ ...cell("pivot-value", "—"), dataset: { value: "" } }), "");
	assert.equal(headingText({ textContent: "Central ↓" }), "Central", "the sort mark is not copied");
	assert.equal(headingText({ textContent: " Business date (month) " }), "Business date (month)");
	assert.deepEqual(copiedColumns({ left: 2, right: 3 }, 1), [2, 3], "a plain copy is the block");
	assert.deepEqual(copiedColumns({ left: 2, right: 3 }, 1, true), [0, 2, 3], "with headers, led by the row labels");
	assert.deepEqual(copiedColumns({ left: 1, right: 2 }, 2, true), [0, 1, 2], "a row label already in the block is not doubled");
	assert.deepEqual(copiedColumns({ left: 0, right: 1 }, 1, true), [0, 1]);
});

test("a pivot sheet opens at its first cell, then with its own selection", () => {
	// marketing (round 26): the block picked on another sheet was summed on a new pivot sheet.
	assert.deepEqual(sheetSelection(undefined, false), { anchor: { row: 0, column: 0 }, focus: { row: 0, column: 0 } });
	const own = { anchor: { row: 2, column: 1 }, focus: { row: 4, column: 3 } };
	assert.equal(sheetSelection(own, true), own);
	assert.equal(sheetSelection(null, true), null, "with nothing picked it stays so");
});

test("a block is the rectangle between the two picked cells, whichever way it was dragged", () => {
	assert.deepEqual(blockOf({ row: 3, column: 1 }, { row: 1, column: 4 }), { top: 1, bottom: 3, left: 1, right: 4 });
	assert.deepEqual(blockOf({ row: 2, column: 2 }, { row: 2, column: 2 }), { top: 2, bottom: 2, left: 2, right: 2 });
});

test("arrow keys move one cell and stop at the pivot's edge", () => {
	const size = { rows: 3, columns: 2 };
	assert.deepEqual(moved({ row: 0, column: 0 }, "ArrowDown", size), { row: 1, column: 0 });
	assert.deepEqual(moved({ row: 0, column: 0 }, "ArrowUp", size), { row: 0, column: 0 });
	assert.deepEqual(moved({ row: 2, column: 1 }, "ArrowRight", size), { row: 2, column: 1 });
	assert.equal(moved({ row: 0, column: 0 }, "Home", size), null);
});

test("a copied block is tab-separated lines, with nothing for a dash", () => {
	assert.equal(blockText([["Region", "Sum of Net sales"], ["West", "$1,234"], ["East", "—"]]), "Region\tSum of Net sales\nWest\t$1,234\nEast\t");
	assert.equal(blockText([["a\tb", "c\nd"]]), "a b\tc d", "tabs and line breaks inside a cell do not break the block");
});

test("the status bar counts what is filled and adds up the numbers behind the cells", () => {
	const format = (value) => String(value);
	assert.deepEqual(summaryParts([{ text: "West", number: Number.NaN }, { text: "$1,000", number: 1000 }, { text: "$3,000", number: 3000 }, { text: "—", number: Number.NaN }], format, format), ["Count 3", "Sum 4000", "Average 2000", "Min 1000", "Max 3000"]);
	assert.deepEqual(summaryParts([{ text: "West", number: Number.NaN }], format, format), ["Count 1"]);
	// Actual beside target: added up together, as in a sheet.
	const mixed = [{ text: "$1,000", number: 1000, measure: "0" }, { text: "$900", number: 900, measure: "1" }, { text: "$2,000", number: 2000, measure: "0" }];
	assert.deepEqual(summaryParts(mixed, format, format), ["Count 3", "Sum 3900", "Average 1300", "Min 900", "Max 2000"]);
});

test("row numbers are left out of the grid, and labels are read without their buttons", () => {
	const label = cell("pivot-row-label", "▼West", { "aria-label": "West" });
	const value = cell("pivot-value", " $1,234 ");
	const rows = [{ children: [cell("row-number", "1"), label, value] }];
	assert.deepEqual(cellGrid(rows), [[label, value]]);
	assert.equal(cellText(label), "West");
	assert.equal(cellText(value), "$1,234");
	assert.equal(cellText(undefined), "");
	// marketing (round 24): Grand total and Other pasted as blanks.
	assert.equal(cellText(cell("pivot-row-label", "Grand total")), "Grand total", "a label with no name of its own is its words");
	const other = { ...cell("pivot-row-label", "Other (8 items)↗"), querySelectorAll: () => [{ textContent: "↗" }] };
	assert.equal(cellText(other), "Other (8 items)", "less its button");
});

test("typing a character, F2, Delete or Backspace counts as typing into a cell; shortcuts do not", () => {
	for (const key of ["a", "5", "=", "F2", "Delete", "Backspace"]) assert.equal(typesIntoCell({ key }), true, key);
	assert.equal(typesIntoCell({ key: "c", ctrlKey: true }), false, "Ctrl+C copies");
	assert.equal(typesIntoCell({ key: "é", ctrlKey: true, altKey: true }), true, "AltGr types");
	assert.equal(typesIntoCell({ key: "ArrowDown" }), false);
	assert.equal(typesIntoCell({ key: "a", metaKey: true }), false);
});

test("a selection's numbers share a format only when every one is shown alike", () => {
	const currency = JSON.stringify(["currency", null]);
	const millions = JSON.stringify(["number", { numberFormat: "custom", code: "#,##0.0,," }]);
	assert.deepEqual(sharedFormat([{ number: 1, format: currency }, { number: 2, format: currency }, { number: Number.NaN, format: undefined }]), { type: "currency", cellFormat: null }, "labels do not count");
	assert.equal(sharedFormat([{ number: 1, format: currency }, { number: 2, format: millions }]), null);
	assert.equal(sharedFormat([{ number: 1, format: undefined }]), null);
	assert.equal(sharedFormat([{ number: 1, format: "not json" }]), null);
});

test("a pivot cell is named as if the pivot sat at A1, its headings first", () => {
	assert.equal(pivotCellReference({ row: 0, column: 1 }), "B2", "the first value under one heading row");
	assert.equal(pivotCellReference({ row: 0, column: 0 }, 2), "A3", "two heading rows");
	assert.equal(pivotCellReference({ row: 9, column: 26 }), "AA11");
	assert.equal(pivotCellReference(null), "");
});

test("mixed picked values are summed in the active cell's format, else the first number's", () => {
	const currency = JSON.stringify(["currency", null]);
	const plain = JSON.stringify(["number", { decimals: 2 }]);
	const picked = [{ number: 503214900000, format: currency }, { number: 14.6, format: plain }];
	assert.deepEqual(summaryFormat(picked, plain), { type: "number", cellFormat: { decimals: 2 } }, "the active cell's");
	assert.deepEqual(summaryFormat(picked, ""), { type: "currency", cellFormat: null }, "a label active: the first number's");
	assert.deepEqual(summaryFormat(picked, JSON.stringify(["percent", null])), { type: "currency", cellFormat: null }, "an active format none of the numbers has is not used");
	assert.deepEqual(summaryFormat([{ number: 1, format: currency }, { number: 2, format: currency }], plain), { type: "currency", cellFormat: null }, "a shared format wins");
	assert.equal(summaryFormat([{ number: 1, format: undefined }, { number: 2, format: undefined }]), null);
	// marketing (round 25): revenue beside a share, the share active, read as a huge percentage.
	const share = JSON.stringify(["percent", null]);
	assert.equal(summaryFormat([{ number: 4e9, format: currency }, { number: 0.2, format: share }], share), null, "a mixed sum is no percentage");
	assert.deepEqual(summaryFormat([{ number: 0.1, format: share }, { number: 0.2, format: share }], share), { type: "percent", cellFormat: null }, "shares alone stay shares");
});

test("a copied pivot value pastes as its number in the format it is shown in", () => {
	const millions = { ...cell("pivot-value", "$503,214.9M"), dataset: { value: "503214900000", format: JSON.stringify(["currency", { numberFormat: "currency", decimals: 1, scale: "millions" }]) } };
	assert.deepEqual(copiedCell(millions), { value: 503214900000, format: { numberFormat: "currency", decimals: 1, scale: "millions" } }, "so =SUM adds it up");
	assert.deepEqual(copiedCell({ ...cell("pivot-value", "14.6"), dataset: { value: "14.617197" } }), { value: 14.617197 }, "a plain number keeps its full value");
	assert.deepEqual(copiedCell({ ...cell("pivot-row-label", "Grand total"), dataset: {} }), { value: "Grand total" }, "a label with no name of its own pastes as its words");
	assert.deepEqual(copiedCell({ ...cell("pivot-row-label", "Central↗", { "aria-label": "Central" }), dataset: {} }), { value: "Central" }, "a label pastes as its name");
	assert.deepEqual(copiedCell({ ...cell("pivot-value", "—"), dataset: { value: "" } }), { value: "" }, "a dash pastes as an empty cell");
});

// first-time (round 26): after a rebuild, the selection pointed at another cell.
test("a picked cell is found again by its labels after the pivot is built again", () => {
	const value = (region, month, measure = 0) => ({ ...cell("pivot-value", "1"), dataset: { measure: String(measure) }, pivotPath: [...(region ? [{ dimension: "region", value: region }] : []), ...(month ? [{ dimension: "date@month", value: month }] : [])] });
	const label = (text) => ({ ...cell("pivot-row-label", text), dataset: {} });
	const before = [
		[label("Central"), value("Central", "2026-03-01"), value("Central", "2026-04-01"), value("Central", null)],
		[label("Grand total"), value(null, "2026-03-01"), value(null, "2026-04-01"), value(null, null)],
	];
	const rows = ["region"];
	const grandTotal = cellIdentity(before, { row: 1, column: 3 }, rows);
	// A second value: each month now has two columns, and the totals moved right.
	const after = [
		[label("Central"), value("Central", "2026-03-01"), value("Central", "2026-03-01", 1), value("Central", "2026-04-01"), value("Central", "2026-04-01", 1), value("Central", null), value("Central", null, 1)],
		[label("East"), value("East", "2026-03-01"), value("East", "2026-03-01", 1), value("East", "2026-04-01"), value("East", "2026-04-01", 1), value("East", null), value("East", null, 1)],
		[label("Grand total"), value(null, "2026-03-01"), value(null, "2026-03-01", 1), value(null, "2026-04-01"), value(null, "2026-04-01", 1), value(null, null), value(null, null, 1)],
	];
	assert.deepEqual(placeOf(after, grandTotal, rows), { row: 2, column: 5 }, "the grand total of the first value, not what is now at its old place");
	assert.deepEqual(placeOf(after, cellIdentity(before, { row: 0, column: 2 }, rows), rows), { row: 0, column: 3 }, "Central in April, first value");
	assert.deepEqual(placeOf(after, cellIdentity(before, { row: 0, column: 0 }, rows), rows), { row: 0, column: 0 }, "a row label keeps its place");
	const gone = cellIdentity([[label("West"), value("West", "2026-03-01")]], { row: 0, column: 1 }, rows);
	assert.deepEqual(placeOf(after, gone, rows), { row: -1, column: 1 }, "a row that is gone: its column is still found");
	assert.equal(placeOf(after, null, rows), null);
});

// marketing and supply (round 27): the row numbered 3 read E4 in the name box.
test("the row numbers, the name box and a typed reference name the same pivot cell", () => {
	const size = { rows: 5, columns: 3 };
	for (const headingRows of [1, 2]) {
		const line = () => ({ children: [{ ...cell("row-number", "?") }, cell("pivot-value", "1")] });
		const [headings, rows] = [Array.from({ length: headingRows }, line), Array.from({ length: size.rows }, line)];
		const kept = { head: elements.head, body: elements.body };
		Object.assign(elements, { head: { querySelectorAll: () => headings }, body: { querySelectorAll: () => rows } });
		try {
			numberPivotRows();
		} finally {
			Object.assign(elements, kept);
		}
		rows.forEach((row, index) => {
			const reference = pivotCellReference({ row: index, column: 1 }, headingRows);
			assert.equal(reference, `B${row.children[0].textContent}`);
			const at = Number(reference.slice(1));
			assert.deepEqual(pivotDestination({ startRow: at, endRow: at, startColumn: 1, endColumn: 1 }, size, headingRows), { anchor: { row: index, column: 1 }, focus: { row: index, column: 1 } });
		});
	}
	assert.deepEqual(pivotDestination({ startRow: 1, endRow: 90, startColumn: 0, endColumn: 9 }, size, 1), { anchor: { row: 0, column: 0 }, focus: { row: 4, column: 2 } }, "a range is kept inside the pivot");
	assert.deepEqual(pivotDestination({ startRow: 3, endRow: 3, startColumn: null, endColumn: null }, size, 1, 2).focus, { row: 1, column: 2 }, "a row alone keeps the column");
	assert.throws(() => pivotDestination({ startRow: 1, endRow: 1, startColumn: 0, endColumn: 0 }, size, 1), /headings; its cells are A2:C6/);
	assert.throws(() => pivotDestination({ startRow: 7, endRow: 7, startColumn: 0, endColumn: 0 }, size, 1), /cells are A2:C6/);
});

test("numbers in different units are counted, not summed", () => {
	// marketing (round 27): Revenue and Share together read "Sum 73,655,729,022,704.8".
	const format = (value) => String(value);
	const of = (number, ...shown) => ({ text: String(number), number, format: JSON.stringify(shown) });
	const money = of(4e9, "currency", null);
	const millions = of(5e9, "currency", { numberFormat: "custom", code: '"$"#,##0.0,,"M"' });
	const share = of(0.2, "percent", { numberFormat: "percent", decimals: 3 });
	const count = of(12, "number", null);
	assert.deepEqual(summaryParts([money, share], format, format), ["Count 2"]);
	assert.equal(mixedUnits([money, count]), true);
	assert.equal(mixedUnits([money, millions]), false, "dollars and millions of dollars are both money");
	assert.equal(mixedUnits([share, of(0.1, "number", { numberFormat: "custom", code: "0.0%" })]), false);
	assert.equal(mixedUnits([share, { text: "West", number: Number.NaN }]), false, "labels have no unit");
	assert.equal(summaryParts([share, share], format, format).length, 5);
});

test("the formula bar keeps the cents a very large amount leaves out", () => {
	const value = { ...cell("pivot-value", "$503,214,914,824"), dataset: { value: "503214914823.55", exact: "$503,214,914,823.55" } };
	assert.equal(formulaBarText(value), "$503,214,914,823.55");
	assert.equal(copiedText(value), "503214914823.55");
});

test("a pivot value of a partial period is copied saying so", () => {
	const value = { ...cell("pivot-value pivot-partial", "$2,724.4B"), dataset: { value: "2724400000000", partial: "a partial month" } };
	assert.equal(copiedCell(value).partial, "a partial month");
	assert.equal(copiedCell({ ...cell("pivot-value", "—"), dataset: { value: "", partial: "a partial month" } }).partial, undefined);
});
