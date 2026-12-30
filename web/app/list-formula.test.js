import assert from "node:assert/strict";
import test from "node:test";
import { loadBrowserModules } from "./test-env.js";

const [{ isListFormula, listPlan, listSpan }] = await loadBrowserModules(["./list-formula.js"]);

const types = { A: "text", B: "text", C: "currency", D: "date" };
const cells = { F1: 1000, G1: "West", G2: "" };
const scalar = (text) => (text in cells ? cells[text] : text.startsWith("\"") ? text.slice(1, -1) : text === "DATE(2026,9,1)" ? "2026-09-01" : Number(text));
const plan = (formula, more = {}) => listPlan(formula, { scalar, typeOf: (sheet, letters) => types[letters] || "", ...more });
const why = (formula) => {
	try {
		plan(formula);
	} catch (error) {
		return error.reason?.summary || error.message;
	}
	return "";
};

test("only a whole formula that starts with a list function is a list", () => {
	assert.ok(isListFormula("=unique('Orders'!A:A)"));
	assert.ok(isListFormula("= TAKE(SORT(Orders!A:A), 3)"));
	assert.ok(!isListFormula("=COUNTA(UNIQUE(A:A))"));
	assert.ok(!isListFormula("UNIQUE"));
});

test("unique rows are listed in order, and sorts, takes and chosen columns are read", () => {
	const unique = plan("=SORT(UNIQUE('Orders'!B:B))");
	assert.deepEqual(unique, { sheet: "Orders", columns: ["B"], unique: true, groups: [], sorts: [{ column: "B", direction: "asc" }], take: null, ifEmpty: undefined });
	assert.deepEqual(plan("=UNIQUE(Orders!A:B)").sorts.map((sort) => sort.column), ["A", "B"]);
	const top = plan("=TAKE(SORT(Orders!A:C, 3, -1), 10)");
	assert.deepEqual([top.columns, top.sorts, top.take, top.unique], [["A", "B", "C"], [{ column: "C", direction: "desc" }], 10, false]);
	assert.deepEqual(plan("=CHOOSECOLS(Orders!A:E, 1, -1)").columns, ["A", "E"]);
	assert.deepEqual(plan("=SORTBY(Orders!A:A, Orders!C:C, -1, Orders!B:B)").sorts, [{ column: "C", direction: "desc" }, { column: "B", direction: "asc" }]);
	assert.deepEqual(plan("=SORT(Orders!A:B, , -1)").sorts, [{ column: "A", direction: "desc" }]);
});

test("conditions become filters: * is both, + either, by the column's kind", () => {
	assert.deepEqual(plan("=FILTER(Orders!A:A, Orders!C:C>F1)").groups, [[{ column: "C", operator: "greater_than", value: "1000" }]]);
	assert.deepEqual(plan("=FILTER(Orders!A:A, (Orders!B:B=G1)*(Orders!D:D>=DATE(2026,9,1)))").groups.map((group) => group.map((filter) => filter.operator)), [["equals"], ["on_or_after"]]);
	assert.deepEqual(plan("=FILTER(Orders!A:A, (Orders!B:B=\"a\")+(Orders!B:B=\"b\"))").groups, [[{ column: "B", operator: "equals", value: "a" }, { column: "B", operator: "equals", value: "b" }]]);
	// (a*b)+c is (a or c) and (b or c).
	assert.deepEqual(plan("=FILTER(Orders!A:A, (Orders!A:A=\"a\")*(Orders!B:B=\"b\")+(Orders!B:B=\"c\"))").groups.map((group) => group.map((filter) => filter.value)), [["a", "c"], ["b", "c"]]);
	assert.deepEqual(plan("=FILTER(Orders!A:A, Orders!B:B<>G2, \"none\")").groups, [[{ column: "B", operator: "is_not_blank", value: "" }]]);
	assert.equal(plan("=FILTER(Orders!A:A, Orders!B:B<>G2, \"none\")").ifEmpty, "none");
	assert.equal(plan("=SORT(UNIQUE(FILTER(Orders!B:B, Orders!C:C<=5)))").groups[0][0].operator, "less_than_or_equal");
});

test("what a list cannot do is said", () => {
	assert.match(why("=UNIQUE(A2:A9)"), /whole columns/);
	assert.match(why("=SORT(Orders!A:A)&\"x\""), /whole formula/);
	assert.match(why("=UNIQUE(SUM(Orders!C:C))"), /whole formula/);
	assert.match(why("=FILTER(Orders!A:A, Other!C:C>1)"), /two worksheets/);
	assert.match(why("=FILTER(Orders!A:A, Orders!B:B>1)"), /text column/);
	assert.match(why("=FILTER(Orders!A:A, Orders!C:C=\"ten\")"), /not a number/);
	assert.match(why("=FILTER(SORT(Orders!A:A), Orders!C:C>1)"), /put FILTER inside/);
	assert.match(why("=SORT(TAKE(Orders!A:A, 3))"), /sort first/);
	assert.match(why("=TAKE(Orders!A:A, -3)"), /first rows only/);
	assert.match(why("=SORT(Orders!A:B, 3)"), /column 3 of a list of 2/);
	assert.match(why("=SORT(UNIQUE(Orders!A:A), 1, 2)"), /1 \(smallest first\)/);
	assert.match(why("=SORTBY(UNIQUE(Orders!A:A), Orders!C:C)"), /not in the list/);
	assert.match(why("=UNIQUE(Orders!A:Z)"), /20 at most/);
});

test("the columns kept of a list of several stay, whatever its letters say", () => {
	assert.deepEqual(listSpan("=SORT(FILTER('My orders'!A:C, 'My orders'!D:D>1))"), { sheet: "My orders", letters: ["A", "B", "C"] });
	assert.equal(listSpan("=UNIQUE(Orders!A:A)"), null);
	assert.deepEqual(plan("=UNIQUE(Orders!A:B)", { span: ["order", "region", "net"] }).columns, ["order", "region", "net"]);
});
