import test from "node:test";
import assert from "node:assert/strict";
import {
	cancelledWorksheetTarget, drillDetailFilters, withoutRepeats, drillDetailName, nextWorksheetNumber, renamedWorksheetName, uniqueWorksheetName, worksheetAfterDelete,
} from "./worksheet-names.js";

const sheets = (...names) => names.map((name) => ({ name }));

test("the next worksheet number is one past the highest default name", () => {
	assert.equal(nextWorksheetNumber(sheets("Worksheet 1")), 2);
	assert.equal(nextWorksheetNumber(sheets("Worksheet 1", "Worksheet 3")), 4);
	assert.equal(nextWorksheetNumber(sheets("Worksheet 7", "Worksheet 2")), 8);
	assert.equal(nextWorksheetNumber([]), 1);
});

test("renamed sheets do not count, so their number can be reused", () => {
	assert.equal(nextWorksheetNumber(sheets("Worksheet 1", "Sales", "Worksheet 3 draft")), 2);
	assert.equal(nextWorksheetNumber(sheets("Sales")), 1);
	assert.equal(nextWorksheetNumber(sheets("worksheet 5")), 1, "the default name is matched exactly");
});

test("a free name is kept as is", () => {
	assert.equal(uniqueWorksheetName("Central", ["East", "West"]), "Central");
	assert.equal(uniqueWorksheetName("Central", []), "Central");
});

test("a taken name gets a numeric suffix, ignoring case", () => {
	assert.equal(uniqueWorksheetName("Central", ["central"]), "Central (2)");
	assert.equal(uniqueWorksheetName("Central", ["Central", "Central (2)"]), "Central (3)");
	assert.equal(uniqueWorksheetName("Central", new Set(["CENTRAL", "central (2)", "Central (3)"])), "Central (4)");
});

test("a long taken name is shortened so the suffix still fits in 60 characters", () => {
	const long = "x".repeat(60);
	const result = uniqueWorksheetName(long, [long]);
	assert.equal(result.length, 60);
	assert.ok(result.endsWith(" (2)"));
	assert.equal(result, `${"x".repeat(56)} (2)`);
});

test("a drill path names its worksheet after the values, joined by a dot", () => {
	assert.equal(drillDetailName([{ value: "Central" }, { value: "Strong" }]), "Central · Strong");
	assert.equal(drillDetailName([{ value: 42 }]), "42");
	assert.equal(drillDetailName([{ value: "West" }, { value: "2025-11-01", label: "Nov 2025" }]), "West · Nov 2025", "a period is named as the pivot shows it");
});

test("blank values in a drill path read as Blank, and an empty path as All detail", () => {
	assert.equal(drillDetailName([{ value: null }, { value: "" }, { value: undefined }]), "Blank · Blank · Blank");
	assert.equal(drillDetailName([]), "All detail");
	assert.equal(drillDetailName([{ value: 0 }]), "0", "zero is a value, not blank");
});

test("a drill name is cut to 60 characters", () => {
	assert.equal(drillDetailName([{ value: "y".repeat(100) }]).length, 60);
});

test("drill filters select a value, or blanks", () => {
	assert.deepEqual(drillDetailFilters([{ dimension: "region", value: "Central" }, { dimension: "status", value: null }, { dimension: "n", value: 5 }]), [
		{ column: "region", operator: "equals", value: "Central" },
		{ column: "status", operator: "is_blank", value: "" },
		{ column: "n", operator: "equals", value: "5" },
	]);
	assert.deepEqual(drillDetailFilters([]), []);
});

test("a rename is trimmed, and a blank one is ignored", () => {
	assert.equal(renamedWorksheetName("  Spaced out  "), "Spaced out");
	assert.equal(renamedWorksheetName("   "), null);
	assert.equal(renamedWorksheetName(""), null);
	assert.equal(renamedWorksheetName(undefined), "undefined", "only real input is expected here; callers pass the input's value");
});

