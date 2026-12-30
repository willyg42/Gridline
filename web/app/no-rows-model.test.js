import test from "node:test";
import assert from "node:assert/strict";
import { dateFilterColumn, emptyPivotText, noRowsView, readNoData } from "./no-rows-model.js";

test("an empty result lists the search and each filter that narrowed it", () => {
	const view = noRowsView({ search: "zz", filters: [{ column: "region", operator: "equals", value: "Mars" }], columns: [{ key: "region", label: "Region", type: "text" }] });
	assert.equal(view.title, "No rows match");
	assert.equal(view.detail, "No rows meet the search and filter. Remove one, or clear them all.");
	assert.deepEqual(view.items.map((item) => item.kind), ["search", "filter"]);
	assert.equal(view.items[0].text, "Search: “zz”");
	assert.match(view.items[1].text, /Region/);
	assert.equal(view.items[1].index, 0);
	assert.equal(view.canClear, true);
});

// firstrun (round 34): "Remove one, or clear them all" stood over one filter.
test("one filter is not talked about as several", () => {
	const view = noRowsView({ filters: [{ column: "a", operator: "is_blank" }] });
	assert.equal(view.detail, "No rows meet the filter. Remove the filter to see rows.");
	assert.deepEqual([view.canClear, view.clearLabel], [true, "Clear filter"]);
	assert.equal(noRowsView({ search: "zz" }).clearLabel, "Clear search");
	assert.equal(noRowsView({ search: "zz", filters: [{ column: "a", operator: "is_blank" }] }).clearLabel, "Clear all");
});

test("several filters are counted, and a table with nothing narrowing it is just empty", () => {
	const filters = [{ column: "a", operator: "is_blank" }, { column: "b", operator: "is_blank" }];
	assert.equal(noRowsView({ filters }).detail, "No rows meet the 2 filters. Remove one, or clear them all.");
	assert.deepEqual(noRowsView({}), { title: "This table has no rows", detail: "Snowflake returned no rows for this table.", items: [], canClear: false });
});

// supply (round 23): a pivot of last week, after the data ends, showed only a
// total line of dashes.
test("an empty pivot says which filters keep no rows and where the data ends", () => {
	const columns = [{ key: "business_date", label: "Business date", type: "date" }];
	const text = emptyPivotText({ filters: [{ column: "business_date", operator: "last_week" }], columns, latest: "2026-10-27" });
	assert.match(text, /^There is no data at all for Business date .+\. The data ends Oct 27, 2026\.$/);
	assert.equal(emptyPivotText({}), "No rows to summarize.");
	assert.equal(emptyPivotText({ search: "zz" }), "No rows match the search “zz”.");
	assert.match(emptyPivotText({ search: "zz", filters: [{ column: "business_date", operator: "last_week" }], columns }), /^No rows match the search “zz” and the filter: Business date Last calendar week/);
});

// supply (round 25): a value filter that kept no row was blamed on the data's end.
test("an empty pivot names the value filter that kept no row", () => {
	const text = emptyPivotText({ valueFilter: "Var % less than -10%", latest: "2026-10-27" });
	assert.equal(text, "No rows have Var % less than -10%, the pivot's value filter. Change it in Pivot settings to see rows.");
});

// supply (round 27): last week had no data at all, yet the -2% filter was blamed.
test("a value filter is not blamed when its period has no data", () => {
	const columns = [{ key: "business_date", label: "Business date", type: "date" }, { key: "region", label: "Region", type: "text" }];
	const lastWeek = { column: "business_date", operator: "last_week" };
	const rule = { columns, latest: "2026-10-27", valueFilter: "Var % less than -2%", noData: true };
	assert.match(emptyPivotText({ ...rule, filters: [lastWeek] }), /^There is no data at all for Business date Last calendar week \(.+\)\. The data ends Oct 27, 2026\. The value filter \(Var % less than -2%\) had nothing to check\.$/);
	assert.match(emptyPivotText({ ...rule, filters: [lastWeek, { column: "region", operator: "equals", value: "West" }] }), /^No rows match the filters: /);
	assert.match(emptyPivotText({ ...rule, filters: [lastWeek], noData: false }), /^No rows have Var % less than -2%/);
});

test("whether the filters keep any data is read from the grand total", () => {
	const result = (grandTotal) => ({ grandTotal });
	assert.equal(readNoData(result({ spans: [{ column: "d", first: "", last: "" }], rows: [] })), true);
	assert.equal(readNoData(result({ spans: [{ column: "d", first: "2026-01-01", last: "2026-01-07" }], rows: [] })), false);
	const columns = [{ key: "n" }];
	assert.equal(readNoData(result({ columns, measures: [{ function: "count" }], rows: [{ n: 0 }] })), true);
	assert.equal(readNoData(result({ columns, measures: [{ function: "sum" }], rows: [{ n: 0 }] })), false, "a sum of 0 is data");
	assert.equal(readNoData(result({ columns, measures: [{ function: "sum" }], rows: [{ n: null }] })), true);
	assert.equal(readNoData(null), false);
});

// firstrun (round 29): Last month on the grid said only that no rows match.
test("a date filter with no rows says where the data ends, when it is known", () => {
	const columns = [{ key: "day", label: "Day", type: "date" }, { key: "region", label: "Region", type: "text" }];
	const filters = [{ column: "region", operator: "equals", value: "West" }, { column: "day", operator: "last_month" }];
	assert.equal(dateFilterColumn(filters, columns), "day");
	assert.match(noRowsView({ filters, columns, latest: "2026-10-27" }).detail, /The data ends Oct 27, 2026\. Remove one/);
	assert.doesNotMatch(noRowsView({ filters, columns }).detail, /data ends/);
	assert.doesNotMatch(noRowsView({ filters: filters.slice(0, 1), columns, latest: "2026-10-27" }).detail, /data ends/, "no date is to blame");
});
