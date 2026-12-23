const test = require("node:test");
const assert = require("node:assert/strict");
const { applyOverlayChanges, calculateFillTarget, parseTabularText, seriesValue, translateFormula, validateMatrix } = require("./range-editing.js");

test("parses rectangular tabular text with quoted tabs and newlines", () => {
	assert.deepEqual(parseTabularText('A\t"B\tC"\r\n1\t"two\nlines"'), [["A", "B\tC"], ["1", "two\nlines"]]);
});

test("translates relative references while preserving absolute references and strings", () => {
	assert.equal(translateFormula('=SUM(A1:$B2)+C$3+$D$4&"A1"', 2, 1), '=SUM(B3:$B4)+D$3+$D$4&"A1"');
	assert.equal(translateFormula("=A1", 0, 0), "=A1");
	assert.equal(translateFormula("=SUM(F:F)/COUNT($F:G)", 5, 1), "=SUM(G:G)/COUNT($F:H)", "whole columns move sideways only");
	assert.throws(() => translateFormula("=A1", -1, 0), /invalid cell reference/);
});

test("validates bounds and cell budgets atomically", () => {
	assert.deepEqual(validateMatrix([[1, 2], [3, 4]], 1, 1, 3, 3), { rows: 2, columns: 2, cells: 4 });
	assert.throws(() => validateMatrix([[1, 2]], 0, 2, 3, 3), /fit inside/);
	assert.throws(() => validateMatrix([Array(101).fill(1)], 0, 0, 200, 200, 100), /limited/);
});

test("applies and reverses mixed value and formula changes atomically", () => {
	const formulas = { a: "=A1" };
	const values = { b: "old" };
	const changes = [
		{ key: "a", previous: { kind: "formula", value: "=A1" }, next: { kind: "value", value: "new" } },
		{ key: "b", previous: { kind: "value", value: "old" }, next: { kind: "formula", value: "=B2" } },
	];
	applyOverlayChanges(formulas, values, changes, "next");
	assert.deepEqual(formulas, { b: "=B2" });
	assert.deepEqual(values, { a: "new" });
	applyOverlayChanges(formulas, values, changes, "previous");
	assert.deepEqual(formulas, { a: "=A1" });
	assert.deepEqual(values, { b: "old" });
});

test("calculates bounded fill geometry in the dominant drag direction", () => {
	const bounds = { startRow: 2, endRow: 3, startColumn: 1, endColumn: 2 };
	assert.deepEqual(calculateFillTarget(bounds, 6, 4), {
		direction: "down",
		fillBounds: { startRow: 4, endRow: 6, startColumn: 1, endColumn: 2 },
		selectionBounds: { startRow: 2, endRow: 6, startColumn: 1, endColumn: 2 },
	});
	assert.equal(calculateFillTarget(bounds, 3, 2), null);
	assert.equal(calculateFillTarget(bounds, 3, 0).direction, "left");
});

test("extends numeric and ISO date series while rejecting ordinary text", () => {
	assert.equal(seriesValue([10, 15], 4), 30);
	assert.equal(seriesValue([10, 15], -1), 5);
	assert.equal(seriesValue(["2026-11-01", "2026-11-03"], 3), "2026-11-07");
	assert.equal(seriesValue(["2026-02-30", "2026-03-01"], 2), null);
	assert.equal(seriesValue(["East", "West"], 2), null);
	assert.equal(seriesValue([1], 2), null);
});

test("cycleReference steps a reference through A1, $A$1, A$1 and $A1 and back", () => {
	const { cycleReference } = require("./range-editing.js");
	const text = "=SUM(B2:B5)/C1";
	let step = cycleReference(text, 7);
	assert.deepEqual(step, { text: "=SUM($B$2:B5)/C1", start: 5, end: 9 });
	step = cycleReference(step.text, 9);
	assert.equal(step.text, "=SUM(B$2:B5)/C1");
	step = cycleReference(step.text, 8);
	assert.equal(step.text, "=SUM($B2:B5)/C1");
	step = cycleReference(step.text, 6);
	assert.equal(step.text, "=SUM(B2:B5)/C1");
	assert.equal(cycleReference("=SUM(B2:B5)/C1", 12).text, "=SUM(B2:B5)/$C$1", "the caret at the end of a reference counts");
	assert.equal(cycleReference("=SUM(B2:B5)/C1", 10).text, "=SUM(B2:$B$5)/C1", "the second end of a range cycles on its own");
});

test("cycleReference leaves text, function names and other places alone", () => {
	const { cycleReference } = require("./range-editing.js");
	assert.equal(cycleReference('="A1"&B2', 3), null, "inside quotes");
	assert.equal(cycleReference("=LOG10(4)", 6), null, "a function name with digits");
	assert.equal(cycleReference("=1+2", 2), null);
	assert.equal(cycleReference("=B2+1", 0), null, "the caret is not in a reference");
	assert.equal(cycleReference('="A1"&B2', 8).text, '="A1"&$B$2');
});

test("a filled formula moves references on other sheets but keeps the sheets' names", () => {
	assert.equal(translateFormula("=Quotas!B2*2", 1, 0), "=Quotas!B3*2");
	assert.equal(translateFormula("=SUM('Q4 targets'!A1:A3)", 1, 1), "=SUM('Q4 targets'!B2:B4)");
	assert.equal(translateFormula("=Q4!A1+'It''s A1'!$B$2", 2, 0), "=Q4!A3+'It''s A1'!$B$2");
});
