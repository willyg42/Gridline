// What the pivot panel and grid share about fields: the summaries on offer,
// which columns can be summed, and how a date column is bucketed.

export const aggregateFunctions = [["count", "Count"], ["sum", "Sum"], ["average", "Average"], ["min", "Minimum"], ["max", "Maximum"]];

const numericTypes = ["number", "currency", "percent"];

// numericColumns are the columns a sum, average, minimum or maximum can use.
export const numericColumns = (columns) => columns.filter((column) => numericTypes.includes(column.type) && !column.calculated);

// Date columns can be grouped by day, week, month, quarter or year. A bucketed
// field is the column key plus "@" and the bucket, for example
// "business_date@month"; the server turns it into DATE_TRUNC in Snowflake.
export const dateBuckets = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]];
const bucketNames = dateBuckets.map(([name]) => name);

// splitDimension separates a field key into its column and bucket ("" if none).
export function splitDimension(key) {
	const position = String(key).lastIndexOf("@");
	if (position > 0 && bucketNames.includes(key.slice(position + 1))) return { column: key.slice(0, position), bucket: key.slice(position + 1) };
	return { column: key, bucket: "" };
}

// reconcileMeasure applies the rule that only a count may use "Rows" or a
// non-number field: any other summary needs a numeric column, and takes the
// first one if it has none.
export function reconcileMeasure(measure, numericKeys) {
	let column = measure.column;
	// Only a count can use rows or a non-number field.
	if (measure.function !== "count" && !numericKeys.includes(column)) column = numericKeys[0] || "";
	return { function: measure.function, column, rowsDisabled: measure.function !== "count" };
}

// dimensionLabel is a field's display name, or its key if it no longer exists.
export function dimensionLabel(columns, key) {
	const exact = columns.find((column) => column.key === key);
	if (exact) return exact.label;
	const { column, bucket } = splitDimension(key);
	const base = columns.find((item) => item.key === column);
	if (!base) return key;
	return bucket ? `${base.label} (${bucket})` : base.label;
}
