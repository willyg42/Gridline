import test from "node:test";
import assert from "node:assert/strict";
import { absoluteReference, defineName, findName, nameProblem, normalizeNames, parseNamedReference, removeName } from "./defined-names.js";
import formula from "../formula-engine.js";

test("a name is a word that cannot be read as a cell, TRUE or FALSE, and is not taken", () => {
	assert.equal(nameProblem("Sales", []), "");
	assert.equal(nameProblem("_net_2024", []), "");
	assert.match(nameProblem("", []), /Type a name/);
	assert.match(nameProblem("Net sales", []), /letters, digits and underscores/);
	assert.match(nameProblem("2024", []), /starts with a letter/);
	assert.match(nameProblem("Sales2024", []), /cell reference/);
	assert.match(nameProblem("AB12", []), /cell reference/);
	assert.match(nameProblem("true", []), /can’t be a name/);
	assert.match(nameProblem("SALES", [{ name: "Sales", reference: "$F:$F" }]), /“Sales” is already a name/);
	assert.equal(nameProblem("SALES", [{ name: "Sales", reference: "$F:$F" }], "Sales"), "", "renaming may keep its own spelling");
});

test("names refer to cells, ranges and whole columns, kept absolute", () => {
	assert.deepEqual(parseNamedReference("f2:F500"), { kind: "cells", startColumn: 5, endColumn: 5, startRow: 2, endRow: 500 });
	assert.deepEqual(parseNamedReference("=$H$9:$F$2"), { kind: "cells", startColumn: 5, endColumn: 7, startRow: 2, endRow: 9 });
	assert.deepEqual(parseNamedReference("$F:D"), { kind: "columns", startColumn: 3, endColumn: 5, startRow: null, endRow: null });
	assert.equal(parseNamedReference("Sales"), null);
	assert.equal(parseNamedReference("F0"), null);
	assert.equal(absoluteReference(parseNamedReference("f2:f1248395172")), "$F$2:$F$1248395172");
	assert.equal(absoluteReference(parseNamedReference("AA7")), "$AA$7");
	assert.equal(absoluteReference(parseNamedReference("d:f")), "$D:$F");
});

test("defining a name adds it in order, moves one spelled the same, and renames", () => {
	let names = defineName([], "West", "c2:c9");
	names = defineName(names, "Sales", "F:F");
	assert.deepEqual(names, [{ name: "Sales", reference: "$F:$F" }, { name: "West", reference: "$C$2:$C$9" }]);
	names = defineName(names, "west", "C2:C20");
	assert.deepEqual(findName(names, "WEST"), { name: "west", reference: "$C$2:$C$20" });
	assert.equal(names.length, 2);
	names = defineName(names, "Region", "$C$2:$C$20", "west");
	assert.deepEqual(names.map((entry) => entry.name), ["Region", "Sales"]);
	assert.throws(() => defineName(names, "Sales", "C2", "Region"), /already a name/);
	assert.throws(() => defineName(names, "Total", "everything"), /refers to a cell, range or columns/);
	assert.deepEqual(removeName(names, "SALES").map((entry) => entry.name), ["Region"]);
});

test("a saved workbook keeps only well-formed names, the first of a spelling", () => {
	assert.deepEqual(normalizeNames([
		{ name: "Sales", reference: "f:f" }, { name: "sales", reference: "G:G" }, { name: "A1", reference: "B2" },
		{ name: "Bad", reference: "nowhere" }, null, "Sales",
	]), [{ name: "Sales", reference: "$F:$F" }]);
	assert.deepEqual(normalizeNames(undefined), []);
});

test("formulas read a name as the cells it stands for", () => {
	const cells = { A1: 2, A2: 3, A3: 5 };
	const names = { TOTALS: "$A$1:$A$3", FIRST: "$A$1", SALES: "A:A" };
	const resolvers = {
		name: (name) => names[name.toUpperCase()] || null,
		reference: (reference) => cells[reference.replaceAll("$", "")],
		range: (start, end) => ["A1", "A2", "A3"].filter((key) => key >= start.replaceAll("$", "") && key <= end.replaceAll("$", "")).map((key) => cells[key]),
		columns: () => ({ totals: { numbers: 3, sum: 10, minimum: 2, maximum: 5 } }),
	};
	assert.equal(formula.evaluateFormulaExpression("=SUM(Totals)", resolvers), 10);
	assert.equal(formula.evaluateFormulaExpression("=first*10", resolvers), 20);
	assert.equal(formula.evaluateFormulaExpression("=MAX(Sales)", resolvers), 5);
	assert.equal(formula.evaluateFormulaExpression("=IF(TRUE, FIRST, 0)", resolvers), 2);
	assert.equal(formula.evaluateFormulaExpression("=SUM(Missing)", resolvers), "#NAME?");
	assert.equal(formula.evaluateFormulaExpression("=Missing", {}), "#NAME?");
});

test("the five aggregates hand a range to the rows resolver, which may total it elsewhere", () => {
	const asked = [];
	const resolvers = {
		range: () => [1, 2],
		rows: (start, end) => { asked.push(`${start}:${end}`); return { totals: { numbers: 4999999, sum: 99, minimum: 1, maximum: 9 } }; },
	};
	assert.equal(formula.evaluateFormulaExpression("=SUM(F2:F5000000)", resolvers), 99);
	assert.equal(formula.evaluateFormulaExpression("=COUNT(F2:F5000000)", resolvers), 4999999);
	assert.deepEqual(asked, ["F2:F5000000", "F2:F5000000"]);
	assert.equal(formula.evaluateFormulaExpression("=CONCAT(F2:F3)", resolvers), "12", "other functions read the cells");
});

test("renaming a name changes it in formulas, but not in quotes, calls or longer words", async () => {
	const { renameInFormula } = await import("./defined-names.js");
	assert.equal(renameInFormula('=SUM(txn)+Txn*2&"Txn"&TxnTotal+TXN (1)', "Txn", "Sales"), '=SUM(Sales)+Sales*2&"Txn"&TxnTotal+TXN (1)');
	assert.equal(renameInFormula("=MAX(Txn,$Txn)", "Txn", "Sales"), "=MAX(Sales,$Txn)");
});
