import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { byMonth, coverText, cutMonthsRequest, dateCover, probeRequest, shareAnswer, underCover } from "./pivot-blend-cover.js";
import { blendResults, otherKey } from "./pivot-blend-model.js";

// The Go tests read the same fixture, so files share months out as the screen does.
const fixture = JSON.parse(readFileSync(new URL("../../internal/server/testdata/covered_months.json", import.meta.url), "utf8"));
const [year, month, day] = fixture.today.split("-").map(Number);
const today = new Date(year, month - 1, day);
const coverOf = (filters, pivotFilters = [], data = null) => dateCover({ filters, pivotFilters }, "business_date", "month", (key) => key !== "restaurant", today, data);

test("the days a filter covers of a month are those the files count", () => {
	for (const { name, filters, pivotFilters, data, cover: want } of fixture.covers) {
		const cover = coverOf(filters, pivotFilters, data);
		if (!want) {
			assert.equal(cover, null, name);
			continue;
		}
		assert.deepEqual([cover.cut, cover.every, cover.mixed], [want.cut, want.every, want.mixed], name);
		if (!want.mixed) assert.deepEqual(cover.widened, want.widened, name);
		for (const [each, [covered, days]] of Object.entries(want.shares)) assert.deepEqual(cover.share(each), { covered, days }, `${name}, ${each}`);
		assert.equal(coverText(cover, "SALES_TARGETS", { months: want.every ? ["2026-07", "2026-08", "2026-09", "2026-10"] : want.cut }), want.text, name);
	}
});

const sum = "__aggregate__sum__target_sales";
const average = "__aggregate__average__target_sales";
const quarterOf = { "2026-08": "2026-07-01", "2026-09": "2026-07-01", "2026-10": "2026-10-01" };
// partOf is the table read whole for the months the filter touches, by some fields.
const partOf = (fields) => {
	const groups = new Map();
	for (const cell of fixture.cells) {
		if (cell.month === "2026-08-01") continue;
		const row = { region: cell.region, "month@month": cell.month, "month@quarter": quarterOf[cell.month.slice(0, 7)] };
		const key = fields.map((field) => row[field]).join("|");
		if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(fields.map((field) => [field, row[field]])), [sum]: 0, [average]: 1 });
		groups.get(key)[sum] += cell.sum;
	}
	return { columns: [...fields, sum, average].map((key) => ({ key })), rows: [...groups.values()] };
};
const answerOf = (rows, columns) => ({ leaf: partOf([...rows, ...columns]), rowTotals: partOf(rows), columnTotals: partOf(columns), grandTotal: partOf([]) });

test("cut months are shared by days in the cells and in every total", () => {
	const cover = coverOf(fixture.shared.filters);
	const { cells, rows, columns, quarters, grand } = fixture.shared;
	const byMonths = shareAnswer(answerOf(["region"], ["month@month"]), partOf(["region", "month@month"]), cover, { rows: ["region"], columns: ["month@month"] });
	const near = (part, fields, want, what) => {
		assert.equal(part.rows.length, Object.keys(want).length, what);
		for (const row of part.rows) {
			const key = fields.map((field) => (field === "region" ? row[field] : row[field].slice(0, 7))).join(" ");
			assert.ok(Math.abs(row[sum] - want[key]) < 1e-9, `${what} ${key}: ${row[sum]}, want ${want[key]}`);
			assert.equal(row[average], null, `${what} ${key}: an average cannot be shared, so it is blank`);
		}
	};
	near(byMonths.leaf, ["region", "month@month"], cells, "cells");
	near(byMonths.rowTotals, ["region"], rows, "regions");
	near(byMonths.columnTotals, ["month@month"], columns, "months");
	near(byMonths.grandTotal, [], { "": grand }, "grand total");
	assert.deepEqual(byMonths.shared, { months: ["2026-09", "2026-10"], blanks: true, tooMany: false });
	const byQuarters = shareAnswer(answerOf(["month@quarter"], []), partOf(["month@quarter", "month@month"]), cover, { rows: ["month@quarter"], columns: [] });
	near(byQuarters.leaf, ["month@quarter"], quarters, "quarters");
	near(byQuarters.grandTotal, [], { "": grand }, "the quarters' total");
	const unread = shareAnswer(answerOf(["region"], []), null, cover, { rows: ["region"], columns: [] });
	assert.deepEqual([unread.leaf.rows[0][sum], unread.grandTotal.rows[0][sum], unread.shared.tooMany], [null, null, true], "months not read leave blanks, never whole months");
});

