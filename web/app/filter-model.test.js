import test from "node:test";
import assert from "node:assert/strict";
import {
	hasFixedDates, isRollingDate, relativeDatesNote, rollingProblem, suggestsValues, typedFilter, describeFilter, relativeDateSpan, filterGroupKeys, filterHint, filterNeedsValue, filterOperators, filterUsesRangeInput, groupLogic, groupedFilters,
	hasSameFilter, inputTypeFor, parseFilterNumber, filterValueText, nextFilterGroup, normalizedFilter, operatorLabel, operatorsFor, valueLabelFor,
} from "./filter-model.js";

const values = (type) => operatorsFor(type).map(([value]) => value);

test("each column type offers conditions that fit it", () => {
	for (const type of ["text", "status"]) for (const operator of ["contains", "starts_with", "ends_with", "in_list", "is_blank"]) assert.ok(values(type).includes(operator), `${type} ${operator}`);
	for (const type of ["number", "currency", "percent"]) {
		for (const operator of ["greater_than", "between", "not_between", "in_list", "is_blank"]) assert.ok(values(type).includes(operator), `${type} ${operator}`);
		assert.ok(!values(type).includes("contains"), `${type} has no text conditions`);
	}
	for (const operator of ["after", "on_or_before", "between", "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "year_to_date", "last_n_days"]) assert.ok(values("date").includes(operator), `date ${operator}`);
	assert.ok(!values("date").includes("contains"));
});

test("unknown column types are treated as text", () => {
	assert.equal(operatorsFor("geography"), filterOperators.text);
	assert.equal(operatorsFor(undefined), filterOperators.text);
});

test("every condition has a unique value and a label", () => {
	for (const [type, operators] of Object.entries(filterOperators)) {
		assert.equal(new Set(operators.map(([value]) => value)).size, operators.length, `${type} repeats a condition`);
		for (const [value, label] of operators) assert.ok(value && label, `${type} ${value}`);
	}
});

test("dates read as dates: On and Not on rather than Equals", () => {
	assert.equal(operatorLabel("date", "equals"), "On");
	assert.equal(operatorLabel("text", "equals"), "Equals");
	assert.equal(operatorLabel("currency", "not_equals"), "Does not equal");
});

test("a condition the type does not offer is labelled by its own name", () => {
	assert.equal(operatorLabel("text", "mystery"), "mystery");
	assert.equal(operatorLabel(undefined, "contains"), "Contains");
});

test("normalizing assigns group-1 and limits the logic to and/or", () => {
	assert.deepEqual(normalizedFilter({ column: "a" }), { column: "a", group: "group-1", groupLogic: "and" });
	assert.equal(normalizedFilter({ group: "group-3", groupLogic: "or" }).groupLogic, "or");
	assert.equal(normalizedFilter({ groupLogic: "OR" }).groupLogic, "and");
	assert.equal(normalizedFilter({ group: "group-3" }).group, "group-3");
});

test("normalizing does not modify its input", () => {
	const filter = { column: "a" };
	normalizedFilter(filter);
	assert.deepEqual(filter, { column: "a" });
});

test("only blank checks and relative dates take no value", () => {
	for (const operator of ["is_blank", "is_not_blank", "today", "this_week", "yesterday", "last_month", "this_quarter", "year_to_date"]) assert.equal(filterNeedsValue(operator), false, operator);
	assert.equal(filterNeedsValue("last_n_days"), true, "a number of days is typed");
	for (const operator of ["equals", "between", "last_n_days", "in_list", "contains"]) assert.equal(filterNeedsValue(operator), true, operator);
});

test("only between and not between take a second value", () => {
	assert.equal(filterUsesRangeInput("between"), true);
	assert.equal(filterUsesRangeInput("not_between"), true);
	for (const operator of ["equals", "greater_than", "last_n_days", "is_blank"]) assert.equal(filterUsesRangeInput(operator), false, operator);
});

test("the next group is one past the highest numbered group", () => {
	assert.equal(nextFilterGroup([]), "group-1");
	assert.equal(nextFilterGroup([{ group: "group-1" }]), "group-2");
	assert.equal(nextFilterGroup([{ group: "group-1" }, { group: "group-7" }, { group: "group-3" }]), "group-8");
});

test("filters with no group or an unnumbered group do not affect numbering", () => {
	assert.equal(nextFilterGroup([{}]), "group-1");
	assert.equal(nextFilterGroup([{ group: "custom" }, { group: "group-x" }]), "group-1");
});

test("the group choices start with group-1, list groups in use once, and include the selection", () => {
	assert.deepEqual(filterGroupKeys([], "group-1"), ["group-1"]);
	assert.deepEqual(filterGroupKeys([{ group: "group-2" }, { group: "group-2" }, {}], "group-2"), ["group-1", "group-2"]);
	assert.deepEqual(filterGroupKeys([{ group: "group-2" }], "group-5"), ["group-1", "group-2", "group-5"]);
});

test("a group matches any condition only if its first condition says so", () => {
	const filters = [{ group: "group-1", groupLogic: "or" }, { group: "group-1", groupLogic: "and" }, { group: "group-2" }];
	assert.equal(groupLogic(filters, "group-1"), "or");
	assert.equal(groupLogic(filters, "group-2"), "and");
	assert.equal(groupLogic(filters, "group-9"), "and", "a new group defaults to all");
});

test("numbers and percentages use number inputs, dates use date inputs, everything else text", () => {
	for (const type of ["number", "currency", "percent"]) assert.equal(inputTypeFor(type, "equals"), "text", `${type}: typed as text so 30% and 1,250 work`);
	assert.equal(inputTypeFor("date", "after"), "date");
	assert.equal(inputTypeFor("date", "on_weekday"), "text", "a day is typed by name");
	assert.equal(inputTypeFor("text", "contains"), "text");
	assert.equal(inputTypeFor("status", "equals"), "text");
});

test("a list of values is always typed as text, and last N days always as a number", () => {
	assert.equal(inputTypeFor("currency", "in_list"), "text");
	assert.equal(inputTypeFor("date", "in_list"), "text");
	assert.equal(inputTypeFor("date", "last_n_days"), "number");
	assert.equal(inputTypeFor("text", "last_n_days"), "number");
});

test("the value is labelled Days for a relative range", () => {
	assert.equal(valueLabelFor("last_n_days"), "Days");
	assert.equal(valueLabelFor("equals"), "Value");
});

test("hints explain percentages and lists, otherwise where the filter runs", () => {
	assert.match(filterHint("percent", "equals"), /20\.5 or 20\.5%/);
	assert.match(filterHint("percent", "in_list"), /20\.5 or 20\.5%/, "the percent hint wins over the list hint");
	assert.match(filterHint("text", "in_list"), /up to 50 values/);
	assert.match(filterHint("text", "equals"), /full dataset in Snowflake/);
});

test("a chip reads column, condition, and value", () => {
	const column = { label: "Region", type: "text" };
	assert.equal(describeFilter({ column: "region", operator: "equals", value: "Central" }, column), "Region Equals Central");
	assert.equal(describeFilter({ column: "d", operator: "equals", value: "2024-01-01" }, { label: "Date", type: "date" }), "Date On 2024-01-01");
});

test("a range chip shows both ends and a valueless one shows none", () => {
	const column = { label: "Net sales", type: "currency" };
	assert.equal(describeFilter({ column: "n", operator: "between", value: "100", valueTo: "200" }, column), "Net sales Between $100 and $200");
	assert.equal(describeFilter({ column: "n", operator: "greater_than", value: "35000" }, column), "Net sales Greater than $35,000", "an amount reads as one");
	assert.equal(describeFilter({ column: "n", operator: "less_than", value: "12.5" }, column), "Net sales Less than $12.50");
	assert.equal(describeFilter({ column: "t", operator: "greater_than", value: "1000" }, { label: "Transactions", type: "number" }), "Transactions Greater than 1,000");
	assert.equal(describeFilter({ column: "t", operator: "equals", value: "2.125" }, { label: "Transactions", type: "number" }), "Transactions Equals 2.125");
	assert.equal(describeFilter({ column: "n", operator: "is_blank", value: "stale" }, column), "Net sales Is blank");
});

test("a chip for a column that no longer exists uses its key and text conditions", () => {
	assert.equal(describeFilter({ column: "gone", operator: "contains", value: "x" }, undefined), "gone Contains x");
});

test("grouping keeps each condition's position in the list", () => {
	const filters = [
		{ column: "a", group: "group-1", groupLogic: "or" },
		{ column: "b", group: "group-2" },
		{ column: "c", group: "group-1", groupLogic: "or" },
		{ column: "d" },
	];
	const groups = groupedFilters(filters);
	assert.deepEqual(groups.map((group) => [group.group, group.logic, group.entries.map((entry) => entry.index)]), [["group-1", "or", [0, 2, 3]], ["group-2", "and", [1]]]);
	assert.equal(groups[0].entries[2].filter.group, "group-1", "a condition with no group joins group-1");
});

test("the group's logic comes from its first condition", () => {
	const groups = groupedFilters([{ group: "group-1", groupLogic: "and" }, { group: "group-1", groupLogic: "or" }]);
	assert.equal(groups[0].logic, "and");
	assert.deepEqual(groupedFilters([]), []);
});

test("an is-one-of condition keeps listed values whole and reads older ones", async () => {
	const { describeFilter, listValues, picksValues } = await import("./filter-model.js");
	assert.deepEqual(listValues({ values: ["Smith, John", ""] }), ["Smith, John", ""]);
	assert.deepEqual(listValues({ value: "West, Central" }), ["West", "Central"]);
	const column = { label: "Name", type: "text" };
	assert.equal(describeFilter({ column: "name", operator: "in_list", values: ["Lee", ""] }, column), "Name Is one of Lee, (Blanks)");
	assert.equal(describeFilter({ column: "name", operator: "in_list", values: ["a", "b", "c", "d"] }, column), "Name Is one of 4 values");
	assert.equal(describeFilter({ column: "pct", operator: "in_list", values: ["0.205"] }, { label: "Labor %", type: "percent" }), "Labor % Is one of 20.5%");
	assert.equal(picksValues("text"), true);
	assert.equal(picksValues("date"), false);
});

test("a filter opened from a column starts on ticking words, and on Greater than for amounts", async () => {
	const { firstFilterOperator, operatorsFor } = await import("./filter-model.js");
	assert.equal(firstFilterOperator("text"), "in_list");
	assert.equal(firstFilterOperator("status"), "in_list");
	for (const type of ["number", "currency", "percent"]) assert.equal(firstFilterOperator(type), "greater_than", type);
	assert.equal(firstFilterOperator("date"), operatorsFor("date")[0][0]);
});

test("the same condition in the same group counts as already applied", () => {
	const applied = [{ column: "REGION", operator: "equals", value: "West", group: "group-1", groupLogic: "and" }];
	assert.equal(hasSameFilter(applied, { column: "REGION", operator: "equals", value: "West", group: "group-1", groupLogic: "or" }), true);
	assert.equal(hasSameFilter([{ column: "REGION", operator: "equals", value: "West" }], { column: "REGION", operator: "equals", value: "West", group: "group-1" }), true);
	assert.equal(hasSameFilter(applied, { column: "REGION", operator: "equals", value: "East", group: "group-1" }), false);
	assert.equal(hasSameFilter(applied, { column: "REGION", operator: "equals", value: "West", group: "group-2" }), false);
	assert.equal(hasSameFilter(applied, { column: "REGION", operator: "in_list", values: ["West"], group: "group-1" }), false);
});

test("typed amounts and percentages are read as a spreadsheet reads them", () => {
	assert.equal(parseFilterNumber("30%"), "0.3");
	assert.equal(parseFilterNumber("20.5 %"), "0.205");
	assert.equal(parseFilterNumber("0.3"), "0.3");
	assert.equal(parseFilterNumber("1,250"), "1250");
	assert.equal(parseFilterNumber("$1,250.50"), "1250.5");
	assert.equal(parseFilterNumber("(40)"), "-40");
	assert.equal(parseFilterNumber("-7"), "-7");
	assert.equal(parseFilterNumber("1e3"), "1000");
	for (const bad of ["", "abc", "1.2.3", "%", "12a"]) assert.equal(parseFilterNumber(bad), null, bad);
	// In a percent column a number is a percentage, with or without its sign.
	assert.equal(parseFilterNumber("22", "percent"), "0.22");
	assert.equal(parseFilterNumber("22%", "percent"), "0.22");
	assert.equal(parseFilterNumber("20.5", "percent"), "0.205");
	assert.equal(parseFilterNumber("22", "number"), "22");
});

test("a percent condition reads in percent in its chip and box", () => {
	assert.equal(filterValueText("0.3", "percent"), "30%");
	assert.equal(filterValueText("0.205", "percent"), "20.5%");
	assert.equal(filterValueText("1250", "currency"), "1250");
	assert.equal(describeFilter({ column: "labor_pct", operator: "greater_than", value: "0.3" }, { key: "labor_pct", label: "Labor %", type: "percent" }), "Labor % Greater than 30%");
	assert.equal(describeFilter({ column: "labor_pct", operator: "between", value: "0.2", valueTo: "0.25" }, { key: "labor_pct", label: "Labor %", type: "percent" }), "Labor % Between 20% and 25%");
});

test("a relative date chip says which dates it covers today", () => {
	const today = new Date(2026, 11, 23); // a Wednesday
	const iso = (span) => span.map((date) => date.toISOString().slice(0, 10));
	assert.deepEqual(iso(relativeDateSpan("last_quarter", today)), ["2026-07-01", "2026-09-30"]);
	assert.deepEqual(iso(relativeDateSpan("this_quarter", today)), ["2026-10-01", "2026-12-31"]);
	assert.deepEqual(iso(relativeDateSpan("this_week", today)), ["2026-12-21", "2026-12-27"], "weeks start on Monday");
	assert.deepEqual(iso(relativeDateSpan("last_week", today)), ["2026-12-14", "2026-12-20"]);
	assert.deepEqual(iso(relativeDateSpan("last_month", new Date(2026, 0, 15))), ["2025-12-01", "2025-12-31"], "January's last month is in the year before");
	assert.deepEqual(iso(relativeDateSpan("last_quarter", new Date(2026, 1, 1))), ["2025-10-01", "2025-12-31"]);
	assert.deepEqual(iso(relativeDateSpan("year_to_date", today)), ["2026-01-01", "2026-12-23"]);
	assert.equal(relativeDateSpan("equals", today), null);
	const column = { label: "Business date", type: "date" };
	assert.equal(describeFilter({ column: "d", operator: "last_quarter" }, column, today), "Business date Last calendar quarter (Jul 1 – Sep 30, 2026)");
	assert.equal(describeFilter({ column: "d", operator: "yesterday" }, column, today), "Business date Yesterday (Dec 22, 2026)");
	assert.equal(describeFilter({ column: "d", operator: "last_month" }, column, new Date(2026, 0, 15)), "Business date Last calendar month (Dec 1 – Dec 31, 2025)");
	assert.equal(describeFilter({ column: "d", operator: "last_year" }, column, today), "Business date Last calendar year (Jan 1 – Dec 31, 2025)");
});

test("a comparison's bound is typed, without a list of the column's values", async () => {
	const { suggestsValues } = await import("./filter-model.js");
	for (const operator of ["greater_than", "less_than_or_equal", "between", "not_between", "after", "on_or_before"]) assert.equal(suggestsValues(operator), false, operator);
	for (const operator of ["equals", "not_equals", "in_list", "contains", "starts_with"]) assert.equal(suggestsValues(operator), true, operator);
});

test("a column's filter opens under its heading, inside the grid area", async () => {
	const { filterPanelPlace } = await import("./filter-model.js");
	const area = { left: 100, top: 50, width: 1200 };
	assert.deepEqual(filterPanelPlace({ heading: { left: 400, bottom: 260, width: 150 }, area, panelWidth: 390 }), { left: 300, top: 214 });
	assert.deepEqual(filterPanelPlace({ heading: { left: 1250, bottom: 260, width: 150 }, area, panelWidth: 390 }), { left: 802, top: 214 }, "kept inside on the right");
	assert.deepEqual(filterPanelPlace({ heading: { left: 60, bottom: 260, width: 150 }, area, panelWidth: 390 }), { left: 8, top: 214 }, "and on the left");
	assert.equal(filterPanelPlace({ heading: null, area, panelWidth: 390 }), null);
});

// scale (round 25): a filter ticked from the list said Not counted, though the
// list had shown how many rows each ticked value has.
test("a filter ticked from the list counts its rows from the counts the list showed", async () => {
	const { listedRowCount } = await import("./filter-model.js");
	const counts = new Map([["Central", 120], ["East", 80], ["", 3]]);
	assert.equal(listedRowCount(counts, ["Central", "East"]), 200);
	assert.equal(listedRowCount(counts, ["Central", ""]), 123, "blank cells have their count too");
	assert.equal(listedRowCount(counts, ["Central", "Central"]), 120, "a value ticked twice counts once");
	assert.equal(listedRowCount(counts, ["Central", "West"]), null, "a value the list did not count leaves it uncounted");
	assert.equal(listedRowCount(new Map(), ["Central"]), null);
	assert.equal(listedRowCount(counts, []), null);
});

test("the last N weeks and months are whole ones before this one, and the last N days end today", () => {
	const today = new Date(2026, 11, 27); // a Sunday
	const days = (operator, count) => relativeDateSpan(operator, today, count).map((day) => day.toISOString().slice(0, 10));
	assert.deepEqual(days("last_n_months", 2), ["2026-10-01", "2026-11-30"]);
	assert.deepEqual(days("last_n_months", 12), ["2025-12-01", "2026-11-30"]);
	assert.deepEqual(days("last_n_months", 1), relativeDateSpan("last_month", today).map((day) => day.toISOString().slice(0, 10)));
	assert.deepEqual(days("last_n_weeks", 2), ["2026-12-07", "2026-12-20"]);
	assert.deepEqual(days("last_n_days", 7), ["2026-12-21", "2026-12-27"]);
	assert.equal(relativeDateSpan("last_n_months", today, 0), null);
	const column = { key: "day", label: "Business date", type: "date" };
	assert.equal(describeFilter({ column: "day", operator: "last_n_months", value: "2" }, column, today), "Business date Last 2 months (Oct 1 \u2013 Nov 30, 2026)");
	assert.match(relativeDatesNote("last_n_months", "2", today), /^Today that is Oct 1 \u2013 Nov 30, 2026\.$/);
	assert.equal(relativeDatesNote("last_n_months", "", today), "");
	assert.match(filterHint("date", "last_n_months"), /this month is not counted/);
	assert.ok(isRollingDate("last_n_weeks") && !isRollingDate("last_week") && !suggestsValues("last_n_weeks"));
	assert.equal(inputTypeFor("date", "last_n_weeks"), "number");
});

test("a rolling count is a whole number in the server's range", () => {
	assert.equal(rollingProblem("last_n_months", "120"), "");
	for (const value of ["", "0", "121", "1.5", "-2", "two"]) assert.equal(rollingProblem("last_n_months", value), "Type how many months, from 1 to 120.", value);
	assert.equal(rollingProblem("last_month", ""), "");
});

test("a filter form reads as a condition or says what is missing", () => {
	assert.deepEqual(typedFilter({ column: "d", operator: "last_month", value: "left over" }, "date"), { filter: { column: "d", operator: "last_month", value: "" } });
	assert.deepEqual(typedFilter({ column: "d", operator: "last_n_weeks", value: " 4 " }, "date"), { filter: { column: "d", operator: "last_n_weeks", value: "4" } });
	assert.equal(typedFilter({ column: "d", operator: "last_n_weeks" }, "date").field, "value");
	assert.deepEqual(typedFilter({ column: "d", operator: "between", value: "2026-09-01" }, "date"), { problem: "Type both dates for this filter.", field: "valueTo" });
	assert.equal(typedFilter({ column: "n", operator: "greater_than", value: "lots" }, "currency").field, "value");
	assert.equal(typedFilter({ column: "n", operator: "equals", value: "" }, "text").problem, "Type a value for this filter.");
});

test("fixed dates are those a condition ends on", () => {
	for (const operator of ["equals", "between", "before", "on_or_before"]) assert.ok(hasFixedDates({ operator }, "date"), operator);
	for (const operator of ["last_month", "last_n_days", "on_or_after", "after"]) assert.ok(!hasFixedDates({ operator }, "date"), operator);
	assert.ok(!hasFixedDates({ operator: "between" }, "number"));
});

test("a date that reads as a year of five digits is refused where it is typed", () => {
	assert.match(typedFilter({ column: "d", operator: "on_or_after", value: "60915-02-02" }, "date").problem, /not a date/);
	assert.equal(typedFilter({ column: "d", operator: "between", value: "2026-09-15", valueTo: "60915-02-02" }, "date").field, "valueTo");
	assert.equal(typedFilter({ column: "d", operator: "on_or_after", value: "2026-09-15" }, "date").filter.value, "2026-09-15");
});
