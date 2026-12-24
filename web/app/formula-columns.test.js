import test from "node:test";
import assert from "node:assert/strict";
import { cellsAsColumnNames, columnKeysFor, columnLettersOf, mapColumnLetters, relabelFormula } from "./formula-columns.js";
import { defineName, relabelName } from "./defined-names.js";

test("the column letters of cells, ranges and whole columns are found, but not text, numbers or names", () => {
	assert.deepEqual(columnLettersOf('=SUM(F:F)+$B$2*C3:D9&"F1"&Sales&LEFT(A1,1)+1E5'), ["F", "B", "C", "D", "A"]);
	assert.equal(mapColumnLetters('=SUM($F:F)+"G1"+g2', (letters) => (letters === "F" ? "G" : letters === "G" ? "F" : letters)), '=SUM($G:G)+"G1"+F2');
	assert.equal(mapColumnLetters('="a""B1"""&B1', () => "Z"), '="a""B1"""&Z1');
});

test("a formula follows its columns when they move, swap or have one added before them", () => {
	const keys = ["order", "date", "region", "net", "txn"];
	const record = {
		expression: "=SUM(E:E)/D2+E3",
		bindings: { D2: { rowId: "r2", columnKey: "net" }, E3: { rowId: "r3", columnKey: "txn" } },
		ranges: {},
		columns: columnKeysFor("=SUM(E:E)/D2+E3", keys),
	};
	assert.deepEqual(record.columns, { E: "txn", D: "net" });
	assert.equal(relabelFormula(record, keys), record, "nothing moved");
	// net and txn swap places.
	const swapped = relabelFormula(record, ["order", "date", "region", "txn", "net"]);
	assert.equal(swapped.expression, "=SUM(D:D)/E2+D3");
	assert.deepEqual(swapped.columns, { D: "txn", E: "net" });
	assert.deepEqual(Object.keys(swapped.bindings).sort(), ["D3", "E2"]);
	assert.equal(swapped.bindings.E2.columnKey, "net");
	// A column added at the front moves every letter on by one.
	const added = relabelFormula(swapped, ["new", "order", "date", "region", "txn", "net"]);
	assert.equal(added.expression, "=SUM(E:E)/F2+E3");
});

test("a formula whose column is hidden is marked missing, and comes back unchanged when it is shown", () => {
	const keys = ["a", "b", "c"];
	const record = { expression: "=B1+C1", bindings: {}, ranges: {}, columns: columnKeysFor("=B1+C1", keys) };
	const hidden = relabelFormula(record, ["a", "c"]);
	assert.equal(hidden.missing, true);
	assert.equal(hidden.expression, "=B1+C1", "left as written, so two letters never meet");
	const shown = relabelFormula(hidden, ["a", "b", "c"]);
	assert.equal(shown.missing, false);
	assert.equal(shown.expression, "=B1+C1");
});

test("cells bound through a name follow their columns too", () => {
	const record = { expression: "=SUM(Txn)", columns: {}, bindings: {}, ranges: { "B2:B3": [{ rowId: "1", columnKey: "b" }, { rowId: "2", columnKey: "b" }] } };
	assert.deepEqual(Object.keys(relabelFormula(record, ["b", "a"]).ranges), ["A2:A3"]);
});

test("a name follows its columns, and is missing while one is hidden", () => {
	const [name] = defineName([], "Sales", "D2:E9", "", ["a", "b", "c", "net", "txn"]);
	assert.deepEqual(name, { name: "Sales", reference: "$D$2:$E$9", columns: { start: "net", end: "txn" } });
	assert.equal(relabelName(name, ["a", "b", "c", "net", "txn"]), name);
	assert.equal(relabelName(name, ["net", "txn", "a"]).reference, "$A$2:$B$9");
	assert.equal(relabelName(name, ["txn", "a", "net"]).reference, "$A$2:$C$9", "the first and last column, whichever comes first");
	const hidden = relabelName(name, ["a", "txn"]);
	assert.equal(hidden.missing, true);
	assert.equal(relabelName(hidden, ["a", "b", "c", "net", "txn"]).missing, undefined);
	assert.equal(relabelName({ name: "Old", reference: "$A$1" }, ["x"]).reference, "$A$1", "a name saved without columns stays as written");
});

