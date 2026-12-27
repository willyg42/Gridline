// Warns, in the Pivot panel and before Update, that a field has very many
// different values, such as an order number. Only what other answers already
// told is used (column statistics, a filter's list of values, a pivot that was
// cut off), or else the rows already loaded: nothing is asked of Snowflake to
// find out.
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

// From this many rows a table is large enough to guess at a field's values,
// and this many loaded rows are enough to guess from.
const largeTable = 1_000_000;
const loadedEnough = 100;

// roomFor is how many values could be written as the loaded ones are: ten for
// each digit's place, 26 for each letter that varies. "R1001" to "R2400" can
// be at most 10,000; "ORD-0000000001" ten billion.
function roomFor(texts) {
	const longest = texts.reduce((most, text) => (text.length > most.length ? text : most), "");
	let room = 1;
	for (let at = 0; at < longest.length; at += 1) {
		if (/\d/.test(longest[at])) room *= 10;
		else if (texts.some((text) => text[at] !== longest[at])) room *= 26;
	}
	return room;
}

// uncheckedField is a draft's field that looks nearly unique from the loaded
// rows alone: a very large table, every loaded value different, and values
// written in a way that has room for one in every ten rows. Null when none does, or when its values have been counted.
export function uncheckedField(source, draft, { columns = [], filters = [], rows = [], tableRows = 0 } = {}) {
	if (!(Number(tableRows) >= largeTable) || rows.length < loadedEnough) return null;
	for (const field of [...(draft?.rows || []), ...(draft?.columns || [])]) {
		const { column, bucket } = splitDimension(field);
		const type = columns.find((item) => item.key === column)?.type;
		if (bucket || type === "date" || type === "boolean" || known.has(keyOf(source, column)) || filters.some((filter) => filter.column === column)) continue;
		const texts = rows.map((row) => row[column]).filter((value) => value !== null && value !== undefined && value !== "").map(String);
		if (texts.length < loadedEnough || new Set(texts).size < texts.length || roomFor(texts) < tableRows / 10) continue;
		return { column, label: dimensionLabel(columns, field), seen: texts.length };
	}
	return null;
}

export const uncheckedWarning = (field) => (field ? `${field.label} looks nearly unique: all ${field.seen.toLocaleString("en-US")} loaded values are different. The whole table has not been checked.` : "");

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
