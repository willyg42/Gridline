import test from "node:test";
import assert from "node:assert/strict";
import { fitScale, orientationFor, pageRule, printDefaults, printScopeNote, printSubtitle, printableWidth, savedPrint, smallestFitScale, validPrint } from "./print-model.js";

test("page setup keeps only what the dialog offers", () => {
	assert.deepEqual(validPrint(null), { ...printDefaults });
	assert.deepEqual(validPrint({ paper: "a4", orientation: "landscape", fit: "actual", headings: false, gridlines: false, rowNumbers: true, title: false }), { paper: "a4", orientation: "landscape", fit: "actual", headings: false, gridlines: false, rowNumbers: true, title: false, charts: true });
	assert.deepEqual(validPrint({ paper: "tabloid", orientation: "sideways", fit: "two pages", rowNumbers: "yes" }), { ...printDefaults });
});

test("a worksheet saves only the settings that differ from the defaults", () => {
	assert.equal(savedPrint({}), null);
	assert.equal(savedPrint(printDefaults), null);
	assert.deepEqual(savedPrint({ paper: "a4", gridlines: false }), { paper: "a4", gridlines: false });
});

test("the printable width is the paper's width inside half-inch margins", () => {
	assert.equal(printableWidth("letter", "portrait"), 720);
	assert.equal(printableWidth("letter", "landscape"), 960);
	assert.equal(printableWidth("a4", "portrait"), 697);
	assert.equal(printableWidth("unknown", "portrait"), 720, "an unknown paper is Letter");
});

test("automatic orientation turns the page for a table wider than portrait", () => {
	assert.equal(orientationFor({}, 600), "portrait");
	assert.equal(orientationFor({}, 900), "landscape");
	assert.equal(orientationFor({ orientation: "portrait" }, 2000), "portrait");
});

test("fit to width shrinks only a table too wide for the page, and not past a readable size", () => {
	assert.equal(fitScale({}, 700, "portrait"), 1);
	assert.equal(fitScale({}, 1440, "portrait"), 0.498, "a little under half, leaving room for borders");
	assert.ok(fitScale({}, 961, "landscape") * 961 <= 958);
	assert.equal(fitScale({ fit: "actual" }, 1440, "portrait"), 1);
	assert.equal(fitScale({}, 100000, "landscape"), smallestFitScale);
	assert.equal(fitScale({}, 0, "portrait"), 1);
});

test("the page rule names the paper and turns it", () => {
	assert.equal(pageRule("a4", "landscape"), "@page { size: A4 landscape; margin: 0.5in; }");
	assert.equal(pageRule("letter", "portrait"), "@page { size: letter portrait; margin: 0.5in; }");
});

test("the subtitle says which rows, the search and filters, and when", () => {
	const printedAt = new Date(2026, 11, 22, 9, 5);
	assert.match(printSubtitle({ firstRow: 1, lastRow: 250, totalRows: 1248395172, search: "Central", filters: 2, printedAt }), /^Rows 1–250 of 1,248,395,172 · Search “Central” · 2 filters · Printed Dec 22, 2026, 9:05/);
	assert.match(printSubtitle({ firstRow: 3, lastRow: 7, filters: 1, printedAt }), /^Rows 3–7 · 1 filter · Printed/);
	assert.match(printSubtitle({ pivot: true, printedAt }), /^Pivot · Printed/);
});

test("the dialog says what will print, including a selection that runs past the loaded page", () => {
	assert.equal(printScopeNote({ pivot: true }), "Prints this pivot as it is shown, with its totals.");
	assert.equal(printScopeNote({ pivot: true, charts: 1 }), "Prints this pivot as it is shown, with its totals, and its chart below it.");
	assert.equal(printScopeNote({ pivot: true, charts: 2 }), "Prints this pivot as it is shown, with its totals, and its 2 charts below it.");
	assert.equal(validPrint({ charts: false }).charts, false, "charts can be left off");
	assert.deepEqual(savedPrint({ charts: false }), { charts: false });
	assert.equal(printScopeNote({ loadedRows: 250, first: 1, last: 250, total: 1000 }), "Prints the 250 rows loaded on this page (rows 1–250 of 1,000). To print other rows, go to their page or filter first.");
	assert.equal(printScopeNote({ selection: { rows: 10, columns: 1, selectedRows: 10 } }), "Prints the selected 10 rows and 1 column.");
	assert.equal(printScopeNote({ selection: { rows: 245, columns: 3, selectedRows: 895 } }), "Prints the 245 rows of the selection loaded on this page (of 895 selected) and 3 columns. To print the rest, go to their pages.");
	assert.match(printScopeNote({ selection: { rows: 250, columns: 2, selectedRows: 1000, wholeColumns: true } }), /^Prints the selected 2 columns for the 250 rows loaded on this page/);
});

test("fit to one page shrinks the whole printout across and down, and is kept", async () => {
	const { pageFitScale, printableHeight, printableWidth, smallestPageScale, validPrint, savedPrint } = await import("./print-model.js");
	assert.equal(validPrint({ fit: "page" }).fit, "page");
	assert.deepEqual(savedPrint({ fit: "page" }), { fit: "page" });
	const width = printableWidth("letter", "portrait");
	const height = printableHeight("letter", "portrait");
	assert.equal(height, (11 - 1) * 96);
	assert.equal(pageFitScale({ fit: "page" }, width - 10, height - 10, "portrait"), 1, "a printout that fits is not shrunk");
	const tall = pageFitScale({ fit: "page" }, width / 2, height * 3, "portrait");
	assert.ok(tall <= 1 / 3 && tall > 0.3, `three pages tall shrink to a third: ${tall}`);
	const wide = pageFitScale({ fit: "page" }, width * 2, height / 2, "portrait");
	assert.ok(wide <= 0.5 && wide > 0.45, `twice as wide shrinks to half: ${wide}`);
	assert.equal(pageFitScale({ fit: "page" }, width * 100, height, "portrait"), smallestPageScale, "never smaller than the floor");
	assert.ok(pageFitScale({ fit: "page" }, 1500, 1500, "landscape") > pageFitScale({ fit: "page" }, 1500, 1500, "portrait") - 1e-9);
});
