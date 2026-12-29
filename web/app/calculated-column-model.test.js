import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { buildCalculatedColumn, calculatedColumnTexts, columnLayoutWithout, formulaPlaceholder, guessedCalculatedType, inheritedCalculatedType, overlayKeysOfColumn } from "./calculated-column-model.js";

const require = createRequire(import.meta.url);
const engine = require("../calculated-column-engine.js");

const sourceColumns = [
	{ key: "net_sales", label: "Net sales", type: "currency" },
	{ key: "transactions", label: "Transactions", type: "number" },
];
const build = (draft, calculatedColumns = []) => buildCalculatedColumn(draft, { sourceColumns, calculatedColumns }, engine);

test("a valid draft becomes a column with its compiled expression and dependencies", () => {
	const column = build({ id: "c1", name: "Average ticket", expression: "=[Net sales] / [Transactions]", type: "currency" });
	assert.equal(column.id, "c1");
	assert.equal(column.name, "Average ticket");
	assert.equal(column.type, "currency");
	assert.deepEqual(column.dependencies.sort(), ["net_sales", "transactions"]);
	assert.ok(column.compiledExpression);
	assert.ok(column.references);
});

test("a source column used twice is listed once", () => {
	const column = build({ id: "c1", name: "Square", expression: "=[Net sales] * [Net sales]", type: "number" });
	assert.deepEqual(column.dependencies, ["net_sales"]);
});

test("an unknown column is refused with the engine's message", () => {
	assert.throws(() => build({ id: "c1", name: "Bad", expression: "=[Missing] + 1", type: "number" }), /Unknown column/);
});

test("a name already in use is refused, ignoring letter case", () => {
	const existing = [build({ id: "c1", name: "Average ticket", expression: "=[Net sales]", type: "number" })];
	assert.throws(() => build({ id: "c2", name: "AVERAGE TICKET", expression: "=[Transactions]", type: "number" }, existing), /already exists/);
});

test("a column may keep its own name when edited", () => {
	const existing = [build({ id: "c1", name: "Average ticket", expression: "=[Net sales]", type: "number" })];
	const edited = build({ id: "c1", name: "Average ticket", expression: "=[Transactions]", type: "number" }, existing);
	assert.deepEqual(edited.dependencies, ["transactions"]);
});

test("a calculated column can use another calculated column", () => {
	const first = build({ id: "c1", name: "Double", expression: "=[Transactions] * 2", type: "number" });
	const second = build({ id: "c2", name: "Quadruple", expression: "=[Double] * 2", type: "number" }, [first]);
	assert.deepEqual(second.dependencies, [first.key]);
});

test("a column cannot refer to itself", () => {
	assert.throws(() => build({ id: "c1", name: "Loop", expression: "=[Loop] + 1", type: "number" }), /cannot reference itself/);
});

test("the error names the column in curly quotes", () => {
	const existing = [build({ id: "c1", name: "Total", expression: "=[Net sales]", type: "number" })];
	assert.throws(() => build({ id: "c2", name: "total", expression: "=[Net sales]", type: "number" }, existing), /“total”/);
});

test("building does not modify the columns it was given", () => {
	const existing = [build({ id: "c1", name: "Double", expression: "=[Transactions] * 2", type: "number" })];
	const snapshot = JSON.stringify([existing, sourceColumns]);
	build({ id: "c2", name: "Other", expression: "=[Double] + 1", type: "number" }, existing);
	assert.equal(JSON.stringify([existing, sourceColumns]), snapshot);
});

test("removing a column from the layout drops its order, visibility, pin, and width", () => {
	const layout = { order: ["a", "calc", "b"], hidden: ["calc"], pinned: ["calc", "a"], widths: { calc: 200, a: 100 } };
	assert.deepEqual(columnLayoutWithout(layout, "calc"), { order: ["a", "b"], hidden: [], pinned: ["a"], widths: { a: 100 } });
	assert.deepEqual(layout.widths, { calc: 200, a: 100 }, "the original is untouched");
});

test("removing a column the layout does not know changes nothing", () => {
	const layout = { order: ["a"], hidden: [], pinned: [], widths: { a: 1 } };
	assert.deepEqual(columnLayoutWithout(layout, "zzz"), layout);
});

test("overlay keys belong to a column by their ending", () => {
	const overlay = { "0\u001fcalc": 1, "1\u001fcalc": 2, "0\u001fother": 3, "0\u001fnot_calc": 4, plain: 5 };
	assert.deepEqual(overlayKeysOfColumn(overlay, "calc").sort(), ["0\u001fcalc", "1\u001fcalc"]);
	assert.deepEqual(overlayKeysOfColumn({}, "calc"), []);
});

