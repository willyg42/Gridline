// Warns, in the Pivot panel and before Update, that a field has very many
// different values, such as an order number. Only what other answers already
// told is used (column statistics, a filter's list of values, a pivot that was
// cut off): nothing is asked of Snowflake to find out.
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { rowsInWords } from "./scan-rules.js";

// From this many groups a pivot is a list nobody reads, not a summary.
export const manyGroups = 100_000;
const kept = 500;
const known = new Map();
const keyOf = (source, column) => `${source}\u001f${column}`;

// noteDistinct keeps how many different values a column has over the rows an
// answer read. `least` says there are at least that many, counted no further.
// The largest figure stands: one read under a filter saw fewer.
export function noteDistinct(source, column, { distinct, rows = null, least = false }) {
	if (!source || !column || !(Number(distinct) > 0)) return;
	const key = keyOf(source, column);
	if (Number(distinct) <= (known.get(key)?.distinct || 0)) return;
	known.delete(key);
	known.set(key, { distinct: Number(distinct), rows: Number(rows) > 0 ? Number(rows) : null, least });
	if (known.size > kept) known.delete(known.keys().next().value);
}

// noteListedValues reads a filter's list: when even its most common values
// have one row each, nearly every row has a value of its own.
export function noteListedValues(source, column, result, { search = "", rows = null } = {}) {
	const counts = (result?.values || []).map((item) => Number(item.count));
	if (search || !result?.truncated || !counts.length || Math.max(...counts) > 1 || !(Number(rows) > 0)) return;
	noteDistinct(source, column, { distinct: rows, rows });
}

// notePivotGroups reads a pivot by one plain field, whose cells are its values.
export function notePivotGroups(source, pivot, result) {
	const fields = [...(pivot?.rows || []), ...(pivot?.columns || [])];
	const groups = Number(result?.leaf?.groups);
	if (fields.length !== 1 || splitDimension(fields[0]).bucket || !(groups > 0)) return;
	noteDistinct(source, fields[0], { distinct: groups });
}

// manyValuesWarning is the panel's line for a draft that groups by such a
// field, or "". A filter on the field itself may leave few of its values.
export function manyValuesWarning(source, draft, { columns = [], filters = [], cells = "" } = {}) {
	for (const field of [...(draft?.rows || []), ...(draft?.columns || [])]) {
		const { column, bucket } = splitDimension(field);
		const seen = bucket ? null : known.get(keyOf(source, column));
		if (!seen || seen.distinct < manyGroups || filters.some((filter) => filter.column === column)) continue;
		const nearly = seen.rows && seen.distinct >= seen.rows / 2 ? ", nearly one for each row" : "";
		return `${dimensionLabel(columns, field)} has ${seen.least ? "over" : "about"} ${rowsInWords(seen.distinct)} different values${nearly}. A pivot by it groups them all and shows only the first ${cells} cells: count it under Values instead, or filter it first.`;
	}
	return "";
}

export const forgetDistinct = () => known.clear();