test("after a delete the sheet that took its place is shown, or the last one", () => {
	const remaining = sheets("A", "B", "C");
	assert.equal(worksheetAfterDelete(remaining, 0).name, "A", "deleting the first shows the new first");
	assert.equal(worksheetAfterDelete(remaining, 1).name, "B");
	assert.equal(worksheetAfterDelete(remaining, 3).name, "C", "deleting the last shows the new last");
	assert.equal(worksheetAfterDelete(sheets("Only"), 5).name, "Only");
});

test("drilling into a date bucket selects the whole bucket", async () => {
	const { drillDetailFilters, bucketRange } = await import("./worksheet-names.js");
	assert.deepEqual(bucketRange("2026-10-01", "month"), ["2026-10-01", "2026-10-31"]);
	assert.deepEqual(bucketRange("2026-02-01", "month"), ["2026-02-01", "2026-02-28"]);
	assert.deepEqual(bucketRange("2026-10-01", "quarter"), ["2026-10-01", "2026-12-31"]);
	assert.deepEqual(bucketRange("2026-01-01", "year"), ["2026-01-01", "2026-12-31"]);
	assert.deepEqual(bucketRange("2026-10-26", "week"), ["2026-10-26", "2026-11-01"]);
	assert.deepEqual(bucketRange("2026-10-28", "day"), ["2026-10-28", "2026-10-28"]);
	assert.equal(bucketRange("soon", "month"), null);
	assert.deepEqual(drillDetailFilters([{ dimension: "business_date@month", value: "2026-10-01" }, { dimension: "region", value: "West" }]), [
		{ column: "business_date", operator: "between", value: "2026-10-01", valueTo: "2026-10-31" },
		{ column: "region", operator: "equals", value: "West" },
	]);
	assert.deepEqual(drillDetailFilters([{ dimension: "business_date@year", value: null }]), [{ column: "business_date", operator: "is_blank", value: "" }]);
});

test("a duplicated worksheet has fresh ids everywhere and its own name", async () => {
	const { duplicatedWorksheet } = await import("./worksheet-names.js");
	const sheet = { id: "s1", name: "Sales", objects: [{ id: "t1", type: "connectedTable", values: { a: 1 } }, { id: "p1", type: "pivot", sourceId: "t1" }], activeObjectId: "t1" };
	let counter = 0;
	const copy = duplicatedWorksheet(sheet, ["Sales"], () => `n${++counter}`);
	assert.equal(copy.name, "Sales copy");
	assert.notEqual(copy.id, "s1");
	assert.equal(copy.objects[0].id, copy.activeObjectId);
	assert.equal(copy.objects[1].sourceId, copy.objects[0].id, "references follow the new ids");
	assert.deepEqual(copy.objects[0].values, { a: 1 });
	assert.equal(sheet.id, "s1", "the original is untouched");
	assert.equal(duplicatedWorksheet(sheet, ["Sales", "Sales copy"], () => "x").name, "Sales copy (2)");
});