test("the dialog wording differs for adding and editing", () => {
	assert.equal(calculatedColumnTexts(false).title, "Add calculated column");
	assert.equal(calculatedColumnTexts(true).title, "Edit calculated column");
	assert.notEqual(calculatedColumnTexts(true).hint, calculatedColumnTexts(false).hint);
});

test("a new column's type follows what its formula returns", () => {
	assert.equal(guessedCalculatedType(["Over 30%", "OK", null]), "text");
	assert.equal(guessedCalculatedType([22.56, 18.4]), "number");
	assert.equal(guessedCalculatedType(["2026-11-30", "2026-12-31"]), "date");
	assert.equal(guessedCalculatedType(["12", "OK"]), "number", "a mix stays Number");
	assert.equal(guessedCalculatedType(["#DIV/0!", ""]), "number", "nothing to go by");
	assert.equal(guessedCalculatedType([]), "number");
});

test("a new column takes the money or percent format of the first column its formula names", () => {
	const columns = [{ key: "net_sales", label: "Net sales", type: "currency" }, { key: "transactions", label: "Transactions", type: "number" }, { key: "labor_pct", label: "Labor %", type: "percent" }];
	assert.equal(inheritedCalculatedType("=[Net sales]/[Transactions]", columns), "currency");
	assert.equal(inheritedCalculatedType("=[Transactions]*[Net sales]", columns), "", "the first column named decides");
	assert.equal(inheritedCalculatedType("=[labor %]-0.3", columns), "percent", "names match without regard to case");
	assert.equal(inheritedCalculatedType('=IF("[Net sales]"="x", [Transactions], 0)', columns), "", "text in quotes is not a column");
	assert.equal(inheritedCalculatedType("=LEN([Net sales])", columns), "", "a count is a plain number");
	assert.equal(guessedCalculatedType([12.6, 13.25], "currency"), "currency");
	assert.equal(guessedCalculatedType([], "currency"), "currency");
	assert.equal(guessedCalculatedType(["Over", "OK"], "currency"), "text");
	assert.equal(guessedCalculatedType([true, false], "currency"), "number", "a test answers TRUE or FALSE");
	assert.equal(guessedCalculatedType([12.6]), "number");
});

test("an amount divided by another of its kind is a ratio, not money", () => {
	const columns = [{ key: "pay", label: "Pay", type: "currency" }, { key: "midpoint", label: "Midpoint", type: "currency" }, { key: "orders", label: "Orders", type: "number" }, { key: "share", label: "Share", type: "percent" }];
	assert.equal(inheritedCalculatedType("=[Pay]/[Midpoint]", columns), "");
	assert.equal(inheritedCalculatedType("=([Pay] - [Midpoint]) / [Midpoint]", columns), "", "a difference over the base");
	assert.equal(inheritedCalculatedType("=[Share]/[Share]", columns), "");
	assert.equal(inheritedCalculatedType("=[Pay]/[Orders]", columns), "currency", "money per order is money");
	assert.equal(inheritedCalculatedType("=[Pay] - [Midpoint]", columns), "currency", "no division keeps the format");
});

test("the formula example names the table's number columns, never a restricted one", () => {
	const columns = [{ key: "name", label: "Name", type: "text" }, { key: "pay", label: "Pay", type: "currency" }, { key: "hours", label: "Hours", type: "number" }, { key: "fte", label: "FTE", type: "number" }];
	assert.equal(formulaPlaceholder(columns), "e.g. =[Pay] / [Hours]");
	assert.equal(formulaPlaceholder(columns, ["pay"]), "e.g. =[Hours] / [FTE]");
	assert.equal(formulaPlaceholder(columns, ["pay", "hours"]), "e.g. =[Amount] / [Quantity]", "too few left: generic names");
});

