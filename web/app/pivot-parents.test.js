import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { aggregateKey, buildPivotMatrix } from "./globals.js";
import * as parents from "./pivot-parents.js";
import { shownAsPercentage, showAsOptions } from "./pivot-draft.js";

const fixture = JSON.parse(readFileSync(new URL("../../internal/server/testdata/parent_shares.json", import.meta.url), "utf8"));
const rows = ["region", "status"];
const columns = ["year", "quarter"];
const sum = { function: "sum", column: "amount" };
const average = { function: "average", column: "amount" };
const near = (got, want, what) => assert.ok(typeof got === "number" && Math.abs(got - want) < 1e-12, `${what}: ${got}, want ${want}`);

// grouped is the cells summarized by fields, as the warehouse sends them.
function grouped(cells, fields) {
	const groups = new Map();
	for (const cell of cells) {
		const key = JSON.stringify(fields.map((field) => cell[field]));
		groups.set(key, [...(groups.get(key) || []), cell]);
	}
	return { rows: [...groups.values()].map((each) => {
		const total = each.reduce((all, cell) => all + cell.amount, 0);
		return { ...Object.fromEntries(fields.map((field) => [field, each[0][field]])), [aggregateKey(sum)]: total, [aggregateKey(average)]: total / each.reduce((all, cell) => all + cell.count, 0) };
	}) };
}

const answer = (shown, all, by, across) => ({
	leaf: grouped(shown, [...by, ...across]), rowTotals: grouped(shown, by), columnTotals: grouped(all, across), grandTotal: grouped(all, []),
	levelTotals: by.length > 1 ? [{ depth: 1, rows: grouped(all, by.slice(0, 1)), cells: grouped(all, [by[0], ...across]) }] : [],
});

test("shares of a parent are those the file writes, whatever a Top N leaves out", () => {
	for (const { kept, shown } of fixture.cases) {
		const visible = kept ? fixture.cells.filter((cell) => kept.some(([region, status]) => cell.region === region && cell.status === status)) : fixture.cells;
		const rowRule = kept ? { measureIndex: 0, direction: "desc", limit: 1, field: "status" } : null;
		const measures = ["percentOfParentRow", "percentOfParentColumn"].flatMap((showAs) => [{ ...sum, showAs }, { ...average, showAs }]);
		const pivot = { rows, columns, measures, rowRule };
		const reads = parents.parentRequests({ rows, columns, rowRule }, pivot);
		assert.deepEqual([Boolean(reads.rows), Boolean(reads.columns)], [Boolean(kept), true], "read once more only when needed");
		if (reads.rows) assert.deepEqual([reads.rows.rows, reads.rows.rowRule], [["region"], undefined], "every row of the group");
		assert.deepEqual(reads.columns.columns, ["year"]);
		const result = { ...answer(visible, fixture.cells, rows, columns), parents: { ...(reads.rows ? { rows: answer(fixture.cells, fixture.cells, ["region"], columns) } : {}), columns: answer(visible, fixture.cells, rows, ["year"]) } };
		const matrix = buildPivotMatrix(result, pivot);
		const nodeFor = (labels) => labels.reduce((node, label) => (node ? node.children : matrix.rows).find((each) => each.label === label), null);
		for (const { row, column, values } of shown) {
			const node = nodeFor(row);
			const at = column && matrix.columns.find((each) => each.tuple.join() === column.join());
			for (const [name, want] of Object.entries(values)) {
				const measure = measures.find((each) => name === `${each.function} of parent ${each.showAs === "percentOfParentRow" ? "row" : "column"}`);
				near(at ? matrix.shownValue(measure, node.key, at.key) : matrix.shownRowTotal(measure, node.key), want, `${kept ? "top 1" : "all"} ${row} ${column} ${name}`);
			}
		}
	}
});

test("one column field and no column field need no more reads, and a total is all of itself", () => {
	const measures = [{ ...sum, showAs: "percentOfParentColumn" }];
	assert.deepEqual(parents.parentReads({ rows, columns: ["year"], measures }), { rows: false, columns: false });
	const matrix = buildPivotMatrix(answer(fixture.cells, fixture.cells, ["region"], ["year"]), { rows: ["region"], columns: ["year"], measures });
	const [east] = matrix.rows;
	near(matrix.shownValue(measures[0], east.key, matrix.columns[0].key), 160 / 360, "East in 2025, of all of East");
	assert.equal(matrix.shownRowTotal(measures[0], east.key), 1);
	const plain = buildPivotMatrix(answer(fixture.cells, fixture.cells, ["region"], []), { rows: ["region"], columns: [], measures: [sum] });
	assert.equal(plain.parentsOf(plain.rows[0], null, null), null, "a pivot without one works nothing out");
});

test("a share chosen for a pivot on screen reads it again only when its totals are not there", () => {
	const shown = { rows, columns, measures: [sum] };
	const as = (showAs, more = {}) => ({ ...shown, ...more, measures: [{ ...sum, showAs }] });
	const result = {};
	assert.equal(parents.changesParents(as("percentOfGrand"), shown, result), false);
	assert.equal(parents.changesParents(as("percentOfParentRow"), shown, result), false, "the subtotals are there");
	assert.equal(parents.changesParents(as("percentOfParentColumn"), shown, result), true);
	assert.equal(parents.changesParents(as("percentOfParentColumn"), shown, { parents: { columns: {} } }), false);
	const top = { rowRule: { measureIndex: 0, direction: "desc", limit: 1, field: "status" } };
	assert.equal(parents.changesParents(as("percentOfParentRow", top), { ...shown, ...top }, result), true, "a Top N ranks by it now");
});

test("the settings offer both", () => {
	assert.ok(showAsOptions.some(([kind, label]) => kind === "percentOfParentRow" && label === "% of parent row total"));
	assert.ok(showAsOptions.some(([kind, label]) => kind === "percentOfParentColumn" && label === "% of parent column total"));
	assert.equal(shownAsPercentage({ ...sum, showAs: "percentOfParentRow" }), true);
});

test("beside a table kept to the pivot's own rows, a group is read with every field", () => {
	const measures = [{ ...sum, showAs: "percentOfParentRow" }];
	const rowRule = { measureIndex: 0, direction: "desc", limit: 1, field: "status" };
	const asked = (ownRows) => parents.parentRequests({ rows, columns: [], rowRule, limit: 5000 }, { rows, columns: [], measures, rowRule }, { ownRows }).rows;
	assert.deepEqual([asked(true).rows, asked(true).rowRule, asked(true).limit], [rows, undefined, 25000], "its months say which targets count");
	assert.deepEqual([asked(false).rows, asked(false).limit], [["region"], 5000]);
});
