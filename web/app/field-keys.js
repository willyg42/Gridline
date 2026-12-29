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
	return Boolean(bucket) && !isCalendarBucket(bucket) && !bandOf(bucket);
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

// Bands group a number by a step, as months group a date: "net_sales@by5000$"
// is bands of 5,000 from 0, and "…@by5000from15000to150000$" bands from 15,000
// to 150,000, with one band for all that is under and one for the rest. The "$"
// or "%" is how the bands are written. The server works out a band's value,
// the number it starts at (internal/model/number_bands.go).
export const maximumBands = 1000;
const bandNumberPattern = String.raw`\d{1,15}(?:\.\d{1,6})?`;
const bandPattern = new RegExp(`^by(${bandNumberPattern})(?:from(-?${bandNumberPattern}))?(?:to(-?${bandNumberPattern}))?([$%]?)$`);

// bandOf reads a bucket's { step, from, to, unit, decimals }, or null for one
// that is no band; `from` and `to` are null when it has none.
export function bandOf(bucket) {
	const match = bandPattern.exec(String(bucket || ""));
	if (!match) return null;
	const [, step, from, to, unit] = match;
	const decimals = Math.max(...[step, from, to].map((text) => String(text || "").split(".")[1]?.length || 0));
	const band = { step: Number(step), from: from === undefined ? null : Number(from), to: to === undefined ? null : Number(to), unit, decimals };
	if (!(band.step > 0)) return null;
	if (band.from !== null && band.to !== null && (band.to <= band.from || (band.to - band.from) / band.step > maximumBands)) return null;
	return band;
}

// bandNumber is a number as the bands write it: $15,000, 20% or 0.5.
export function bandNumber(number, { unit, decimals }) {
	const shown = unit === "%" ? number * 100 : number;
	const places = unit === "%" ? Math.max(decimals - 2, 0) : unit === "$" && decimals === 1 ? 2 : decimals;
	const text = Math.abs(shown).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
	return `${shown < 0 && /[1-9]/.test(text) ? "-" : ""}${unit === "$" ? "$" : ""}${text}${unit === "%" ? "%" : ""}`;
}

const bandRound = (number, { decimals }) => Number(number.toFixed(decimals));

// bandRange is the numbers of the band with a value: from `from`, up to but
// not with `to`; null at an open end.
export function bandRange(value, bucket) {
	const band = bandOf(bucket);
	const number = Number(value);
	if (!band || value === null || value === "" || !Number.isFinite(number)) return null;
	if (band.from !== null && number < band.from) return { from: null, to: band.from };
	if (band.to !== null && number >= band.to) return { from: band.to, to: null };
	const next = bandRound(number + band.step, band);
	return { from: number, to: band.to !== null && next > band.to ? band.to : next };
}

// bandText names a band by its value: "$15,000 to under $20,000", "Under
// $15,000" or "$150,000 or more"; null for a value that is no band's.
export function bandText(value, bucket) {
	const range = bandRange(value, bucket);
	if (!range) return null;
	const text = (number) => bandNumber(number, bandOf(bucket));
	if (range.from === null) return `Under ${text(range.to)}`;
	return range.to === null ? `${text(range.from)} or more` : `${text(range.from)} to under ${text(range.to)}`;
}

function bandWords(band) {
	const text = (number) => bandNumber(number, band);
	return `by ${text(band.step)}${band.from === null ? "" : ` from ${text(band.from)}`}${band.to === null ? "" : ` to ${text(band.to)}`}`;
}

// splitDimension separates a field key into its column and bucket ("" if none).
export function splitDimension(key) {
	const position = String(key).lastIndexOf("@");
	if (position > 0 && (bucketNames.includes(key.slice(position + 1)) || isFiscalBucket(key.slice(position + 1)) || bandOf(key.slice(position + 1)))) return { column: key.slice(0, position), bucket: key.slice(position + 1) };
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
	const band = bandOf(bucket);
	if (band) return bandWords(band);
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