test("a calculated column reads the cells it names by letter as this row's columns", () => {
	const columns = ["Order ID", "Business date", "Region", "Restaurant", "Net sales", "Transactions"].map((label, index) => ({ key: `c${index}`, label }));
	const ticket = cellsAsColumnNames("=E2/F2", columns);
	assert.equal(ticket.expression, "=[Net sales]/[Transactions]");
	assert.deepEqual(ticket.changed.map((cell) => cell.reference), ["E2", "F2"]);
	assert.equal(cellsAsColumnNames("=$E$7*2", columns).expression, "=[Net sales]*2", "fixed references too");
	assert.equal(cellsAsColumnNames("=e2 & \"E2\"", columns).expression, "=[Net sales] & \"E2\"", "not inside text");
	assert.equal(cellsAsColumnNames("=LOG10([Net sales])+[Q1]", columns).expression, "=LOG10([Net sales])+[Q1]", "not functions or names in brackets");
	assert.equal(cellsAsColumnNames("=SUM(E2:E9)", columns).expression, "=SUM(E2:E9)", "ranges are left as written");
	assert.equal(cellsAsColumnNames("=Z2+1E2", columns).expression, "=Z2+1E2", "a letter past the last column, and numbers, are left");
	assert.deepEqual(cellsAsColumnNames("=[Net sales]*1.1", columns).changed, []);
});

test("another sheet's letters follow its columns, and are not this sheet's", async () => {
	const { columnLettersOf, mapColumnLetters, relabelSheetColumns, sheetColumnLettersOf } = await import("./formula-columns.js");
	assert.deepEqual(columnLettersOf("=SUM('Worksheet 1'!E:E)+B2"), ["B"], "only this sheet's letters");
	assert.deepEqual(sheetColumnLettersOf("=SUMIFS(Targets!C:C, Targets!A:A, A2)+'Q4 pack'!B2:C9"), { targets: ["C", "A"], "q4 pack": ["B", "C"] });
	assert.equal(mapColumnLetters("=Targets!C2:D9+C2", (letters) => `${letters}x`), "=Targets!C2:D9+Cx2", "this sheet's change leaves another sheet's letters");
	const sheets = { "worksheet 1": ["order_id", "business_date", "region", "restaurant", "net_sales"] };
	const keysFor = (sheet) => sheets[sheet] || null;
	const bound = relabelSheetColumns({ expression: "=SUM('Worksheet 1'!E:E)" }, keysFor);
	assert.deepEqual(bound.sheetColumns, { "worksheet 1": { E: "net_sales" } });
	sheets["worksheet 1"] = sheets["worksheet 1"].slice(1);
	const hidden = relabelSheetColumns(bound, keysFor);
	assert.equal(hidden.expression, "=SUM('Worksheet 1'!D:D)", "Order ID hidden: Net sales is D now");
	sheets["worksheet 1"] = ["order_id", ...sheets["worksheet 1"]];
	assert.equal(relabelSheetColumns(hidden, keysFor).expression, "=SUM('Worksheet 1'!E:E)", "shown again: back to E");
	sheets["worksheet 1"] = ["order_id", "region"];
	const gone = relabelSheetColumns(hidden, keysFor);
	assert.equal(gone.sheetMissing, true, "Net sales not shown: #REF!, not another column's total");
	assert.equal(gone.expression, "=SUM('Worksheet 1'!D:D)", "left as written until it is shown again");
	assert.equal(relabelSheetColumns({ expression: "=Unknown!B2" }, keysFor).sheetColumns, undefined, "a sheet not known yet is bound later");
});