test("a week beside a filter's start takes its share of the covered days alone", () => {
	const cover = coverOf([{ column: "business_date", operator: "on_or_after", value: "2026-09-16" }]);
	const sales = "__aggregate__sum__net_sales";
	const part = (rows, key) => ({ columns: [{ key }], rows });
	const result = { rows: ["business_date@week"], columns: [], leaf: part([{ "business_date@week": "2026-09-14", [sales]: 1 }], sales), rowTotals: part([{ "business_date@week": "2026-09-14", [sales]: 1 }], sales), columnTotals: part([{ [sales]: 1 }], sales), grandTotal: part([{ [sales]: 1 }], sales) };
	const other = { leaf: part([{ "month@month": "2026-09-01", [sum]: 300 }], sum), rowTotals: part([{ "month@month": "2026-09-01", [sum]: 300 }], sum), columnTotals: part([{ [sum]: 300 }], sum), grandTotal: part([{ [sum]: 300 }], sum) };
	const blended = blendResults(result, other, [{ field: "business_date@week", other: "month@month", spread: "week" }], 1, { cover });
	assert.ok(Math.abs(blended.leaf.rows[0][otherKey(sum)] - 50) < 1e-9, "16 to 20 September: 5 of 30 days");
});

test("the compared table is read by whole months, and asked whether it is by month", () => {
	const cover = coverOf([{ column: "business_date", operator: "on_or_after", value: "2026-09-15" }]);
	const asked = { source: "T", filters: [{ column: "month", operator: "on_or_after", value: "2026-09-15" }, { column: "region", operator: "equals", value: "West" }], pivotFilters: [{ column: "month", operator: "before", value: "2027-01-01" }], rows: ["region"], columns: ["month@quarter"], measures: [{ function: "sum", column: "target_sales" }], limit: 5 };
	const whole = underCover(asked, cover);
	assert.deepEqual(whole.filters.map(({ column, operator, value }) => [column, operator, value]), [["region", "equals", "West"], ["month", "on_or_after", "2026-09-01"]]);
	assert.equal(whole.pivotFilters, undefined);
	const cut = cutMonthsRequest(whole, cover, 100);
	assert.deepEqual([cut.rows, cut.columns, cut.limit, cut.filters.at(-1).value, cut.filters.at(-1).valueTo], [["region"], ["month@quarter", "month@month"], 100, "2026-09-01", "2026-09-30"]);
	assert.equal(cutMonthsRequest({ ...whole, rows: ["a", "b", "c", "d"], columns: ["e", "f"] }, cover, 100), null, "no room for the month");
	const probe = probeRequest(asked, cover);
	assert.deepEqual([probe.rows, probe.filters[0].value, probe.filters[0].valueTo], [["month@day"], "2025-09-01", "2026-09-30"]);
	assert.equal(byMonth(["2026-08-01", "2026-09-01"]), true);
	assert.equal(byMonth(["2026-09-01", "2026-09-02"]), false, "a table by day is filtered by its days");
	assert.equal(byMonth([]), false);
	assert.equal(byMonth(["2026-04-01", "2026-07-01"]), false, "a quarter's figure is not shared by one month's days");
	assert.equal(byMonth(["2025-01-01", "2026-01-01"]), false);
});

test("beside a table that hides small groups, no part of a month is taken from whole ones", () => {
	const cover = { ...coverOf(fixture.shared.filters), hides: true };
	const byMonths = shareAnswer(answerOf(["region"], ["month@month"]), partOf(["region", "month@month"]), cover, { rows: ["region"], columns: ["month@month"] });
	for (const row of byMonths.leaf.rows) assert.ok(row[sum] > 0, "each month shown is shared by days");
	for (const part of [byMonths.rowTotals, byMonths.grandTotal]) for (const row of part.rows) assert.equal(row[sum], null, "a total over months is blank");
	assert.match(coverText(cover, "SALES_TARGETS", byMonths.shared), /shared by days.*could give a small group away$/);
	const unread = shareAnswer(answerOf(["region"], []), null, cover, { rows: ["region"], columns: [] });
	assert.match(coverText(cover, "SALES_TARGETS", unread.shared), /SALES_TARGETS hides its small groups, so its values are blank/);
});