test("a percent rank or a column over its own total is shown as a percentage", () => {
	const columns = [{ key: "pay", label: "Pay", type: "currency" }, { key: "dept", label: "Department", type: "text" }];
	assert.equal(inheritedCalculatedType("=PERCENTRANK([Pay])", columns), "percent");
	assert.equal(inheritedCalculatedType("=WITHIN(PERCENTRANK.INC([Pay]), [Department])", columns), "percent");
	assert.equal(inheritedCalculatedType("=[Pay] / SUM([Pay])", columns), "percent");
	assert.equal(inheritedCalculatedType('=SUMIF([Department], "Sales", [Pay]) / SUM([Pay])', columns), "percent", "a part of the total by SUMIF");
	assert.equal(inheritedCalculatedType('=[Pay] / SUMIF([Department], "Sales", [Pay])', columns), "percent", "a row's share among the matching rows");
	assert.equal(inheritedCalculatedType("=[Pay] / WITHIN(SUM([Pay]), [Department])", columns), "percent");
	assert.equal(inheritedCalculatedType("=RANK([Pay])", columns), "", "a rank is a count, not money");
	assert.equal(inheritedCalculatedType("=WITHIN(RANK.EQ([Pay]), [Department])", columns), "");
	assert.equal(inheritedCalculatedType("=MEDIAN([Pay])", columns), "currency", "a median of money is money");
	// hr (round 33): quartiles read $1.00.
	for (const counted of ["=WITHIN(NTILE(4,[PAY]),[Department])", "=5-NTILE([Pay], 4)", "=LET(q, NTILE([Pay], 4), q)", "=INT(RANK([Pay]) / 10)", "=ROUND(PERCENTRANK([Pay]) * 100, 0)", "=IF([Pay] > 1, RANK([Pay]), 0)", '=FIND("1", [Pay])', "=SIGN([Pay])"]) assert.equal(inheritedCalculatedType(counted, columns), "", counted);
	for (const money of ["=[Pay] / COUNT([Pay])", "=IF(RANK([Pay]) < 5, [Pay], 0)", "=FLOOR([Pay], 5000)"]) assert.equal(inheritedCalculatedType(money, columns), "currency", money);
});

test("a compa-ratio is a plain number, and a percent rank within a group a percentage", async () => {
	const { inheritedCalculatedType } = await import("./calculated-column-model.js");
	const columns = [{ key: "net_sales", label: "Net sales", type: "currency" }, { key: "region", label: "Region", type: "text" }, { key: "transactions", label: "Transactions", type: "number" }];
	assert.equal(inheritedCalculatedType('=[NET_SALES]/IF([REGION]="West",30000,25000)', columns), "", "pay over a midpoint is a ratio");
	assert.equal(inheritedCalculatedType("=[Net sales]/AVERAGE([Net sales])", columns), "");
	assert.equal(inheritedCalculatedType("=[Net sales]/ROUND([Transactions],0)", columns), "currency", "money per transaction stays money");
	assert.equal(inheritedCalculatedType("=[Net sales]/COUNT([Transactions])", columns), "currency");
	assert.equal(inheritedCalculatedType("=[Net sales]/12", columns), "currency");
	assert.equal(inheritedCalculatedType("WITHIN(PERCENTRANK([NET_SALES]),[REGION])", columns), "percent", "with or without the =");
	assert.equal(inheritedCalculatedType("=WITHIN(PERCENTRANK([NET_SALES]),[REGION])", columns), "percent");
});

// supply (round 26): an XLOOKUP that returns money defaulted to Number.
test("a lookup takes the format of the cells it returns", () => {
	const columns = [{ key: "region", label: "Region", type: "text" }, { key: "net", label: "Net sales", type: "currency" }, { key: "tx", label: "Transactions", type: "number" }];
	const ranges = (sheet, start, end) => (sheet === "Targets" && start === "C1" && end === "C78" ? "currency" : "");
	assert.equal(inheritedCalculatedType('=XLOOKUP([Region]&"|"&TEXT([d],"yyyy-mm"), Targets!E1:E78, Targets!C1:C78)', columns, ranges), "currency");
	assert.equal(inheritedCalculatedType("=IFERROR(XLOOKUP([Region], Targets!A1:A78, Targets!C1:C78), 0)", columns, ranges), "currency");
	assert.equal(inheritedCalculatedType("=XLOOKUP([Region], Targets!A1:A78, Targets!B1:B78)", columns, ranges), "", "a range of plain numbers");
	assert.equal(inheritedCalculatedType("=XLOOKUP([Region], Targets!A1:A78, Targets!C1:C78)", columns), "", "no sheets to read");
	assert.equal(inheritedCalculatedType('=XLOOKUP("West", [Region], [Net sales])', columns), "currency", "the returned column, not the first one named");
	assert.equal(inheritedCalculatedType('=XLOOKUP("West", [Region], [Transactions])', columns), "");
	assert.equal(inheritedCalculatedType("=INDEX([Net sales], 2)", columns), "currency");
});

test("a formula whose result is text is suggested as Text, and so are digits with leading zeros", () => {
	assert.equal(guessedCalculatedType(["10", "11"], "", true), "text", "TEXT gives text, also when it reads as a number");
	assert.equal(guessedCalculatedType(["10", "03"], ""), "text");
	assert.equal(guessedCalculatedType([10, 3], ""), "number");
});