test("moving a worksheet stops at the ends", async () => {
	const { movedWorksheets, worksheetMenuItems } = await import("./worksheet-names.js");
	assert.deepEqual(movedWorksheets(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
	assert.deepEqual(movedWorksheets(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
	assert.deepEqual(movedWorksheets(["a", "b"], 0, -1), ["a", "b"]);
	const items = worksheetMenuItems(0, 1);
	assert.equal(items.find((item) => item.id === "move-left").disabled, true);
	assert.equal(items.find((item) => item.id === "delete").disabled, true, "the only worksheet cannot be deleted");
	assert.equal(worksheetMenuItems(1, 3).find((item) => item.id === "move-right").disabled, false);
	assert.ok(items.some((item) => item.id === "protect") && !items.some((item) => item.id === "unprotect"), "an unprotected sheet offers Protect");
	assert.ok(worksheetMenuItems(0, 1, true).some((item) => item.id === "unprotect" && item.label === "Unprotect sheet"), "a protected sheet offers Unprotect");
});

test("drilling into a fiscal year, quarter or period selects the dates it covers", async () => {
	const { bucketRange } = await import("./worksheet-names.js");
	assert.deepEqual(bucketRange("FY2027", "fy4"), ["2026-04-01", "2027-03-31"]);
	assert.deepEqual(bucketRange("FY2027 Q1", "fq4"), ["2026-04-01", "2026-06-30"]);
	assert.deepEqual(bucketRange("FY2027 Q4", "fq4"), ["2027-01-01", "2027-03-31"]);
	assert.deepEqual(bucketRange("FY2027 P12", "fp4"), ["2027-03-01", "2027-03-31"]);
	assert.deepEqual(bucketRange("FY2024 P02", "fp1"), ["2024-02-01", "2024-02-29"], "a leap February");
	assert.deepEqual(bucketRange("FY2026", "fy1"), ["2026-01-01", "2026-12-31"]);
	assert.deepEqual(bucketRange("FY2027 Q1", "fq10"), ["2026-10-01", "2026-12-31"]);
	assert.equal(bucketRange("FY2027 Q1", "fy4"), null, "the label must fit the grouping");
	assert.equal(bucketRange("2026-04-01", "fq4"), null);
	const filters = drillDetailFilters([{ dimension: "business_date@fq4", value: "FY2027 Q2" }]);
	assert.deepEqual(filters, [{ column: "business_date", operator: "between", value: "2026-07-01", valueTo: "2026-09-30" }]);
});

test("a sheet just added can be cancelled back to the sheet it was added from", () => {
	const sheets = [{ id: "a" }, { id: "b" }];
	const added = { id: "b", returnTo: "a" };
	assert.equal(cancelledWorksheetTarget(sheets, added, "b", false), "a");
	assert.equal(cancelledWorksheetTarget(sheets, added, "b", true), null, "not once it has a table");
	assert.equal(cancelledWorksheetTarget(sheets, added, "a", false), null, "not while another sheet is showing");
	assert.equal(cancelledWorksheetTarget([{ id: "b" }], added, "b", false), null, "not the only sheet");
	assert.equal(cancelledWorksheetTarget([{ id: "b" }, { id: "c" }], added, "b", false), null, "not when the sheet it came from has gone");
	assert.equal(cancelledWorksheetTarget(sheets, null, "b", false), null);
});

test("a drilled sheet keeps one of each repeated filter", () => {
	const west = { column: "region", operator: "equals", value: "West" };
	assert.deepEqual(withoutRepeats([{ ...west }, { column: "status", operator: "equals", value: "Open" }, { value: "West", operator: "equals", column: "region" }]), [west, { column: "status", operator: "equals", value: "Open" }], "the same condition written in any key order");
	assert.equal(withoutRepeats([west, { ...west, id: "f2" }]).length, 1, "an id does not make it different");
	// A sheet's own filter has its group; the drill-down's does not.
	assert.equal(withoutRepeats([{ ...west, id: "f1", group: "group-1", groupLogic: "and" }, west]).length, 1, "a sheet's filter and the drill-down's are one");
	assert.equal(withoutRepeats([{ column: west.column, operator: "in_list", value: "", values: [west.value] }, west]).length, 1, "a list of one value is the same as Equals");
	assert.equal(withoutRepeats([{ ...west, group: "group-2" }, west]).length, 2, "another group is another condition");
	assert.equal(withoutRepeats([west, { ...west, value: "East" }]).length, 2);
	assert.equal(withoutRepeats([west, { ...west, group: 2 }]).length, 2, "in another group it is another condition");
});

test("the rows behind a day of the week or month of the year are found by name", () => {
	assert.deepEqual(drillDetailFilters([{ dimension: "d@weekday", value: "7" }, { dimension: "d@monthofyear", value: "01" }]), [
		{ column: "d", operator: "on_weekday", value: "Sunday" },
		{ column: "d", operator: "in_month", value: "January" },
	]);
	assert.deepEqual(drillDetailFilters([{ dimension: "d@weekday", value: null }]), [{ column: "d", operator: "is_blank", value: "" }]);
});
