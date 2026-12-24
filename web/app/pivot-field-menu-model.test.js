import test from "node:test";
import assert from "node:assert/strict";
import { chartMeasuresAfter, moveMeasure, pivotFieldMenu } from "./pivot-field-menu-model.js";

const draft = () => ({ rows: ["region", "status"], columns: ["date@month"], measures: [{ function: "count", column: "" }, { function: "sum", column: "sales" }] });
const ids = (entries) => entries.map((entry) => entry.id).join();
const find = (entries, id) => entries.find((entry) => entry.id === id);

test("every place a field can be offers the moves dragging can make", () => {
	assert.equal(ids(pivotFieldMenu(draft(), "list", "sales")), "rows,columns,values,filters");
	assert.equal(ids(pivotFieldMenu(draft(), "rows", "region", 0)), "columns,values,filters,up,down,remove");
	assert.equal(ids(pivotFieldMenu(draft(), "columns", "date@month", 0)), "rows,values,filters,up,down,remove");
	assert.equal(ids(pivotFieldMenu(draft(), "values", "", 0)), "up,down,settings,remove");
});

test("a move that cannot be made says why", () => {
	const rows = pivotFieldMenu(draft(), "rows", "region", 0);
	assert.equal(find(rows, "up").reason, "Already first");
	assert.equal(find(rows, "down").disabled, undefined);
	assert.equal(find(pivotFieldMenu(draft(), "list", "region"), "rows").reason, "Already in Rows");
	const full = { ...draft(), rows: ["a", "b", "c", "d"], columns: [] };
	assert.match(find(pivotFieldMenu(full, "list", "e"), "rows").reason, /at most four row fields/);
	assert.match(find(pivotFieldMenu({ ...draft(), measures: Array(8).fill({ function: "count", column: "" }) }, "list", "e"), "values").reason, /at most 8/);
});

test("moving a value keeps the ranking on the value it ranked", () => {
	const ranked = { ...draft(), rowRule: { measureIndex: 1, direction: "desc" } };
	const moved = moveMeasure(ranked, 1, -1);
	assert.deepEqual(moved.measures.map((measure) => measure.function), ["sum", "count"]);
	assert.equal(moved.rowRule.measureIndex, 0);
	assert.equal(moveMeasure(ranked, 0, 1).rowRule.measureIndex, 0);
	assert.equal(moveMeasure(ranked, 0, -1).measures, ranked.measures, "past the end changes nothing");
});

test("charts keep charting the same values when the pivot's values move", () => {
	const [count, sum] = draft().measures;
	const key = (measure) => `${measure.function}:${measure.column}`;
	assert.deepEqual(chartMeasuresAfter({ type: "bar", measureIndex: 1, yMeasureIndex: 0 }, [count, sum], [sum, count], key), { type: "bar", measureIndex: 0, yMeasureIndex: 1 });
	assert.equal(chartMeasuresAfter({ measureIndex: 1, yMeasureIndex: 0 }, [count, sum], [count], key).measureIndex, 1, "a value that went is left for the chart to report");
	const average = { function: "average", column: "net_sales" };
	assert.deepEqual(chartMeasuresAfter({ measureIndex: 0, alsoMeasures: [1, 2] }, [count, sum, average], [average, count], key).alsoMeasures, [0], "the extra values follow, and one that went is dropped");
});
