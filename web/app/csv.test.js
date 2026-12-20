import test from "node:test";
import assert from "node:assert/strict";
import { buildCsv, csvFileName, escapeCsvField, exportFileLabel, exportQualifier } from "./csv.js";

test("every value is quoted and embedded quotes are doubled", () => {
	assert.equal(escapeCsvField("Central"), '"Central"');
	assert.equal(escapeCsvField('say "hi"'), '"say ""hi"""');
	assert.equal(escapeCsvField("a,b"), '"a,b"');
	assert.equal(escapeCsvField("two\nlines"), '"two\nlines"');
});

test("numbers and other values are written as text", () => {
	assert.equal(escapeCsvField(18500), '"18500"');
	assert.equal(escapeCsvField(0), '"0"');
	assert.equal(escapeCsvField(""), '""');
	assert.equal(escapeCsvField(false), '"false"');
});

test("a CSV is a header line followed by one line per row", () => {
	assert.equal(buildCsv(["a", "b"], [[1, "x"], [2, "y"]]), '"a","b"\n"1","x"\n"2","y"');
});

test("a CSV with no rows is just the header", () => {
	assert.equal(buildCsv(["a"], []), '"a"');
});

test("values containing commas or quotes do not break the row structure", () => {
	const csv = buildCsv(["name", "note"], [["Smith, J", 'He said "yes"']]);
	assert.equal(csv, '"name","note"\n"Smith, J","He said ""yes"""');
});

test("file names are made safe and fall back when nothing is left", () => {
	assert.equal(csvFileName("Worksheet 1"), "Worksheet-1.csv");
	assert.equal(csvFileName("Q4 / North & South"), "Q4-North-South.csv");
	assert.equal(csvFileName("!!!"), "page-1.csv", "nothing usable left");
	assert.equal(csvFileName(""), "page-1.csv");
	assert.equal(csvFileName("  --  "), "page-1.csv", "hyphens alone leave nothing usable");
	assert.equal(csvFileName("A - B"), "A-B.csv", "runs of hyphens collapse to one");
	assert.equal(csvFileName("-- draft --"), "draft.csv", "hyphens at both ends are trimmed");
	assert.equal(csvFileName("keep_this-and_that"), "keep_this-and_that.csv");
});

test("only capped results get a qualifier, and groups take precedence", () => {
	assert.equal(exportQualifier({}), "");
	assert.equal(exportQualifier({ pivotTruncated: true }), " (first 500 pivot cells)");
});

test("an export is named after the table unless the worksheet was renamed, and says when it is filtered", () => {
	const source = '"DEMO"."PUBLIC"."RESTAURANT_PERFORMANCE"';
	assert.equal(exportFileLabel({ worksheetName: "Worksheet 1", source }), "RESTAURANT_PERFORMANCE");
	assert.equal(exportFileLabel({ worksheetName: "", source, filtered: true }), "RESTAURANT_PERFORMANCE filtered");
	assert.equal(exportFileLabel({ worksheetName: "Q4 review", source }), "Q4 review");
	assert.equal(exportFileLabel({ worksheetName: "Q4 review", source, filtered: true }), "Q4 review filtered");
	assert.equal(exportFileLabel({ worksheetName: "Sheet2", source: "ORDERS" }), "ORDERS");
	assert.equal(exportFileLabel({ worksheetName: "Worksheet 3" }), "Worksheet 3");
	assert.equal(csvFileName(exportFileLabel({ worksheetName: "Worksheet 1", source, filtered: true })), "RESTAURANT_PERFORMANCE-filtered.csv");
});
