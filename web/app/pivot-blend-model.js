// Comparing a pivot with a second table: matching its fields to the other
// table's, the request for the other table's values, and adding those values
// to the pivot's cells. The two results are each bounded by the pivot's cell
// limit and are matched by their field values in the browser; no join is run.
// Pure functions, so the rules are tested on their own.

// The groupings at which a monthly table lines up with a date field.
const alignedBuckets = /^(month|quarter|year|f[yqp](1[0-2]|[1-9]))$/;

const splitField = (field) => {
	const text = String(field || "");
	const at = text.lastIndexOf("@");
	return at > 0 ? { key: text.slice(0, at), bucket: text.slice(at + 1) } : { key: text, bucket: "" };
};

const sameName = (left, right) => String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();

// matchField finds the other table's column for one pivot field: the column of
// the same name or key; for a date grouped by month, quarter or year, the other
// table's only date column will do (Business date by month and Month).
export function matchField(field, columns, otherColumns) {
	const { key, bucket } = splitField(field);
	const column = columns.find((candidate) => candidate.key === key);
	const named = otherColumns.find((candidate) => sameName(candidate.key, key) || (column && sameName(candidate.label, column.label)));
	if (!bucket) return named ? { field, other: named.key } : { field, problem: `has no ${column?.label || key} field` };
	const dates = otherColumns.filter((candidate) => candidate.type === "date");
	const date = named?.type === "date" ? named : dates.length === 1 ? dates[0] : null;
	if (!date) return { field, problem: `has no date to match ${column?.label || key}` };
	if (!alignedBuckets.test(bucket)) return { field, problem: `is by month; group ${column?.label || key} by month, quarter or year to compare` };
	return { field, other: `${date.key}@${bucket}` };
}

// matchFields matches every row and column field of a pivot. problem names the
// first field the other table cannot match, as "Sales targets has no Status
// field".
export function matchFields(pivot, columns, otherColumns, otherName) {
	const fields = [...(pivot.rows || []), ...(pivot.columns || [])];
	const matches = fields.map((field) => matchField(field, columns, otherColumns));
	const missing = matches.find((match) => match.problem);
	return { matches, problem: missing ? `${otherName} ${missing.problem}` : "" };
}

// otherRequest is the pivot request for the other table: the matched fields in
// place of the pivot's, the values taken from that table, and the pivot's
// filters on matched columns. Search is left out, as it reads the pivot's own
// text columns.
export function otherRequest(request, compare, matches) {
	const mapped = new Map(matches.map((match) => [match.field, match.other]));
	const plainColumn = new Map(matches.map((match) => [splitField(match.field).key, splitField(match.other).key]));
	const carry = (filters) => (filters || []).filter((filter) => plainColumn.has(filter.column)).map((filter) => ({ ...filter, column: plainColumn.get(filter.column) }));
	const filters = carry(request.filters);
	const pivotFilters = carry(request.pivotFilters);
	return {
		source: compare.source,
		filters,
		...(pivotFilters.length ? { pivotFilters } : {}),
		rows: (request.rows || []).map((field) => mapped.get(field)),
		columns: (request.columns || []).map((field) => mapped.get(field)),
		measures: compare.measures.map(({ function: fn, column }) => ({ function: fn, column })),
		limit: request.limit,
	};
}

// otherKey is the key a value from the other table is kept under in the
// pivot's cells, so a Sum of Net sales from each table stays apart.
export const otherKey = (key) => `__from__${key}`;

const valueKeys = (part) => (part?.columns || []).map((column) => column.key).filter((key) => key.startsWith("__aggregate__"));
const textOf = (value) => (value === null || value === undefined ? "\u0000" : String(value));

// blendResults adds the other table's values to each part of a pivot result:
// the cells, the row and column totals and the grand total, matched by the
// values of the fields both tables have. A combination only the other table
// has (a target for a region with no sales) becomes a row of its own, with
// nothing from the pivot's table. The result's column list names the new
// values, typed as the other table types them.
export function blendResults(result, other, matches) {
	const mapped = new Map(matches.map((match) => [match.field, match.other]));
	const blendPart = (part, otherPart, fields) => {
		if (!part) return part;
		const keys = valueKeys(otherPart);
		const tuple = (row, names) => names.map((name) => textOf(row[name])).join("\u001f");
		const otherFields = fields.map((field) => mapped.get(field));
		const byTuple = new Map((otherPart?.rows || []).map((row) => [tuple(row, otherFields), row]));
		const seen = new Set();
		const rows = (part.rows || []).map((row) => {
			const id = tuple(row, fields);
			const match = byTuple.get(id);
			seen.add(id);
			if (!match) return row;
			const blended = { ...row };
			for (const key of keys) blended[otherKey(key)] = match[key];
			return blended;
		});
		for (const [id, row] of byTuple) {
			if (seen.has(id)) continue;
			const added = {};
			fields.forEach((field, index) => { added[field] = row[otherFields[index]]; });
			for (const key of keys) added[otherKey(key)] = row[key];
			rows.push(added);
		}
		const columns = [...(part.columns || []), ...(otherPart?.columns || []).filter((column) => keys.includes(column.key)).map((column) => ({ ...column, key: otherKey(column.key) }))];
		return { ...part, rows, columns };
	};
	const rows = result.rows || [];
	const columns = result.columns || [];
	return {
		...result,
		leaf: blendPart(result.leaf, other.leaf, [...rows, ...columns]),
		rowTotals: blendPart(result.rowTotals, other.rowTotals, rows),
		columnTotals: blendPart(result.columnTotals, other.columnTotals, columns),
		grandTotal: blendPart(result.grandTotal, other.grandTotal, []),
	};
}

// requestRowRule points a pivot's ranking at its value among the values the
// request sends, which leave out repeats and other tables' values. A ranking
// by another table's value is not sent, as this table's query cannot rank by it.
export function requestRowRule(pivot, measures, keyOf) {
	const rule = pivot.rowRule;
	if (!rule) return undefined;
	const ranked = pivot.measures[rule.measureIndex];
	if (!ranked) return rule;
	const index = measures.findIndex((measure) => keyOf(measure) === keyOf(ranked));
	return index < 0 ? undefined : { ...rule, measureIndex: index };
}
