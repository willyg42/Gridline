const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregateKey, buildPivotMatrix, buildTimeSeries, periodText, sortRowNodes, timeItem } = require("./pivot-model.js");

test("builds a row hierarchy and bounded pivot matrix with totals", () => {
	const measures = [{ function: "count", column: "" }, { function: "sum", column: "sales" }];
	const countKey = aggregateKey(measures[0]);
	const sumKey = aggregateKey(measures[1]);
	const result = {
		leaf: { rows: [
			{ region: "Central", market: "A", status: "Open", [countKey]: 2, [sumKey]: 20 },
			{ region: "Central", market: "A", status: "Closed", [countKey]: 1, [sumKey]: 8 },
		] },
		rowTotals: { rows: [{ region: "Central", market: "A", [countKey]: 3, [sumKey]: 28 }] },
		columnTotals: { rows: [{ status: "Open", [countKey]: 2, [sumKey]: 20 }, { status: "Closed", [countKey]: 1, [sumKey]: 8 }] },
		grandTotal: { rows: [{ [countKey]: 3, [sumKey]: 28 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["region", "market"], columns: ["status"], measures });
	assert.equal(matrix.rows[0].label, "Central");
	assert.equal(matrix.rows[0].children[0].label, "A");
	assert.equal(matrix.columns.length, 2);
	const rowKey = matrix.rows[0].children[0].key;
	assert.equal(matrix.cells.get(`${rowKey}\u001f${matrix.columns[0].key}`)[sumKey], 20);
	assert.equal(matrix.rowTotals.get(rowKey)[countKey], 3);
	assert.equal(matrix.grandTotal[sumKey], 28);
});

test("preserves server-ranked row totals and column totals when no leaf cells match", () => {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const result = {
		leaf: { rows: [] },
		rowTotals: { rows: [{ region: "West", [key]: 30 }, { region: "Central", [key]: 20 }] },
		columnTotals: { rows: [{ status: "Open", [key]: 50 }] },
		grandTotal: { rows: [{ [key]: 50 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["region"], columns: ["status"], measures: [measure] });
	assert.deepEqual(matrix.rows.map((row) => row.label), ["West", "Central"]);
	assert.equal(matrix.columns[0].label, "Open");
});

test("a pivot with only rows has one column of totals, and one with only columns has one row of totals", () => {
	const measure = { function: "count", column: "" };
	const key = "__aggregate__count__rows";
	const rowsOnly = buildPivotMatrix({
		leaf: { rows: [{ region: "East", [key]: 5 }, { region: "West", [key]: 7 }] },
		rowTotals: { rows: [{ region: "East", [key]: 5 }, { region: "West", [key]: 7 }] },
		columnTotals: { rows: [{ [key]: 12 }] }, grandTotal: { rows: [{ [key]: 12 }] },
	}, { rows: ["region"], columns: [], measures: [measure] });
	assert.deepEqual(rowsOnly.rows.map((row) => row.label), ["East", "West"]);
	assert.equal(rowsOnly.columns.length, 1);
	assert.equal(rowsOnly.columns[0].label, "Total");
	assert.equal(rowsOnly.grandTotal[key], 12);
	const columnsOnly = buildPivotMatrix({
		leaf: { rows: [{ status: "Strong", [key]: 7 }, { status: "Watch", [key]: 3 }] },
		rowTotals: { rows: [{ [key]: 10 }] },
		columnTotals: { rows: [{ status: "Strong", [key]: 7 }, { status: "Watch", [key]: 3 }] }, grandTotal: { rows: [{ [key]: 10 }] },
	}, { rows: [], columns: ["status"], measures: [measure] });
	assert.equal(columnsOnly.rows.length, 1);
	assert.equal(columnsOnly.rows[0].label, "Total");
	assert.deepEqual(columnsOnly.columns.map((column) => column.label), ["Strong", "Watch"]);
	assert.equal(columnsOnly.cells.get(`[]\u001f["Strong"]`)[key], 7);
	assert.equal(columnsOnly.rowTotals.get("[]")[key], 10);
});

test("outer rows roll up their children, except averages and truncated results", () => {
	const measures = [{ function: "sum", column: "sales" }, { function: "max", column: "sales" }, { function: "average", column: "sales" }, { function: "count", column: "" }];
	const [sum, max, average, count] = measures.map(aggregateKey);
	const rowTotals = { rows: [
		{ region: "East", market: "A", [sum]: 10, [max]: 6, [average]: 5, [count]: 2 },
		{ region: "East", market: "B", [sum]: 30, [max]: 20, [average]: 15, [count]: 2 },
		{ region: "West", market: "C", [sum]: 7, [max]: 7, [average]: 7, [count]: 1 },
	] };
	const result = { leaf: { rows: [], truncated: false }, rowTotals, columnTotals: { rows: [] }, grandTotal: { rows: [] } };
	const matrix = buildPivotMatrix(result, { rows: ["region", "market"], columns: [], measures });
	const east = matrix.rows[0];
	assert.deepEqual(matrix.parentTotals.get(east.key), { [sum]: 40, [max]: 20, [count]: 4 }, "no average, which cannot be rebuilt");
	assert.equal(matrix.parentTotals.get(matrix.rows[1].key)[sum], 7);
	assert.equal(matrix.parentTotals.has(east.children[0].key), false, "leaf rows use their own totals");
	const cut = buildPivotMatrix({ ...result, leaf: { rows: [], truncated: true } }, { rows: ["region", "market"], columns: [], measures });
	assert.equal(cut.parentTotals.size, 0, "a cut-short result would add up wrong");
});

test("outer rows take the warehouse's subtotals, even when the result was cut short", () => {
	const measures = [{ function: "count", column: "" }, { function: "average", column: "sales" }];
	const [count, average] = measures.map(aggregateKey);
	const result = {
		leaf: { rows: [{ region: "East", market: "A", status: "Open", [count]: 2, [average]: 5 }], truncated: true },
		rowTotals: { rows: [{ region: "East", market: "A", [count]: 2, [average]: 5 }], truncated: true },
		columnTotals: { rows: [{ status: "Open", [count]: 9 }] },
		grandTotal: { rows: [{ [count]: 9 }] },
		levelTotals: [{
			depth: 1,
			rows: { rows: [{ region: "East", [count]: 9, [average]: 6.5 }] },
			cells: { rows: [{ region: "East", status: "Open", [count]: 9, [average]: 6.5 }] },
		}],
	};
	const matrix = buildPivotMatrix(result, { rows: ["region", "market"], columns: ["status"], measures });
	const east = matrix.rows[0];
	const totals = matrix.parentTotals.get(east.key);
	assert.deepEqual([totals[count], totals[average]], [9, 6.5], "the whole region, average included");
	assert.equal(matrix.parentCells.get(`${east.key}\u001f${matrix.columns[0].key}`)[count], 9);
	const missing = buildPivotMatrix({ ...result, levelTotals: [{ ...result.levelTotals[0], rows: { rows: [], truncated: true } }] }, { rows: ["region", "market"], columns: ["status"], measures });
	assert.deepEqual(missing.parentTotals.get(east.key), {}, "a region the warehouse did not send back is left blank, not added up from part of it");
});

test("a value can be shown as a share of the grand, row or column total", () => {
	const { showAsFraction } = require("./pivot-model.js");
	const totals = { grand: 200, row: 50, column: 100 };
	assert.equal(showAsFraction("percentOfGrand", 20, totals), 0.1);
	assert.equal(showAsFraction("percentOfRow", 25, totals), 0.5);
	assert.equal(showAsFraction("percentOfColumn", 25, totals), 0.25);
	assert.equal(showAsFraction("percentOfParentRow", 25, { parentRow: 50 }), 0.5);
	assert.equal(showAsFraction("percentOfParentColumn", 25, {}), null);
	assert.equal(showAsFraction("percentOfRow", 5, { ...totals, row: 0 }), null, "no share of a zero total");
	assert.equal(showAsFraction("percentOfGrand", 5, {}), null, "no share without a total");
	assert.equal(showAsFraction("normal", 5, totals), null);
});

test("rows sort by label at every level, with Blank last, or keep the server order", () => {
	const { sortRowNodes } = require("./pivot-model.js");
	const node = (label, children = []) => ({ key: label, label, children });
	const tree = [node("b", [node("y"), node("x")]), node("Blank"), node("a"), node("10"), node("9")];
	assert.deepEqual(sortRowNodes(tree, "asc").map((n) => n.label), ["9", "10", "a", "b", "Blank"]);
	assert.deepEqual(sortRowNodes(tree, "desc").map((n) => n.label), ["b", "a", "10", "9", "Blank"]);
	assert.deepEqual(sortRowNodes(tree, "asc").find((n) => n.label === "b").children.map((n) => n.label), ["x", "y"]);
	assert.equal(sortRowNodes(tree, ""), tree);
	assert.equal(tree[0].label, "b", "the input is left alone");
});

test("variance compares a value with a base and says whether the change is good", () => {
	const { varianceOf } = require("./pivot-model.js");
	assert.deepEqual(varianceOf("diffFromValue", 120, 100), { amount: 20, favourable: true, flagged: false });
	assert.deepEqual(varianceOf("diffFromValue", 80, 100), { amount: -20, favourable: false, flagged: false });
	// Two totals to the cent differ by an amount to the cent, as the file writes it.
	assert.equal(varianceOf("diffFromValue", 504600702385.4, 504999999999.9999).amount, -399297614.6);
	assert.equal(varianceOf("diffFromValue", 0.3, 0.1).amount, 0.2);
	assert.equal(varianceOf("diffFromValue", 1e-20, 0).amount, 1e-20, "a tiny value keeps its digits");
	// Within the on-plan band either way: neither favourable nor not.
	assert.deepEqual(varianceOf("percentOfValue", 99.5, 100, { tolerance: 1 }), { amount: 0.995, ratio: true, favourable: null, onPlan: true, flagged: false });
	assert.equal(varianceOf("diffFromValue", 101, 100, { tolerance: 1 }).favourable, null, "exactly at the edge is on plan");
	assert.equal(varianceOf("diffFromValue", 102, 100, { tolerance: 1 }).favourable, true, "past the band it is marked");
	assert.equal(varianceOf("diffFromValue", 102, 100, { tolerance: 0 }).onPlan, undefined, "no band, no on plan");
	assert.deepEqual(varianceOf("diffFromValue", 80, 100, { direction: "lower" }), { amount: -20, favourable: true, flagged: false }, "a cost that falls is favourable");
	assert.deepEqual(varianceOf("diffFromValue", 120, 100, { direction: "lower" }), { amount: 20, favourable: false, flagged: false });
	assert.deepEqual(varianceOf("percentDiffFromValue", 110, 100), { amount: 0.1, favourable: true, flagged: false });
	assert.equal(varianceOf("percentDiffFromValue", -90, -100).amount, 0.1, "the size of the base, not its sign, scales a percentage");
	assert.equal(varianceOf("diffFromValue", 100, 100).favourable, null, "no change is neither good nor bad");
	assert.equal(varianceOf("percentDiffFromValue", 5, 0), null, "a percentage of zero is undefined");
	assert.deepEqual(varianceOf("diffFromValue", 5, 0), { amount: 5, favourable: true, flagged: false });
	for (const blank of [null, undefined, ""]) {
		assert.equal(varianceOf("diffFromValue", blank, 1), null);
		assert.equal(varianceOf("diffFromValue", 1, blank), null);
	}
	assert.equal(varianceOf("diffFromValue", "abc", 1), null);
});

test("a change at or over the threshold is flagged", () => {
	const { varianceOf } = require("./pivot-model.js");
	assert.equal(varianceOf("diffFromValue", 111, 100, { flagAbove: 10 }).flagged, true);
	assert.equal(varianceOf("diffFromValue", 110, 100, { flagAbove: 10 }).flagged, true, "exactly at the threshold counts");
	assert.equal(varianceOf("diffFromValue", 105, 100, { flagAbove: 10 }).flagged, false);
	assert.equal(varianceOf("diffFromValue", 89, 100, { flagAbove: 10 }).flagged, true, "a fall counts the same as a rise");
	assert.equal(varianceOf("diffFromValue", 5, 0, { flagAbove: 10 }).flagged, true, "a change from zero is flagged");
	assert.equal(varianceOf("diffFromValue", 0, 0, { flagAbove: 10 }).flagged, false);
	assert.equal(varianceOf("diffFromValue", 500, 100).flagged, false, "no threshold, no flag");
});

test("a value limited to some rows has its own key, the same one the server makes", () => {
	const plain = { function: "sum", column: "net_sales" };
	assert.equal(aggregateKey(plain), "__aggregate__sum__net_sales");
	assert.equal(aggregateKey({ ...plain, when: { column: "status", operator: "equals", value: "Open" } }), "__aggregate__sum__net_sales__if__status__equals__Open");
	assert.equal(aggregateKey({ function: "count", column: "", when: { column: "net_sales", operator: "between", value: "1", valueTo: "9" } }), "__aggregate__count__rows__if__net_sales__between__1__9");
	assert.equal(aggregateKey({ function: "count", column: "", when: { column: "status", operator: "is_blank", value: "ignored" } }), "__aggregate__count__rows__if__status__is_blank");
	assert.equal(aggregateKey({ function: "count", column: "", when: { column: "business_date", operator: "last_month", value: "ignored" } }), "__aggregate__count__rows__if__business_date__last_month", "a span from today takes no value, as on the server");
});

// monthly builds a pivot of two regions by month with a sum, rows grouped as given.
function monthlyPivot(months, field = "date@month", { fiscalStart = 1 } = {}) {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const leaf = [];
	for (const region of ["East", "West"]) {
		for (const [label, value] of months) leaf.push({ region, [field]: label, [key]: value * (region === "East" ? 1 : 10) });
	}
	const result = { leaf: { rows: leaf }, rowTotals: { rows: leaf.map(({ region, [field]: label, [key]: value }) => ({ region, [field]: label, [key]: value })) }, columnTotals: { rows: [] }, grandTotal: { rows: [{ [key]: 0 }] } };
	const matrix = buildPivotMatrix(result, { rows: ["region", field], columns: [], measures: [measure] });
	return { matrix, key, series: buildTimeSeries(matrix, fiscalStart) };
}
const leavesOf = (nodes) => nodes.flatMap((node) => (node.children.length ? leavesOf(node.children) : [node]));

test("places a period on the month line", () => {
	assert.deepEqual(timeItem("d@month", "2026-04-01", 1), { unit: "month", start: 2026 * 12 + 3, span: 1, yearStart: 2026 * 12, quarterStart: 2026 * 12 + 3, lastYear: 12, twelveMonths: 12 });
	assert.equal(timeItem("d@month", "2026-04-01", 4).yearStart, 2026 * 12 + 3, "a fiscal year starting in April");
	assert.equal(timeItem("d@month", "2026-03-01", 4).yearStart, 2025 * 12 + 3);
	assert.deepEqual(timeItem("d@fq4", "FY2027 Q1", 4), { unit: "month", start: 2026 * 12 + 3, span: 3, yearStart: 2026 * 12 + 3, quarterStart: 2026 * 12 + 3, lastYear: 12, twelveMonths: 12 });
	assert.equal(timeItem("d@fp4", "FY2027 P12", 4).start, 2027 * 12 + 2);
	assert.equal(timeItem("d@fy1", "FY2026", 1).span, 12);
	assert.equal(timeItem("d@fq4", "FY2027", 4), null, "the label must fit the grouping");
	assert.equal(timeItem("d", "2026-04-01", 1), null);
});

test("year to date adds the periods of the year up to this one, for each region", () => {
	const months = [["2025-11-01", 1], ["2025-12-01", 2], ["2026-01-01", 3], ["2026-02-01", 4], ["2026-03-01", 5]];
	const { matrix, key, series } = monthlyPivot(months);
	assert.equal(series.axis, "rows");
	const column = matrix.columns[0];
	const leaves = leavesOf(matrix.rows);
	const east = leaves.filter((node) => node.path[0].value === "East");
	const ytd = east.map((node) => series.compute("yearToDate", node, column, key));
	// 2025 starts before the pivot does (November), so its year to date is not complete.
	assert.match(ytd[0].reason, /does not reach back/);
	assert.match(ytd[1].reason, /does not reach back/);
	assert.deepEqual(ytd.slice(2).map((entry) => entry.value), [3, 7, 12]);
	const west = leaves.filter((node) => node.path[0].value === "West");
	assert.deepEqual(west.slice(2).map((node) => series.compute("yearToDate", node, column, key).value), [30, 70, 120], "each region runs on its own");
	assert.match(series.compute("yearToDate", matrix.rows[0], column, key).reason, /subtotals/);
});

test("year to date follows a fiscal year that starts in April", () => {
	const months = [["2026-03-01", 1], ["2026-04-01", 2], ["2026-05-01", 3], ["2026-06-01", 4]];
	const { matrix, key, series } = monthlyPivot(months, "date@month", { fiscalStart: 4 });
	const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
	const values = east.map((node) => series.compute("yearToDate", node, matrix.columns[0], key));
	assert.match(values[0].reason, /does not reach back/, "March is the end of the year before, which the pivot does not show from its start");
	assert.deepEqual(values.slice(1).map((entry) => entry.value), [2, 5, 9], "April starts the fiscal year");
});

test("quarter to date and trailing twelve months", () => {
	const months = Array.from({ length: 15 }, (_, index) => [`${2025 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`, index + 1]);
	const { matrix, key, series } = monthlyPivot(months);
	const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
	const column = matrix.columns[0];
	const qtd = east.map((node) => series.compute("quarterToDate", node, column, key).value);
	assert.deepEqual(qtd.slice(0, 6), [1, 3, 6, 4, 9, 15], "January to March of 2025, then April to June");
	const ttm = east.map((node) => series.compute("trailingTwelveMonths", node, column, key));
	assert.match(ttm[10].reason, /less than twelve months/);
	assert.equal(ttm[11].value, 78, "months 1 to 12");
	assert.equal(ttm[12].value, 90, "months 2 to 13");
	assert.equal(ttm[14].value, (4 + 15) * 12 / 2, "months 4 to 15");
});

test("the same period a year earlier, and the change from it", () => {
	const months = Array.from({ length: 14 }, (_, index) => [`${2025 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`, (index + 1) * 100]);
	const { matrix, key, series } = monthlyPivot(months);
	const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
	const column = matrix.columns[0];
	assert.match(series.compute("priorYear", east[3], column, key).reason, /go back a year/);
	assert.equal(series.compute("priorYear", east[12], column, key).value, 100);
	const change = series.compute("percentDiffFromPriorYear", east[13], column, key);
	assert.deepEqual([change.value, change.base, change.drew.map((line) => line.path.at(-1).value)], [1400, 200, ["2025-02-01"]]);
});

test("a running total adds every period up to this one; a moving average is the mean of the last few", () => {
	const months = [["2025-11-01", 1], ["2025-12-01", 2], ["2026-01-01", 3], ["2026-02-01", 6]];
	const { matrix, key, series } = monthlyPivot(months);
	const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
	const column = matrix.columns[0];
	assert.deepEqual(east.map((node) => series.compute("runningTotal", node, column, key).value), [1, 3, 6, 12], "across the year end");
	const moving = east.map((node) => series.compute("movingAverage3", node, column, key));
	assert.match(moving[1].reason, /fewer than 3 periods/);
	assert.deepEqual(moving.slice(2).map((entry) => entry.value), [2, 11 / 3]);
	const west = leavesOf(matrix.rows).filter((node) => node.path[0].value === "West");
	assert.deepEqual(west.map((node) => series.compute("runningTotal", node, column, key).value), [10, 30, 60, 120], "each region runs on its own");
	// A moving average of an average works; a running total of one does not.
	const average = aggregateKey({ function: "average", column: "sales" });
	assert.equal(series.compute("movingAverage3", east[2], column, average).reason, "No values in these periods", "this pivot has no averages to move over");
	assert.match(series.compute("runningTotal", east[2], column, average).reason, /Sum or Count/);
});

test("running totals need sums or counts, and a time field", () => {
	const { matrix, series } = monthlyPivot([["2025-01-01", 1], ["2025-02-01", 2]]);
	const average = aggregateKey({ function: "average", column: "sales" });
	assert.match(series.compute("yearToDate", leavesOf(matrix.rows)[0], matrix.columns[0], average).reason, /Sum or Count/);
	const plain = monthlyPivot([["a", 1]], "status").series;
	assert.equal(plain.axis, null);
	assert.match(plain.problem, /date field grouped by/);
	const fiscal = monthlyPivot([["FY2026 Q1", 1], ["FY2026 Q2", 2]], "date@fq1");
	assert.equal(fiscal.series.axis, "rows");
});

test("a ratio and a balance across dates have the server's keys and are not rolled up", () => {
	const ratio = { function: "ratio", column: "sales", denominator: "orders", when: { column: "status", operator: "equals", value: "Open" } };
	const closing = { function: "sum", column: "balance", timeRule: "last", timeColumn: "day" };
	assert.equal(aggregateKey(ratio), "__aggregate__ratio__sales__per__orders__if__status__equals__Open");
	assert.equal(aggregateKey(closing), "__aggregate__sum__balance__over__last__day");
	assert.notEqual(aggregateKey(closing), aggregateKey({ function: "sum", column: "balance" }));
});

test("grouped dates read as periods, and still sort by date", () => {
	const { buildPivotMatrix, periodText, sortRowNodes } = require("./pivot-model.js");
	assert.equal(periodText("2025-10-01", "business_date@month"), "Oct 2025");
	assert.equal(periodText("2025-10-01", "business_date@quarter"), "Q4 2025");
	assert.equal(periodText("2026-01-01", "business_date@year"), "2026");
	assert.equal(periodText("2025-10-27", "business_date@week"), "Week of Oct 27, 2025");
	assert.equal(periodText("2025-10-27", "business_date"), null, "a day keeps its date");
	assert.equal(periodText("FY2026 Q1", "business_date@fq4"), null, "fiscal periods are already named");
	const result = { leaf: { rows: [
		{ "business_date@month": "2026-04-01", __aggregate__count__rows: 1 },
		{ "business_date@month": "2025-10-01", __aggregate__count__rows: 2 },
	] } };
	const matrix = buildPivotMatrix(result, { rows: ["business_date@month"], columns: [], measures: [{ function: "count", column: "" }] });
	assert.deepEqual(sortRowNodes(matrix.rows, "asc").map((node) => node.label), ["Oct 2025", "Apr 2026"]);
	const byColumn = buildPivotMatrix({ leaf: { rows: [{ region: "West", "business_date@quarter": "2025-10-01", __aggregate__count__rows: 3 }] } }, { rows: ["region"], columns: ["business_date@quarter"], measures: [{ function: "count", column: "" }] });
	assert.equal(byColumn.columns[0].label, "Q4 2025");
});

test("with months across the columns, the grand total and subtotal rows run and average their own totals", () => {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const months = [["2026-01-01", 10], ["2026-02-01", 20], ["2026-03-01", 30]];
	const leaf = [];
	for (const [region, market, scale] of [["East", "A", 1], ["East", "B", 2], ["West", "C", 10]]) {
		for (const [month, value] of months) leaf.push({ region, market, "date@month": month, [key]: value * scale });
	}
	const sum = (rows) => rows.reduce((total, row) => total + row[key], 0);
	const result = {
		leaf: { rows: leaf },
		rowTotals: { rows: [] },
		columnTotals: { rows: months.map(([month]) => ({ "date@month": month, [key]: sum(leaf.filter((row) => row["date@month"] === month)) })) },
		grandTotal: { rows: [{ [key]: sum(leaf) }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["region", "market"], columns: ["date@month"], measures: [measure] });
	const series = buildTimeSeries(matrix, 1);
	assert.equal(series.axis, "columns");
	const march = matrix.columns[2];
	// Each month's total is 13 times the East A figure: 130, 260, 390.
	assert.equal(series.compute("movingAverage3", null, march, key).value, 260, "the grand total row's three-month average");
	assert.equal(series.compute("runningTotal", null, march, key).value, 780);
	const east = matrix.rows[0];
	assert.equal(series.compute("runningTotal", east, march, key).value, 180, "East's subtotal runs too: 30 + 60 + 90");
	assert.equal(series.compute("movingAverage3", null, matrix.columns[1], key).reason, "The pivot has fewer than 3 periods up to this one");
});

test("places a day or a week on the day line, a year back being 52 weeks", () => {
	const day = (text) => Date.parse(`${text}T00:00:00Z`) / 86400000;
	assert.deepEqual(timeItem("d@week", "2026-05-04", 1), { unit: "day", start: day("2026-05-04"), span: 7, yearStart: day("2026-01-01"), quarterStart: day("2026-04-01"), lastYear: 364, twelveMonths: 364 });
	assert.equal(timeItem("d@day", "2026-05-04T00:00:00Z", 1).span, 1, "a time on the day is ignored");
	assert.equal(timeItem("d@day", "2026-03-15", 4).yearStart, day("2025-04-01"), "a fiscal year starting in April");
	assert.equal(timeItem("d@day", "2026-03-15", 4).quarterStart, day("2026-01-01"));
});

test("monthly dates grouped by day are compared with the same date last year", () => {
	// The first of each month for 24 months from Jan 2025, month n reading n.
	const months = Array.from({ length: 24 }, (_, index) => [new Date(Date.UTC(2025, index, 1)).toISOString().slice(0, 10), index + 1]);
	for (const dimension of ["month@day"]) {
		const { matrix, key, series } = monthlyPivot(months, dimension);
		const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
		const at = (kind, index) => series.compute(kind, east[index], matrix.columns[0], key);
		assert.match(at("priorYear", 11).reason, /go back a year/, `${dimension}: Dec 2025 has no year before it`);
		assert.equal(at("priorYear", 21).value, 10, `${dimension}: 1 Oct 2026 against 1 Oct 2025`);
		assert.equal(at("percentDiffFromPriorYear", 21).base, 10);
	}
	assert.equal(timeItem("d@day", "2028-02-29", 1).sameDateLastYear, Date.UTC(2027, 1, 28) / 86400000, "29 February a year on is 28 February");
});

test("a 4- or 13-week moving average, a running total and last year's week, along weeks", () => {
	// Sixty weeks from Monday 5 Jan 2026, week n selling n.
	const weeks = Array.from({ length: 60 }, (_, index) => [new Date(Date.UTC(2026, 0, 5 + index * 7)).toISOString().slice(0, 10), index + 1]);
	const { matrix, key, series } = monthlyPivot(weeks, "date@week");
	assert.equal(series.axis, "rows");
	const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
	const column = matrix.columns[0];
	const at = (kind, index) => series.compute(kind, east[index], column, key);
	assert.match(at("movingAverage4", 2).reason, /fewer than 4 periods/);
	assert.equal(at("movingAverage4", 3).value, (1 + 2 + 3 + 4) / 4);
	assert.equal(at("movingAverage13", 12).value, 7, "weeks 1 to 13 average 7");
	assert.equal(at("runningTotal", 3).value, 10);
	assert.match(at("priorYear", 51).reason, /go back a year/, "week 52 has no week 52 weeks before it");
	assert.equal(at("priorYear", 52).value, 1, "the same week a year on is compared with week 1");
	assert.equal(at("percentDiffFromPriorYear", 52).base, 1);
	assert.equal(at("yearToDate", 0).value, 1, "the first week of 2026 starts on the 5th but still counts from the year's start");
	assert.equal(at("yearToDate", 51).value, (52 * 53) / 2 - 0, "every 2026 week up to week 52");
	assert.equal(at("yearToDate", 52).value, 53, "2027's first week starts its year again");
});

// dailyByFlag builds days down the rows and a flag across the columns, with
// leaf cells stopping after `readDays` days when the pivot was cut short.
function dailyByFlag(days, readDays = days.length) {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const field = "date@day";
	const leaf = [];
	days.forEach(([label, ok, over], index) => {
		if (index >= readDays) return;
		leaf.push({ [field]: label, flag: "OK", [key]: ok }, { [field]: label, flag: "Over", [key]: over });
	});
	const rowTotals = days.map(([label, ok, over]) => ({ [field]: label, [key]: ok + over }));
	const result = { leaf: { rows: leaf, truncated: readDays < days.length }, rowTotals: { rows: rowTotals }, columnTotals: { rows: [{ flag: "OK" }, { flag: "Over" }] }, grandTotal: { rows: [{}] } };
	const matrix = buildPivotMatrix(result, { rows: [field], columns: ["flag"], measures: [{ ...measure, showAs: "movingAverage3" }] });
	return { matrix, key, series: buildTimeSeries(matrix, 1), measure: matrix.measures[0] };
}

test("the Total column of periods down the rows has its own moving average, from each row's total", () => {
	const days = [["2026-07-01", 1, 10], ["2026-07-02", 2, 20], ["2026-07-03", 3, 30], ["2026-07-04", 4, 40]];
	const { matrix, key, series, measure } = dailyByFlag(days);
	const rows = leavesOf(matrix.rows);
	const total = series.rowTotalColumn;
	assert.equal(series.compute("movingAverage3", rows[2], total, key).value, (11 + 22 + 33) / 3);
	assert.equal(series.compute("movingAverage3", rows[3], total, key).value, (22 + 33 + 44) / 3);
	assert.match(series.compute("movingAverage3", rows[1], total, key).reason, /fewer than 3 periods/);
	assert.equal(matrix.shownRowTotal(measure, rows[3].key), (22 + 33 + 44) / 3, "the model's row total agrees with the grid");
	assert.equal(series.compute("runningTotal", rows[3], total, key).value, 110);
});

test("past the cell limit, a moving average over periods that were not read is not given as zero", () => {
	const days = [["2026-07-01", 1, 10], ["2026-07-02", 2, 20], ["2026-07-03", 3, 30], ["2026-07-04", 4, 40], ["2026-07-05", 5, 50]];
	const { matrix, key, series } = dailyByFlag(days, 3);
	assert.equal(matrix.cutShort, true);
	const rows = leavesOf(matrix.rows);
	const ok = matrix.columns.find((column) => column.label.includes("OK"));
	assert.equal(series.compute("movingAverage3", rows[2], ok, key).value, 2, "the read periods still average");
	for (const index of [3, 4]) {
		const shown = series.compute("movingAverage3", rows[index], ok, key);
		assert.equal(shown.value, undefined, `day ${index + 1} has no average`);
		assert.match(shown.reason, /cell limit/);
	}
	assert.match(series.compute("runningTotal", rows[4], ok, key).reason, /cell limit/, "nor a running total");
	assert.equal(series.compute("movingAverage3", rows[4], series.rowTotalColumn, key).value, (33 + 44 + 55) / 3, "the row totals were all read, so the Total column has its average");
	// A pivot that was not cut short treats a missing period as one with no rows.
	const whole = dailyByFlag(days.filter((_, index) => index !== 3));
	const wholeRows = leavesOf(whole.matrix.rows);
	assert.equal(whole.matrix.cutShort, false);
	assert.equal(whole.series.compute("movingAverage3", wholeRows[3], whole.matrix.columns.find((column) => column.label.includes("OK")), whole.key).value, (3 + 0 + 5) / 3);
});

test("a value from another table is keyed apart from the same summary of this table", () => {
	const own = aggregateKey({ function: "sum", column: "net_sales" });
	const other = aggregateKey({ function: "sum", column: "net_sales", from: "DEMO.PUBLIC.SALES_TARGETS" });
	assert.equal(other, `__from__${own}`);
});

test("a value worked out along the time field names the other periods it drew on", () => {
	const months = [["2026-01-01", 1], ["2026-02-01", 2], ["2026-03-01", 3], ["2026-04-01", 4]];
	const { matrix, key, series } = monthlyPivot(months);
	const column = matrix.columns[0];
	const east = leavesOf(matrix.rows).filter((node) => node.path[0].value === "East");
	const drewOn = (kind, node) => (series.compute(kind, node, column, key).drew || []).map((line) => line.path.at(-1).value);
	assert.deepEqual(drewOn("movingAverage3", east[3]), ["2026-02-01", "2026-03-01"], "the two months before, not April itself");
	assert.deepEqual(drewOn("yearToDate", east[2]), ["2026-01-01", "2026-02-01"]);
	assert.deepEqual(drewOn("runningTotal", east[0]), [], "the first month draws on nothing else");
	const year = monthlyPivot(Array.from({ length: 14 }, (_, index) => [`${2025 + Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}-01`, index + 1]));
	const yearEast = leavesOf(year.matrix.rows).filter((node) => node.path[0].value === "East");
	assert.deepEqual((year.series.compute("diffFromPriorYear", yearEast[12], year.matrix.columns[0], year.key).drew || []).map((line) => line.path.at(-1).value), ["2025-01-01"], "the same month last year");
});

test("rows ranked by a value shown as a % difference are ordered by what it shows, within each group", () => {
	const { sortRowNodesByValue } = require("./pivot-model.js");
	const leaf = (key, value) => ({ key, label: key, children: [], value });
	const rows = [
		{ key: "East", label: "East", children: [leaf("E-Jan", -0.038), leaf("E-Feb", 0.042), leaf("E-Mar", -0.02)] },
		{ key: "West", label: "West", children: [leaf("W-Jan", null), leaf("W-Feb", 0.01), leaf("W-Mar", -0.5)] },
	];
	const sorted = sortRowNodesByValue(rows, (node) => (node.children.length ? null : node.value), "desc");
	assert.deepEqual(sorted.map((node) => node.key), ["East", "West"], "groups with no value of their own keep their order");
	assert.deepEqual(sorted[0].children.map((node) => node.key), ["E-Feb", "E-Mar", "E-Jan"], "largest % difference first");
	assert.deepEqual(sorted[1].children.map((node) => node.key), ["W-Feb", "W-Mar", "W-Jan"], "a blank comes last");
	assert.deepEqual(sortRowNodesByValue(rows, (node) => node.value ?? 0, "asc")[0].children.map((node) => node.key), ["E-Jan", "E-Mar", "E-Feb"]);
	assert.deepEqual(sortRowNodesByValue(rows, (node) => node.value, "asc")[1].children.map((node) => node.key), ["W-Mar", "W-Feb", "W-Jan"], "and last the other way too");
	assert.equal(sortRowNodesByValue(rows, () => 1, ""), rows);
});

test("% of another value is the value as a share of the other, marked as a variance is", () => {
	const { varianceOf, varianceKinds } = require("./pivot-model.js");
	assert.ok(varianceKinds.includes("percentOfValue"));
	const attainment = varianceOf("percentOfValue", 925, 1000);
	assert.equal(attainment.amount, 0.925);
	assert.equal(attainment.ratio, true);
	assert.equal(attainment.favourable, false, "below target is unfavourable");
	assert.equal(varianceOf("percentOfValue", 1100, 1000, { flagAbove: 5 }).flagged, true, "flagged by how far it is from the other value");
	assert.equal(varianceOf("percentOfValue", 10, 0), null, "no share of zero");
	assert.equal(varianceOf("percentOfValue", 1000, 1000).favourable, null);
});

test("an outer row's shown total is worked out from its subtotal, so regions sort by attainment", () => {
	const { sortRowNodesByValue } = require("./pivot-model.js");
	const sales = { function: "sum", column: "sales" };
	const target = { function: "sum", column: "target" };
	const [s, t] = [aggregateKey(sales), aggregateKey(target)];
	const attainment = { ...sales, showAs: "percentOfValue", compareTo: t };
	const line = (region, month, sold, aim) => ({ region, month, [s]: sold, [t]: aim });
	// West sells more (200 against 210, 95%); East less (110 against 100, 110%).
	const rows = [line("West", "Jan", 100, 100), line("West", "Feb", 100, 110), line("East", "Jan", 50, 50), line("East", "Feb", 60, 50)];
	const matrix = buildPivotMatrix({ leaf: { rows }, rowTotals: { rows } }, { rows: ["region", "month"], columns: [], measures: [sales, target, attainment] });
	const west = matrix.rows.find((node) => node.value === "West") || matrix.rows[0];
	assert.ok(Math.abs(matrix.shownRowTotal(attainment, west.key) - 200 / 210) < 1e-9, "West's subtotal against its target");
	const ordered = sortRowNodesByValue(matrix.rows, (node) => matrix.shownRowTotal(attainment, node.key), "asc");
	assert.deepEqual(ordered.map((node) => node.children[0].path?.[0]?.value ?? node.value), ["West", "East"], "lowest attainment first, not most sales");
	assert.deepEqual(ordered[0].children.map((node) => node.path?.at(-1)?.value ?? node.value), ["Feb", "Jan"], "and the months within it");
});

test("a value shown as a rank counts among its row's siblings, ties sharing a rank", () => {
	const { rankOf } = require("./pivot-model.js");
	assert.deepEqual([30, 20, 20, 10].map((value) => rankOf("rankLargest", value, [30, 20, 20, 10])), [1, 2, 2, 4]);
	assert.deepEqual([30, 20, 10].map((value) => rankOf("rankSmallest", value, [30, 20, 10, null])), [3, 2, 1], "blanks are not ranked");
	assert.equal(rankOf("rankLargest", null, [1, 2]), null);
	const measure = { function: "sum", column: "pay", showAs: "rankLargest" };
	const key = aggregateKey(measure);
	const result = {
		leaf: { rows: [
			{ dept: "Ops", person: "Ann", status: "FT", [key]: 50 },
			{ dept: "Ops", person: "Bo", status: "FT", [key]: 70 },
			{ dept: "Sales", person: "Cy", status: "FT", [key]: 60 },
			{ dept: "Sales", person: "Di", status: "FT", [key]: 40 },
		] },
		rowTotals: { rows: [
			{ dept: "Ops", person: "Ann", [key]: 50 }, { dept: "Ops", person: "Bo", [key]: 70 },
			{ dept: "Sales", person: "Cy", [key]: 60 }, { dept: "Sales", person: "Di", [key]: 40 },
		] },
		columnTotals: { rows: [{ status: "FT", [key]: 220 }] },
		grandTotal: { rows: [{ [key]: 220 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["dept", "person"], columns: ["status"], measures: [measure] });
	const column = matrix.columns[0].key;
	const people = matrix.rows.flatMap((dept) => dept.children.map((person) => [person.label, matrix.shownValue(measure, person.key, column), matrix.shownRowTotal(measure, person.key)]));
	assert.deepEqual(people, [["Ann", 2, 2], ["Bo", 1, 1], ["Cy", 1, 1], ["Di", 2, 2]], "each person is ranked within their department");
	assert.deepEqual(matrix.rows.map((dept) => [dept.label, matrix.shownRowTotal(measure, dept.key)]), [["Ops", 1], ["Sales", 2]], "the departments are ranked among themselves by their totals");
	assert.equal(matrix.shownAsPercent(measure), false);
});

test("a rank across all groups counts every row at its level, whatever its group", () => {
	const { rankOf } = require("./pivot-model.js");
	assert.equal(rankOf("rankSmallestAll", 10, [30, 10, 20]), 1);
	for (const showAs of ["rankLargestAll", "rankSmallestAll"]) {
		const measure = { function: "sum", column: "pay", showAs };
		const key = aggregateKey(measure);
		const rows = [["Ops", "Ann", 50], ["Ops", "Bo", 70], ["Sales", "Cy", 60], ["Sales", "Di", 40]];
		const result = {
			leaf: { rows: rows.map(([dept, person, pay]) => ({ dept, person, status: "FT", [key]: pay })) },
			rowTotals: { rows: rows.map(([dept, person, pay]) => ({ dept, person, [key]: pay })) },
			columnTotals: { rows: [{ status: "FT", [key]: 220 }] },
			grandTotal: { rows: [{ [key]: 220 }] },
		};
		const matrix = buildPivotMatrix(result, { rows: ["dept", "person"], columns: ["status"], measures: [measure] });
		const column = matrix.columns[0].key;
		const people = matrix.rows.flatMap((dept) => dept.children.map((person) => [person.label, matrix.shownValue(measure, person.key, column), matrix.shownRowTotal(measure, person.key)]));
		const expected = showAs === "rankLargestAll" ? [["Ann", 3, 3], ["Bo", 1, 1], ["Cy", 2, 2], ["Di", 4, 4]] : [["Ann", 2, 2], ["Bo", 4, 4], ["Cy", 3, 3], ["Di", 1, 1]];
		assert.deepEqual(people, expected, `${showAs}: the four people are ranked together`);
		assert.equal(matrix.shownAsPercent(measure), false);
	}
});

// scale (round 26): past the cell limit, cells that were not read showed –
// like cells with no rows. The matrix tells them apart.
test("a pivot cut short tells cells not read from cells with no rows", () => {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const result = {
		leaf: { truncated: true, rows: [
			{ store: "A", month: "Jan", [key]: 1 },
			{ store: "A", month: "Mar", [key]: 1 },
			{ store: "B", month: "Jan", [key]: 1 },
		] },
		rowTotals: { rows: ["A", "B", "C"].map((store) => ({ store, [key]: 5 })) },
		columnTotals: { rows: ["Jan", "Feb", "Mar"].map((month) => ({ month, [key]: 5 })) },
		grandTotal: { rows: [{ [key]: 15 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["store"], columns: ["month"], measures: [measure] });
	const row = (store) => matrix.rows.find((node) => node.label === store).key;
	const column = (month) => matrix.columns.find((item) => item.label === month).key;
	assert.equal(matrix.unread(row("A"), column("Feb")), false, "a gap in a row read in full has no rows");
	assert.equal(matrix.unread(row("A"), column("Jan")), false, "a cell read was read");
	assert.equal(matrix.unread(row("B"), column("Feb")), true, "the last row read stopped after its first month");
	assert.equal(matrix.unread(row("C"), column("Jan")), true, "a row after the cut was not read");
	const whole = buildPivotMatrix({ ...result, leaf: { ...result.leaf, truncated: false } }, { rows: ["store"], columns: ["month"], measures: [measure] });
	assert.equal(whole.unread(row("C"), column("Jan")), false, "a pivot read in full has only empty cells");
});

// marketing (round 27): weekdays down the rows read Friday, Monday, Saturday.
test("days of the week and months of the year are named, in calendar order", () => {
	const measure = { function: "count", column: "" };
	const key = aggregateKey(measure);
	const result = {
		leaf: { rows: ["01", "02", "10"].map((month) => ({ "d@monthofyear": month, "d@year": "2026-01-01", [key]: 1 })) },
		rowTotals: { rows: [] }, columnTotals: { rows: [] }, grandTotal: { rows: [{ [key]: 3 }] },
	};
	const matrix = buildPivotMatrix(result, { rows: ["d@monthofyear"], columns: ["d@year"], measures: [measure] });
	assert.deepEqual(matrix.rows.map((node) => node.label), ["January", "February", "October"]);
	assert.deepEqual(sortRowNodes(matrix.rows, "desc").map((node) => node.label), ["October", "February", "January"], "Z to A is the calendar backwards");
	assert.equal(periodText("7", "d@weekday"), "Sunday");
	assert.equal(periodText("8", "d@weekday"), null);
	const days = buildPivotMatrix({ leaf: { rows: [{ "d@weekday": "1", [key]: 1 }, { "d@weekday": "2", [key]: 2 }] } }, { rows: ["d@weekday"], columns: [], measures: [measure] });
	const series = buildTimeSeries(days);
	assert.equal(series.axis, null, "Tuesday has no Tuesday of last year");
	assert.ok(series.problem);
	assert.equal(timeItem("d@weekday", "1"), null);
});

// scale (round 27): Southwest and West were left out of a pivot at its cell
// limit with no word, though the grand total included them.
test("a pivot cut short names the outer groups no row came back for", () => {
	const measure = { function: "sum", column: "sales" };
	const key = aggregateKey(measure);
	const rows = [{ region: "East", store: "A", [key]: 1 }];
	const result = {
		leaf: { truncated: true, rows }, rowTotals: { truncated: true, rows }, columnTotals: { rows: [] }, grandTotal: { rows: [{ [key]: 9 }] },
		levelTotals: [{ depth: 1, rows: { rows: ["East", "South", null].map((region) => ({ region, [key]: 3 })) } }],
	};
	const config = { rows: ["region", "store"], columns: [], measures: [measure] };
	assert.deepEqual(buildPivotMatrix(result, config).missingGroups, ["South", "Blank"]);
	assert.deepEqual(buildPivotMatrix({ ...result, leaf: { rows } }, config).missingGroups, [], "a pivot read in full leaves none out");
	assert.deepEqual(buildPivotMatrix(result, { ...config, rowRule: { limit: 1 } }).missingGroups, [], "a Top N leaves groups out on purpose");
	assert.deepEqual(buildPivotMatrix({ ...result, levelTotals: [] }, config).missingGroups, []);
});

test("a week is compared with the week before in any order, and other rows with the row above", () => {
	const { previousRows, ruleLeavesOut } = require("./pivot-model.js");
	const nodes = (dimension, ...values) => values.map((value) => ({ key: String(value), sortLabel: value ?? "Blank", path: [{ dimension, value }], children: [] }));
	const pairs = (rows, options) => Object.fromEntries([...previousRows(rows, options)].map(([key, before]) => [key, before.key]));
	const weeks = nodes("day@week", "2026-09-14", "2026-09-28", "2026-09-07", null);
	assert.deepEqual(pairs(weeks), { "2026-09-14": "2026-09-07", "2026-09-28": "2026-09-14" });
	assert.deepEqual(pairs(weeks, { gaps: true }), { "2026-09-14": "2026-09-07" }, "a week a Top N left out is not jumped over");
	assert.equal(pairs([weeks[1]], { among: weeks })["2026-09-28"], "2026-09-14", "one hidden in the browser is still known");
	assert.deepEqual(pairs(nodes("day@fq7", "FY2026 Q1", "FY2025 Q4"), { gaps: true }), { "FY2026 Q1": "FY2025 Q4" });
	assert.deepEqual(pairs(nodes("day@monthofyear", 10, 9, 11)), { 10: "9", 11: "10" });
	assert.deepEqual(pairs(nodes("region", "West", "East")), { East: "West" });
	assert.equal(ruleLeavesOut({ limit: 5 }, ["region", "day@week"]), true);
	assert.equal(ruleLeavesOut({ limit: 5, field: "region" }, ["region", "day@week"]), false, "whole regions are kept or left out");
	assert.equal(ruleLeavesOut({ direction: "desc", limit: 0, operator: "" }, ["day@week"]), false, "a sort leaves nothing out");
});

test("subtotals under a Top N say which rows they cover, and a compared value covers the same", () => {
	const measures = [{ function: "sum", column: "sales" }, { function: "sum", column: "target" }];
	const [sales, target] = measures.map(aggregateKey);
	const rows = ["region", "store"];
	const result = {
		leaf: { rows: [], truncated: false }, columnTotals: { rows: [] }, grandTotal: { rows: [] },
		rowTotals: { rows: [{ region: "East", store: "A", [sales]: 30, [target]: 20 }, { region: "East", store: "B", [sales]: 10, [target]: 15 }] },
		// What the compared table says of the whole region.
		levelTotals: [{ depth: 1, rows: { rows: [{ region: "East", [target]: 900, manager: "Ana" }] } }],
	};
	const build = (rowRule, more = {}) => buildPivotMatrix({ ...result, ...more }, { rows, columns: [], measures, rowRule });
	const top = build({ limit: 2, field: "store" });
	assert.equal(top.subtotalCovers(0), "shown");
	assert.equal(top.subtotalCovers(1), "", "the ranked rows themselves are whole");
	assert.deepEqual(top.parentTotals.get(top.rows[0].key), { [sales]: 40, [target]: 35, manager: "Ana" }, "a value only the group has is kept");
	assert.equal(build({ operator: "greater_than", value: 1 }).subtotalCovers(0), "shown", "a value filter of whole rows too");
	assert.equal(build({ limit: 2, field: "region" }).subtotalCovers(0), "", "whole regions are kept");
	assert.equal(build({ direction: "desc" }).subtotalCovers(0), "", "a sort leaves nothing out");
	const here = build({ limit: 2, field: "store" }, { rankedHere: true });
	assert.equal(here.subtotalCovers(0), "all", "ranked in the browser, the group's own subtotal came with it");
	assert.equal(here.parentTotals.get(here.rows[0].key)[target], 900);
});

test("an average over a group a Top N cuts is the group's own over every row, and marked so", () => {
	const measures = [{ function: "sum", column: "sales" }, { function: "average", column: "labor" }];
	const [sales, labor] = measures.map(aggregateKey);
	const result = {
		leaf: { rows: [], truncated: false }, columnTotals: { rows: [] }, grandTotal: { rows: [] },
		rowTotals: { rows: [{ region: "East", store: "A", [sales]: 30, [labor]: 20 }, { region: "East", store: "B", [sales]: 10, [labor]: 30 }] },
		levelTotals: [{ depth: 1, rows: { rows: [{ region: "East", [sales]: 90, [labor]: 26 }] } }],
	};
	const matrix = buildPivotMatrix(result, { rows: ["region", "store"], columns: [], measures, rowRule: { limit: 2, field: "store" } });
	const [east] = matrix.rows;
	assert.deepEqual(matrix.parentTotals.get(east.key), { [sales]: 40 });
	assert.deepEqual(matrix.allRows.get(east.key), { [labor]: 26 });
});

test("bands sort by label as numbers, those below zero first", () => {
	const node = (value) => ({ label: `band ${value}`, sortLabel: String(value), children: [] });
	const tree = [node(10000), node(-5000), { label: "Blank", sortLabel: "Blank", children: [] }, node(0), node(-10000)];
	assert.deepEqual(sortRowNodes(tree, "asc").map((n) => n.sortLabel), ["-10000", "-5000", "0", "10000", "Blank"]);
	assert.deepEqual(sortRowNodes(tree, "desc").map((n) => n.sortLabel), ["10000", "0", "-5000", "-10000", "Blank"]);
});
