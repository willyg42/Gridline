// The rules for filter conditions: which conditions each column type offers,
// which need a value, how groups are numbered and described. Pure functions;
// the panel and chips that use them live in filters-panel.js.

import { formatNumericValue, noNegativeZero } from "./format.js";

// Each entry is [operator sent to the server, label shown to the user]. "Last
// calendar month" is the one before today's; the last month the data covers in
// full is a pivot's "latest whole month" (latest-periods.js).
export const filterOperators = {
	text: [["equals", "Equals"], ["not_equals", "Does not equal"], ["contains", "Contains"], ["not_contains", "Does not contain"], ["starts_with", "Starts with"], ["ends_with", "Ends with"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	status: [["equals", "Equals"], ["not_equals", "Does not equal"], ["contains", "Contains"], ["not_contains", "Does not contain"], ["starts_with", "Starts with"], ["ends_with", "Ends with"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	number: [["equals", "Equals"], ["not_equals", "Does not equal"], ["greater_than", "Greater than"], ["greater_than_or_equal", "Greater than or equal"], ["less_than", "Less than"], ["less_than_or_equal", "Less than or equal"], ["between", "Between"], ["not_between", "Not between"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	currency: [["equals", "Equals"], ["not_equals", "Does not equal"], ["greater_than", "Greater than"], ["greater_than_or_equal", "Greater than or equal"], ["less_than", "Less than"], ["less_than_or_equal", "Less than or equal"], ["between", "Between"], ["not_between", "Not between"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	percent: [["equals", "Equals"], ["not_equals", "Does not equal"], ["greater_than", "Greater than"], ["greater_than_or_equal", "Greater than or equal"], ["less_than", "Less than"], ["less_than_or_equal", "Less than or equal"], ["between", "Between"], ["not_between", "Not between"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	date: [["equals", "On"], ["not_equals", "Not on"], ["after", "After"], ["on_or_after", "On or after"], ["before", "Before"], ["on_or_before", "On or before"], ["between", "Between"], ["not_between", "Not between"], ["today", "Today"], ["yesterday", "Yesterday"], ["this_week", "This week"], ["last_week", "Last calendar week"], ["this_month", "This month"], ["last_month", "Last calendar month"], ["this_quarter", "This quarter"], ["last_quarter", "Last calendar quarter"], ["this_year", "This year"], ["last_year", "Last calendar year"], ["year_to_date", "Year to date"], ["last_n_days", "Last N days"], ["last_n_weeks", "Last N weeks"], ["last_n_months", "Last N months"], ["on_weekday", "Day of week is"], ["in_month", "Month of year is"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
};

const numericTypes = ["number", "currency", "percent"];

export function operatorsFor(columnType) {
	return filterOperators[columnType] || filterOperators.text;
}

export function operatorLabel(columnType, operator) {
	return operatorsFor(columnType).find(([value]) => value === operator)?.[1] || operator;
}

// normalizedFilter fills in the group a condition belongs to (older saved
// workbooks have none) and restricts its logic to "and" or "or".
export function normalizedFilter(filter) {
	return { ...filter, group: filter.group || "group-1", groupLogic: filter.groupLogic === "or" ? "or" : "and" };
}

// hasSameFilter says whether the same condition, in the same group, is already
// applied, so adding it again changes nothing.
export function hasSameFilter(filters, candidate) {
	const key = (filter) => JSON.stringify([
		filter.column, filter.operator, filter.value || "", filter.valueTo || "", filter.values || [], normalizedFilter(filter).group,
	]);
	return filters.some((existing) => key(existing) === key(candidate));
}

export const maximumListValues = 500;

// valueText is how a listed value reads, matching how the grid shows it.
export function valueText(value, columnType) {
	if (value === "") return "(Blanks)";
	if ((columnType === "currency" || columnType === "percent") && Number.isFinite(Number(value))) return formatNumericValue(Number(value), columnType);
	return value;
}

// listValues is what an "is one of" condition matches; "" stands for blank.
// Conditions saved before values were kept apart hold one comma-separated text.
export function listValues(filter) {
	if (filter.values?.length) return filter.values;
	return String(filter.value || "").split(",").map((value) => value.trim()).filter(Boolean);
}

// picksValues says whether a column's values can be ticked from a list.
export function picksValues(columnType) {
	return operatorsFor(columnType).some(([operator]) => operator === "in_list");
}

// firstFilterOperator is the condition a filter opened from a column starts
// on: ticking values for words, Greater than for amounts (as other
// spreadsheets' number filters do), and the list's first one otherwise.
export function firstFilterOperator(columnType) {
	const offered = operatorsFor(columnType).map(([operator]) => operator);
	if (["number", "currency", "percent"].includes(columnType) && offered.includes("greater_than")) return "greater_than";
	if (offered.includes("in_list")) return "in_list";
	return offered[0] || "";
}

// relativeDateOperators are spans of days counted from today, worked out in
// the warehouse from its current date; they take no value. Weeks start on Monday.
export const relativeDateOperators = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "year_to_date"];

// rollingDateUnits are the relative conditions that take a count, the last N
// days, weeks or months, and the largest count the server accepts of each.
const rollingDateUnits = { last_n_days: { unit: "day", most: 3650 }, last_n_weeks: { unit: "week", most: 520 }, last_n_months: { unit: "month", most: 120 } };
export const isRollingDate = (operator) => Object.hasOwn(rollingDateUnits, operator);
export const rollingMost = (operator) => rollingDateUnits[operator]?.most;

// rollingProblem is what is wrong with a rolling condition's count, or "".
export function rollingProblem(operator, value) {
	const rolling = rollingDateUnits[operator];
	if (!rolling) return "";
	const text = String(value ?? "").trim();
	return /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= rolling.most ? "" : `Type how many ${rolling.unit}s, from 1 to ${rolling.most.toLocaleString("en-US")}.`;
}

// suggestsValues is whether the value box offers the column's own values:
// for an exact match or a pick of values, not for a comparison or a range,
// whose bound is typed. A list of a number column's values costs a query and
// rarely holds the bound wanted.
const comparisons = new Set(["greater_than", "greater_than_or_equal", "less_than", "less_than_or_equal", "between", "not_between", "after", "on_or_after", "before", "on_or_before", "on_weekday", "in_month"]);
export const suggestsValues = (operator) => !comparisons.has(operator) && !isRollingDate(operator);

export function filterNeedsValue(operator) {
	return !["is_blank", "is_not_blank", ...relativeDateOperators].includes(operator);
}

export function filterUsesRangeInput(operator) {
	return ["between", "not_between"].includes(operator);
}

// nextFilterGroup names a group one past the highest numbered one in use.
export function nextFilterGroup(filters) {
	const numbers = filters.map((filter) => Number(String(filter.group || "").match(/^group-(\d+)$/)?.[1] || 0));
	return `group-${Math.max(0, ...numbers) + 1}`;
}

// filterGroupKeys lists the groups to choose from: group-1, the groups in use,
// and the selected one, in that order, without repeats.
export function filterGroupKeys(filters, selected) {
	const groups = [...new Set(["group-1", ...filters.map((filter) => normalizedFilter(filter).group)])];
	if (!groups.includes(selected)) groups.push(selected);
	return groups;
}

// groupLogic is how the conditions of a group combine: "or" only if its first condition says so.
export function groupLogic(filters, group) {
	const existing = filters.find((filter) => normalizedFilter(filter).group === group);
	return existing?.groupLogic === "or" ? "or" : "and";
}

// inputTypeFor is the HTML input type that suits a condition's value. Amounts
// and percentages are typed as text so "30%", "1,250" and "$5" can be entered,
// then read with parseFilterNumber.
export function inputTypeFor(columnType, operator) {
	const list = operator === "in_list";
	if (operator === "on_weekday" || operator === "in_month") return "text";
	if (isRollingDate(operator)) return "number";
	return columnType === "date" && !list ? "date" : "text";
}

// parseFilterNumber reads a typed amount as a spreadsheet would: separators,
// currency signs and spaces are ignored, a trailing % divides by 100, and
// brackets mean a negative. In a percent column every number is a percentage,
// as when typing into a percent cell, so 22 and 22% both mean 0.22. It returns
// the number as text for the query, or null when the text is not a number.
export function parseFilterNumber(text, columnType = "") {
	let value = String(text ?? "").trim().replace(/[\s,$€£¥]/g, "");
	let negative = false;
	if (/^\(.*\)$/.test(value)) { negative = true; value = value.slice(1, -1); }
	const typedPercent = value.endsWith("%");
	if (typedPercent) value = value.slice(0, -1);
	const percent = typedPercent || columnType === "percent";
	if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(value)) return null;
	let number = Number(value) * (negative ? -1 : 1);
	if (percent) number = Number((number / 100).toPrecision(15));
	return String(number);
}

// filterValueText is how a stored value reads in its box and chip: in the
// column's own format, so a percent condition shows 30%, not 0.3.
export function filterValueText(value, columnType) {
	if (columnType === "percent" && value !== "" && Number.isFinite(Number(value))) return `${Number((Number(value) * 100).toPrecision(15))}%`;
	return value;
}

// chipNumberText is an amount as a chip shows it: with thousands separators, a
// currency sign for a currency column, and cents only where there are some
// ($35,000, $12.50, 1,250). A percent reads as in its box.
function chipNumberText(value, columnType) {
	if (columnType === "percent" || value === "" || !Number.isFinite(Number(value))) return filterValueText(value, columnType);
	const number = Number(value);
	if (columnType === "currency") {
		const cents = !Number.isInteger(number);
		return new Intl.NumberFormat("en-US", { ...noNegativeZero, style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 4 : 0 }).format(number);
	}
	return new Intl.NumberFormat("en-US", { ...noNegativeZero, maximumFractionDigits: 10 }).format(number);
}

export function valueLabelFor(operator) {
	const unit = rollingDateUnits[operator]?.unit;
	if (unit) return `${unit[0].toUpperCase()}${unit.slice(1)}s`;
	return { on_weekday: "Day", in_month: "Month" }[operator] || "Value";
}

// relativeDatesNote says which dates a relative condition covers today, before
// it is added: "Today that is Oct 1 – Nov 30, 2026." Empty for any other, or
// until its count is typed.
export function relativeDatesNote(operator, value, today = new Date()) {
	const span = relativeDateSpan(operator, today, Number(value));
	return span ? `Today that is ${spanText(span)}.` : "";
}

export function filterHint(columnType, operator) {
	if (columnType === "percent") return "Type a percentage such as 20.5 or 20.5%.";
	if (operator === "on_weekday") return "Type a day, such as Monday or Mon.";
	if (operator === "in_month") return "Type a month, such as January or Jan.";
	if (operator === "last_n_days") return "Days up to today, counting today. Worked out again each time it runs.";
	if (isRollingDate(operator)) return `Whole ${rollingDateUnits[operator].unit}s before this one, as Last calendar ${rollingDateUnits[operator].unit} is; this ${rollingDateUnits[operator].unit} is not counted. Worked out again each time it runs.`;
	return operator === "in_list" ? "Separate up to 50 values with commas." : "Filters run against the full dataset in Snowflake.";
}

// relativeDateSpan is the first and last day a relative date condition
// covers, counted from `today` as the warehouse does (weeks start on Monday),
// so a chip can say which dates "Last calendar quarter" means. `count` is a rolling
// condition's N: whole weeks or months before this one, or days ending today.
// Dates are UTC midnights.
export function relativeDateSpan(operator, today = new Date(), count = 0) {
	if (isRollingDate(operator) && rollingProblem(operator, count)) return null;
	const day = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
	const at = (year, month, date) => new Date(Date.UTC(year, month, date));
	const y = day.getUTCFullYear();
	const m = day.getUTCMonth();
	const d = day.getUTCDate();
	const monday = d - ((day.getUTCDay() + 6) % 7);
	const quarter = m - (m % 3);
	switch (operator) {
		case "today": return [day, day];
		case "yesterday": return [at(y, m, d - 1), at(y, m, d - 1)];
		case "this_week": return [at(y, m, monday), at(y, m, monday + 6)];
		case "last_week": return [at(y, m, monday - 7), at(y, m, monday - 1)];
		case "this_month": return [at(y, m, 1), at(y, m + 1, 0)];
		case "last_month": return [at(y, m - 1, 1), at(y, m, 0)];
		case "this_quarter": return [at(y, quarter, 1), at(y, quarter + 3, 0)];
		case "last_quarter": return [at(y, quarter - 3, 1), at(y, quarter, 0)];
		case "this_year": return [at(y, 0, 1), at(y, 11, 31)];
		case "last_year": return [at(y - 1, 0, 1), at(y - 1, 11, 31)];
		case "year_to_date": return [at(y, 0, 1), day];
		case "last_n_days": return [at(y, m, d + 1 - count), day];
		case "last_n_weeks": return [at(y, m, monday - 7 * count), at(y, m, monday - 1)];
		case "last_n_months": return [at(y, m - count, 1), at(y, m, 0)];
		default: return null;
	}
}

// spanText reads a span as "Jul 1 – Sep 30, 2026", or one date for one day.
export function spanText([start, end]) {
	const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
	const full = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
	if (start.getTime() === end.getTime()) return full.format(start);
	return `${start.getUTCFullYear() === end.getUTCFullYear() ? short.format(start) : full.format(start)} – ${full.format(end)}`;
}

// describeFilter is the text of a condition's chip, such as "Region Equals Central".
// The column is optional: a column that no longer exists is shown by its key.
// A relative date says which dates it covers today: "Last calendar quarter (Jul 1 – Sep 30, 2026)".
export function describeFilter(filter, column, today = new Date()) {
	const shown = (entry) => (numericTypes.includes(column?.type) ? chipNumberText(entry, column.type) : entry);
	let value = filterUsesRangeInput(filter.operator) ? `${shown(filter.value)} and ${shown(filter.valueTo)}` : filterNeedsValue(filter.operator) ? shown(filter.value) : "";
	if (filter.operator === "in_list") {
		const values = listValues(filter).map((entry) => valueText(entry, column?.type));
		value = values.length > 3 ? `${values.length} values` : values.join(", ");
	}
	const span = relativeDateSpan(filter.operator, today, Number(filter.value));
	if (span) value = `(${spanText(span)})`;
	const rolling = rollingDateUnits[filter.operator];
	const condition = rolling && span ? `Last ${filter.value} ${rolling.unit}${Number(filter.value) === 1 ? "" : "s"}` : operatorLabel(column?.type, filter.operator);
	return `${column?.label || filter.column} ${condition}${value ? ` ${value}` : ""}`;
}

// typedFilter reads what a filter form holds into the condition the server
// takes: amounts as numbers, a range's two ends. { filter }, or { problem,
// field } naming what is missing or wrong and the box ("value" or "valueTo").
export function typedFilter({ column, operator, value = "", valueTo = "" }, columnType) {
	const filter = { column, operator, value: filterNeedsValue(operator) ? String(value).trim() : "" };
	if (!filterNeedsValue(operator)) return { filter };
	if (isRollingDate(operator)) {
		const problem = rollingProblem(operator, filter.value);
		return problem ? { problem, field: "value" } : { filter };
	}
	const range = filterUsesRangeInput(operator);
	const what = columnType === "date" ? "date" : "value";
	if (filter.value === "") return { problem: range ? `Type both ${what}s for this filter.` : `Type a ${what} for this filter.`, field: "value" };
	if (range) {
		filter.valueTo = String(valueTo).trim();
		if (filter.valueTo === "") return { problem: `Type both ${what}s for this filter.`, field: "valueTo" };
	}
	if (numericTypes.includes(columnType) && operator !== "in_list") {
		for (const field of range ? ["value", "valueTo"] : ["value"]) {
			const parsed = parseFilterNumber(filter[field], columnType);
			if (parsed === null) return { problem: `"${filter[field]}" is not a number. Type a number such as 1250, 1,250 or 30%.`, field };
			filter[field] = parsed;
		}
	}
	// A date typed into the box in another order can read as the year 60915.
	if (columnType === "date" && operator !== "in_list") {
		for (const field of range ? ["value", "valueTo"] : ["value"]) {
			if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(filter[field])) return { problem: `"${filter[field]}" is not a date this can use. Type it in the box's own order, or pick it from the calendar.`, field };
		}
	}
	return { filter };
}

// hasFixedDates says whether a condition ends on a date typed into it (On,
// Before, Between), so the rows it keeps stay in the same dates however often
// it runs. On or after a date is not one: it takes in each new day.
export function hasFixedDates(filter, columnType) {
	return columnType === "date" && ["equals", "between", "before", "on_or_before"].includes(filter?.operator);
}

// groupedFilters collects conditions by group, in order of first appearance. Each
// entry keeps its index in the filter list so a chip can edit or remove it.
export function groupedFilters(filters) {
	const groups = new Map();
	filters.forEach((raw, index) => {
		const filter = normalizedFilter(raw);
		if (!groups.has(filter.group)) groups.set(filter.group, { group: filter.group, logic: filter.groupLogic, entries: [] });
		groups.get(filter.group).entries.push({ filter, index });
	});
	return [...groups.values()];
}

// filterPanelPlace is where the panel opens for a column: under the column's
// heading, as a column's filter drops down from it, kept inside the area it
// opens in (rectangles as getBoundingClientRect gives them). Null without a
// heading on screen.
export function filterPanelPlace({ heading, area, panelWidth, margin = 8 }) {
	if (!heading || !area || !heading.width) return null;
	const left = Math.min(Math.max(margin, heading.left - area.left), Math.max(margin, area.width - panelWidth - margin));
	return { left: Math.round(left), top: Math.round(heading.bottom - area.top + 4) };
}

// listedRowCount is how many rows a filter ticking `values` keeps, from the
// counts the value list showed for them (a Map of value to rows, "" for
// blanks): their sum, when every ticked value had a count, else null.
export function listedRowCount(counts, values) {
	if (!counts?.size || !values?.length) return null;
	let rows = 0;
	for (const value of new Set(values.map((item) => String(item ?? "")))) {
		const count = Number(counts.get(value));
		if (!counts.has(value) || !Number.isFinite(count) || count < 0) return null;
		rows += count;
	}
	return rows;
}
