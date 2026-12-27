import test from "node:test";
import assert from "node:assert/strict";
import { loadBrowserModules } from "./test-env.js";

const [{ cellPartials, partialMonths }, { partialSteps }] = await loadBrowserModules(["./cell-partials.js", "./partial-periods.js"]);
const spans = [{ column: "D", first: "2025-10-28", last: "2026-10-27" }];
const node = (key, path) => ({ key, path });
const column = (year) => ({ key: String(year), path: [{ dimension: "D@year", value: `${year}-01-01` }] });
const month = (restaurant, value) => node(`${restaurant}-${value}`, [{ dimension: "R", value: restaurant }, { dimension: "D@monthofyear", value }]);

test("a month beside its year is judged the same whichever row holds it", () => {
	const partialsOf = cellPartials(spans);
	for (const value of [9, 10]) for (const year of [2025, 2026]) {
		const row = month("R1", value);
		assert.deepEqual(partialsOf(row, column(year)), partialSteps([...row.path, ...column(year).path], spans));
	}
	assert.equal(partialsOf(month("R1", 10), column(2026)), partialsOf(month("R2", 10), column(2026)), "worked out once");
});

test("the partial months named in the banner come from every row, drawn or not", () => {
	const partialsOf = cellPartials(spans);
	const row = (restaurant, value, values = true) => ({ node: month(restaurant, value), values });
	const plan = [row("R1", 9), ...Array.from({ length: 300 }, (_, index) => row(`R${index}`, 9)), row("LAST", 10)];
	const months = partialMonths(plan, [column(2025), column(2026)], partialsOf);
	assert.deepEqual(months.map((note) => [note.period, note.covered]), [["month", 4], ["month", 27]]);
	assert.deepEqual(partialMonths([row("R1", 10, false)], [column(2026)], partialsOf), [], "a group that shows no values names none");
});
