// The rules for the Group panel: what a draft grouping may contain, what to
// tell the user while they build it, and what the banner says once it is
// applied. Pure functions; the panel and grid that use them live in
// grouping-panel.js and grouped-grid.js.

export const aggregateFunctions = [["count", "Count"], ["sum", "Sum"], ["average", "Average"], ["min", "Minimum"], ["max", "Maximum"]];
export const maximumGroupDimensions = 3;
export const maximumGroupMeasures = 5;
export const maximumLeafGroups = 500;

const numericTypes = ["number", "currency", "percent"];

// groupableColumns are the columns a grouping can use (not calculated ones).
export const groupableColumns = (columns) => columns.filter((column) => !column.calculated);

// numericColumns are the columns a sum, average, minimum or maximum can use.
export const numericColumns = (columns) => columns.filter((column) => numericTypes.includes(column.type) && !column.calculated);

export function newGroupDraft() {
	return { dimensions: [], measures: [{ function: "count", column: "" }] };
}

// draftFromGrouping starts a draft from the grouping in force, or empty if there is none.
export function draftFromGrouping(grouping, active) {
	return structuredClone(active ? grouping : newGroupDraft());
}

// Date columns can be grouped by day, week, month, quarter or year. A bucketed
// dimension is the column key plus "@" and the bucket, for example
// "business_date@month"; the server turns it into DATE_TRUNC in Snowflake.
export const dateBuckets = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]];
const bucketNames = dateBuckets.map(([name]) => name);

// splitDimension separates a dimension key into its column and bucket ("" if none).
export function splitDimension(key) {
	const position = String(key).lastIndexOf("@");
	if (position > 0 && bucketNames.includes(key.slice(position + 1))) return { column: key.slice(0, position), bucket: key.slice(position + 1) };
	return { column: key, bucket: "" };
}

// dimensionFor is the draft entry for a column, whatever its bucket, or undefined.
export const dimensionFor = (dimensions, column) => dimensions.find((item) => splitDimension(item).column === column);

// withDimension returns the group columns after ticking or unticking one.
export function withDimension(dimensions, key, checked) {
	const base = splitDimension(key).column;
	const others = dimensions.filter((item) => splitDimension(item).column !== base);
	return checked ? [...others, key] : others;
}

// withBucket changes how an already chosen date column is grouped, keeping its place.
export function withBucket(dimensions, column, bucket) {
	return dimensions.map((item) => (splitDimension(item).column === column ? (bucket ? `${column}@${bucket}` : column) : item));
}

// dimensionDisabled: once the limit is reached, only ticked columns stay available.
export function dimensionDisabled(draft, key) {
	return !dimensionFor(draft.dimensions, splitDimension(key).column) && draft.dimensions.length >= maximumGroupDimensions;
}

// reconcileMeasure applies the rule that only a count may use "Rows": any other
// summary needs a numeric column, and takes the first one if none is chosen.
export function reconcileMeasure(measure, numericKeys) {
	let column = measure.column;
	if (measure.function !== "count" && !column) column = numericKeys[0] || "";
	return { function: measure.function, column, rowsDisabled: measure.function !== "count" };
}

// groupHint is the line under the panel while a grouping is being built.
export function groupHint(draft) {
	if (!draft.dimensions.length) return "Choose at least one group column.";
	if (!draft.measures.length) return "Add at least one summary.";
	return `Results are limited to ${maximumLeafGroups} leaf groups.`;
}

// draftProblem is why a draft cannot be applied, or "" if it can.
export function draftProblem(draft) {
	if (!draft?.dimensions.length || !draft.measures.length) return "Choose at least one group column and one summary.";
	if (draft.measures.some((measure) => measure.function !== "count" && !measure.column)) return "Numeric summaries require a column.";
	return "";
}

// dimensionLabel is a group column's display name, or its key if it no longer exists.
export function dimensionLabel(columns, key) {
	const exact = columns.find((column) => column.key === key);
	if (exact) return exact.label;
	const { column, bucket } = splitDimension(key);
	const base = columns.find((item) => item.key === column);
	if (!base) return key;
	return bucket ? `${base.label} (${bucket})` : base.label;
}

export function groupBannerText(result, columns) {
	const labels = result.dimensions.map((key) => dimensionLabel(columns, key));
	return `Grouped by ${labels.join(" → ")}${result.truncated ? ` · limited to the first ${maximumLeafGroups} leaf groups` : ""}`;
}

// groupHeaderText is the heading of the grouped grid's label column: "Status / Region".
export function groupHeaderText(result, columns) {
	return result.dimensions.map((key) => dimensionLabel(columns, key)).join(" / ");
}
