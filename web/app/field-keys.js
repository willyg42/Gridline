// What the pivot panel and grid share about fields: the summaries on offer,
// which columns can be summed, and how a date column is bucketed.

export const aggregateFunctions = [["count", "Count"], ["distinct", "Count distinct"], ["sum", "Sum"], ["average", "Average"], ["median", "Median"], ["p25", "25th percentile"], ["p75", "75th percentile"], ["p90", "90th percentile"], ["min", "Minimum"], ["max", "Maximum"], ["ratio", "Ratio (sum ÷ sum)"]];

// timeRules are the ways a sum can be combined across time, for a balance that
// must not be added up across dates.
export const timeRules = [["", "Sum all dates (sales, counts)"], ["last", "Latest date only (closing balance)"], ["first", "Earliest date only (opening balance)"], ["average", "Average per date"]];
export const timeRuleNames = { last: "last date", first: "first date", average: "average per date" };

const numericTypes = ["number", "currency", "percent"];

// pivotFieldUsable says whether a pivot can group by or summarize a column. A
// calculated column can be when the warehouse works out formulas (Snowflake
// projects it before grouping); otherwise it is worked out only in the browser,
// for the loaded rows, and cannot be.
export const pivotFieldUsable = (column, warehouseFormulas = false) => !column.calculated || Boolean(warehouseFormulas);

// numericColumns are the columns a sum, average, minimum or maximum can use.
export const numericColumns = (columns, warehouseFormulas = false) => columns.filter((column) => numericTypes.includes(column.type) && pivotFieldUsable(column, warehouseFormulas));

// Date columns can be grouped by day, week, month, quarter or year. A bucketed
// field is the column key plus "@" and the bucket, for example
// "business_date@month"; the server turns it into DATE_TRUNC in Snowflake.
// Day of week and month of year group dates across the years, in calendar order
// (every Monday together): they are not periods, so none is partial and time
// comparisons do not run along them.
export const dateBuckets = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"], ["weekday", "Day of week"], ["monthofyear", "Month of year"]];
const bucketNames = dateBuckets.map(([name]) => name);
const calendarBuckets = { weekday: "day of week", monthofyear: "month of year" };
export const isCalendarBucket = (bucket) => Object.hasOwn(calendarBuckets, bucket || "");

// isPeriodField says whether a field is a date grouped into periods that
// follow one another (weeks, months, fiscal quarters).
export function isPeriodField(key) {
	const { bucket } = splitDimension(key || "");
	return Boolean(bucket) && !isCalendarBucket(bucket);
}

// Fiscal buckets group a date by the fiscal year, quarter or period it is in, for a
// fiscal year that starts in a given month: "fy4", "fq4" and "fp4" are the year,
// quarter and period of a year starting in April. Their values are text such as
// "FY2027 Q1"; the server works them out.
const fiscalPattern = /^f([yqp])(1[0-2]|[1-9])$/;
export const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const isFiscalBucket = (bucket) => fiscalPattern.test(String(bucket));
export const fiscalBuckets = (startMonth) => [[`fy${startMonth}`, "Fiscal year"], [`fq${startMonth}`, "Fiscal quarter"], [`fp${startMonth}`, "Fiscal period"]];
const fiscalNames = { y: "fiscal year", q: "fiscal quarter", p: "fiscal period" };

// withFiscalStart moves a field key's fiscal bucket to another start month; other keys are unchanged.
export function withFiscalStart(key, startMonth) {
	const { column, bucket } = splitDimension(key);
	const match = fiscalPattern.exec(bucket);
	return match ? `${column}@f${match[1]}${startMonth}` : key;
}

// splitDimension separates a field key into its column and bucket ("" if none).
export function splitDimension(key) {
	const position = String(key).lastIndexOf("@");
	if (position > 0 && (bucketNames.includes(key.slice(position + 1)) || isFiscalBucket(key.slice(position + 1)))) return { column: key.slice(0, position), bucket: key.slice(position + 1) };
	return { column: key, bucket: "" };
}

// reconcileMeasure applies the rules for what a summary can use: a count may
// use "Rows" or any field, a distinct count any field (but not "Rows"), and
// every other summary a numeric field, taking the first one if it has none.
export function reconcileMeasure(measure, numericKeys, fieldKeys = numericKeys) {
	let column = measure.column;
	if (measure.function === "distinct") {
		if (!fieldKeys.includes(column)) column = fieldKeys[0] || "";
	} else if (measure.function !== "count" && !numericKeys.includes(column)) column = numericKeys[0] || "";
	return { function: measure.function, column, rowsDisabled: measure.function !== "count" };
}

// usesAnyField says whether a summary can use a field that is not a number.
export const usesAnyField = (fn) => fn === "count" || fn === "distinct";

// groupingWords is a date grouping as a sentence says it: "month", "day of
// week", "fiscal quarter", or "" for exact dates.
export function groupingWords(bucket) {
	const fiscal = fiscalPattern.exec(bucket || "");
	return fiscal ? fiscalNames[fiscal[1]] : calendarBuckets[bucket] || bucket || "";
}

// dimensionLabel is a field's display name, or its key if it no longer exists.
export function dimensionLabel(columns, key) {
	const exact = columns.find((column) => column.key === key);
	if (exact) return exact.label;
	const { column, bucket } = splitDimension(key);
	const base = columns.find((item) => item.key === column);
	if (!base) return key;
	return bucket ? `${base.label} (${groupingWords(bucket)})` : base.label;
}
