import assert from "node:assert/strict";
import test from "node:test";
import { coversEveryRow, withEveryRow, withoutEveryRow } from "./every-row-model.js";

test("a formula goes into ALLROWS and comes out as it was", () => {
	for (const formula of ['=SUM(E:E)', '=SUMIFS(E:E, C:C, "a) (b") / 2', "='It''s (1)'!A1 + SUM('It''s (1)'!E:E)"]) {
		const wrapped = withEveryRow(formula);
		assert.ok(coversEveryRow(wrapped), wrapped);
		assert.equal(withEveryRow(wrapped), wrapped, "once is enough");
		assert.equal(withoutEveryRow(wrapped), formula);
	}
	for (const part of ["=ALLROWS(SUM(E:E)) / SUM(E:E)", "=ALLROWS(1) + ALLROWS(2)", "=SUM(E:E)", "", null]) assert.equal(coversEveryRow(part), false);
	assert.equal(withoutEveryRow("= allrows ( SUM(E:E) ) "), "=SUM(E:E)");
});
