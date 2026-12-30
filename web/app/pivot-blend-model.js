// Comparing a pivot with a second table: matching its fields to the other
// table's, the request for the other table's values, and adding those values
// to the pivot's cells. The two results are each bounded by the pivot's cell
// limit and are matched by their field values in the browser; no join is run.
// Pure functions, so the rules are tested on their own.

import { bandOf } from "./field-keys.js";
import { hiddenValue, isHidden, otherInGroups } from "./globals.js";
import { difference } from "./pivot-other.js";

// cellsToAddUp is the cell limit of a pivot read to add up its cells: the
// server's bound for any number of values (PivotLeafLimit).
export const cellsToAddUp = 25_000;

// The groupings at which a monthly table lines up with a date field.
const alignedBuckets = /^(month|quarter|year|f[yqp](1[0-2]|[1-9]))$/;
// The finer groupings a monthly table is spread over, by the days of each month.
const spreadBuckets = /^(week|day)$/;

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
	// Bands of a number are the same bands of the other table's number.
	if (bandOf(bucket)) return ["number", "currency", "percent"].includes(named?.type) ? { field, other: `${named.key}@${bucket}` } : { field, problem: `has no number to match ${column?.label || key}` };
	const dates = otherColumns.filter((candidate) => candidate.type === "date");
	const date = named?.type === "date" ? named : dates.length === 1 ? dates[0] : null;
	if (!date) return { field, problem: `has no date to match ${column?.label || key}` };
	// By week or by day, the other table is read by month and each month is
	// shared out over its days, as a plan phased evenly through the month.
	if (spreadBuckets.test(bucket)) return { field, other: `${date.key}@month`, spread: bucket };
	if (!alignedBuckets.test(bucket)) return { field, problem: `is by month; group ${column?.label || key} by month, quarter or year to compare` };
	return { field, other: `${date.key}@${bucket}` };
}

// matchFields matches every row and column field of a pivot. problem names the
// first field the other table cannot match, as "Sales targets has no Status
// field". Row fields it cannot match below the ones it can (Region and Month
// matched, Status not) are no problem: the other table's values then show on
// the subtotals of the matched fields and are blank below them. depth is how
// many leading row fields matched, missing says why the first one that did not
// failed ("has no Status field"), and missingLabel names that field.
export function matchFields(pivot, columns, otherColumns, otherName) {
	const rows = (pivot.rows || []).map((field) => matchField(field, columns, otherColumns));
	const columnMatches = (pivot.columns || []).map((field) => matchField(field, columns, otherColumns));
	let depth = rows.findIndex((match) => match.problem);
	if (depth < 0) depth = rows.length;
	const unmatched = [...rows.slice(depth), ...columnMatches].find((match) => match.problem);
	// Only the leading row fields may go unmatched, and at least one must match.
	const blocking = columnMatches.find((match) => match.problem) || (depth === 0 ? rows[0] : null);
	const matches = [...rows.slice(0, depth), ...columnMatches.filter((match) => !match.problem)];
	const shortOf = !blocking && unmatched;
	return {
		matches,
		depth,
		missing: shortOf ? unmatched.problem : "",
		missingLabel: shortOf ? columns.find((column) => column.key === splitField(unmatched.field).key)?.label || splitField(unmatched.field).key : "",
		problem: blocking?.problem ? `${otherName} ${blocking.problem}` : "",
	};
}

// otherRequest is the pivot request for the other table: the matched fields in
// place of the pivot's, the values taken from that table, and the pivot's
// filters on matched columns. Search is left out, as it reads the pivot's own
// text columns.
export function otherRequest(request, compare, matches) {
	const mapped = new Map(matches.map((match) => [match.field, match.other]));
	const plainColumn = new Map(matches.map((match) => [splitField(match.field).key, splitField(match.other).key]));
	// A date spread from months (weeks over a monthly target) keeps the whole
	// month a range starts in: whole weeks from Nov 3 still need November's
	// row, dated Nov 1, to share out over the days they cover.
	const spreadColumns = new Set(matches.filter((match) => match.spread).map((match) => splitField(match.field).key));
	const monthStart = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? "")) ? `${String(value).slice(0, 7)}-01` : value);
	const widened = (filter) => (spreadColumns.has(filter.column) && ["between", "greater_than", "greater_than_or_equal", "after", "on_or_after"].includes(filter.operator) ? { ...filter, value: monthStart(filter.value) } : filter);
	const carry = (filters) => reaching(filters, plainColumn).map((filter) => ({ ...widened(filter), column: plainColumn.get(filter.column) }));
	const filters = carry(request.filters);
	const pivotFilters = carry(request.pivotFilters);
	return {
		source: compare.source,
		filters,
		...(pivotFilters.length ? { pivotFilters } : {}),
		// The leading row fields it matches (all of them, mostly).
		rows: (request.rows || []).filter((field) => mapped.has(field)).map((field) => mapped.get(field)),
		columns: (request.columns || []).map((field) => mapped.get(field)),
		measures: compare.measures.map(({ function: fn, column }) => ({ function: fn, column })),
		limit: request.limit,
	};
}

// reaching are the filters that can narrow the other table: those on a column
// it has. One joined by OR to another it lacks cannot: Region is West or
// Restaurant is R1001 keeps rows of every region.
function reaching(filters, columns) {
	const groupOf = (filter) => String(filter.group || "").trim() || "group-1";
	const either = new Set((filters || []).filter((filter) => String(filter.groupLogic || "").toLowerCase() === "or").map(groupOf));
	const broken = new Set((filters || []).filter((filter) => either.has(groupOf(filter)) && !columns.has(filter.column)).map(groupOf));
	return (filters || []).filter((filter) => columns.has(filter.column) && !broken.has(groupOf(filter)));
}

// notReachedText says which of the pivot's filters the other table is not
// narrowed by, or "" when it has them all: "Restaurant is not in
// SALES_TARGETS, so its figures are for every restaurant". A file and its
// email say the same (notReachedText in internal/server/pivot_compare_own.go).
export function notReachedText(request, matches, columns, table) {
	const carried = new Set(matches.map((match) => splitField(match.field).key));
	const lacking = [...(request?.filters || []), ...(request?.pivotFilters || [])].filter((filter) => !carried.has(filter.column));
	const names = [...new Set(lacking.map((filter) => columns.find((column) => column.key === filter.column)?.label || filter.column))];
	const searched = Boolean(String(request?.search || "").trim());
	if (!names.length) return searched ? `The search does not reach ${table}, so its figures are not narrowed by it` : "";
	const { operator, value = "", values = [] } = lacking[0];
	const byName = ["equals", "in_list", "contains", "starts_with", "ends_with"].includes(operator) && /\p{L}/u.test(`${value}${(values || []).join("")}`);
	const inSentence = /\p{Lu}/u.test(names[0].slice(1)) ? names[0] : `${names[0].slice(0, 1).toLowerCase()}${names[0].slice(1)}`;
	const text = names.length > 1
		? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are not in ${table}, so its figures are not filtered by them`
		: `${names[0]} is not in ${table}, so its figures are ${byName ? `for every ${inSentence}` : "not filtered by it"}`;
	return `${text}${searched ? "; the search does not reach it either" : ""}`;
}

// narrowedOnlyHere says whether the pivot's own table is narrowed by more
// than the other table can be: a search, or a filter on a column it lacks
// (Status = Watch over a targets table without a status). Its rows then hold
// only some regions, and the other table's must be kept to the same ones.
export function narrowedOnlyHere(request, matches) {
	if (String(request?.search || "").trim()) return true;
	const carried = new Set(matches.map((match) => splitField(match.field).key));
	return [...(request?.filters || []), ...(request?.pivotFilters || [])].some((filter) => !carried.has(filter.column));
}

// keepsSomeRows says whether the pivot's query keeps only some of its rows: a
// Top N or a value filter. Its totals still cover every row, so the other
// table's must too, while its cells are wanted for the rows kept alone.
export const keepsSomeRows = (request) => Boolean(request?.rowRule && (request.rowRule.limit > 0 || request.rowRule.operator));

// wholeGroupsDepth is how many leading row fields have groups whose totals are
// whole under a Top N: those with an Other row in each group, else none.
export function wholeGroupsDepth(request) {
	return keepsSomeRows(request) && request.rowRule.other ? Math.max(0, (request.rows || []).indexOf(request.rowRule.field)) : 0;
}

// totalsRequest is what reads the other table's totals over every row beside a
// Top N: its request without the row fields, or with those of whole groups.
// A pivot needs a field, so with none left the first is read for one row,
// which leaves the grand total as it is.
export function totalsRequest(asked, groups = 0) {
	const rows = asked.rows.slice(0, groups);
	return rows.length || asked.columns.length ? { ...asked, rows } : { ...asked, rows: asked.rows.slice(0, 1), limit: 1 };
}

// withWholeTotals is the other table's answer for the rows a Top N keeps, with
// its totals, and those of whole groups, from the answer over every row.
export function withWholeTotals(kept, all, groups = 0, depth = Infinity) {
	const levels = (kept.levelTotals || []).filter((level) => level.depth > groups);
	const whole = (all.levelTotals || []).filter((level) => level.depth < groups);
	if (groups > 0 && groups < depth) whole.push({ depth: groups, rows: all.rowTotals, cells: all.leaf });
	return {
		...kept,
		// Matching no field below those groups, its cells are the groups' own.
		...(groups > 0 && depth <= groups ? { leaf: all.leaf, rowTotals: all.rowTotals } : {}),
		columnTotals: all.columnTotals,
		grandTotal: all.grandTotal,
		levelTotals: [...whole, ...levels],
	};
}

// withTotalsOf is a blended Top N with the totals of the same pivot without
// it: for totals that add up its cells (months shared out over weeks, or the
// pivot's own rows under a search or filter the other table lacks).
export function withTotalsOf(result, all, groups = 0) {
	const rowsOf = (part, other) => (part && other ? { ...part, rows: other.rows } : part);
	const levels = new Map((all.levelTotals || []).map((level) => [level.depth, level]));
	return {
		...result,
		columnTotals: rowsOf(result.columnTotals, all.columnTotals),
		grandTotal: rowsOf(result.grandTotal, all.grandTotal),
		...(all.blendCut ? { blendCut: true } : {}),
		...(result.levelTotals ? { levelTotals: result.levelTotals.map((level) => (level.depth <= groups && levels.has(level.depth) ? { ...level, rows: rowsOf(level.rows, levels.get(level.depth).rows), cells: rowsOf(level.cells, levels.get(level.depth).cells) } : level)) } : {}),
	};
}

// keptToOwnRows are filters that keep the other table to the values its
// matched fields take in the pivot's own result: "Region is Midwest or
// Southwest". Only plain fields (not a date's month) can be listed, and at
// most model.MaximumListValues values each.
export function keptToOwnRows(result, request, matches) {
	const mapped = new Map(matches.map((match) => [match.field, match.other]));
	const rows = result?.leaf?.rows || [];
	const filters = [];
	for (const field of [...(request?.rows || []), ...(request?.columns || [])]) {
		const other = mapped.get(field);
		if (!other || field.includes("@") || other.includes("@")) continue;
		const values = [...new Set(rows.map((row) => (row[field] === null || row[field] === undefined ? "" : String(row[field]))))];
		if (!values.length || values.length > maximumListValues) continue;
		filters.push({ column: other, operator: "in_list", value: "", values, group: `${ownRowsGroup}:${filters.length}`, groupLogic: "and" });
	}
	return filters;
}

// ownRowsGroup marks those filters, so that a scheduled file can tell them
// from the rows a Top N kept on the day (model.OwnRowsGroup).
export const ownRowsGroup = "own-rows";

// maximumListValues matches the server's bound on an "in_list" filter.
const maximumListValues = 500;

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
//
// When only the first depth row fields match, the other table's values are
// joined to the subtotals of those fields (the pivot's levelTotals, added
// where the pivot has none) and the rows below them have none of its values.
//
// keptRowsOnly, under a Top N, adds combinations only the other table has to
// the rows it keeps (a month with a target and no sales yet), but no rows.
//
// cover is which days a date filter that cuts months keeps (pivot-blend-cover.js):
// a week takes its share of those days alone.
export function blendResults(result, other, matches, depth = (result.rows || []).length, { ownRowsOnly = false, keptRowsOnly = false, cover = null } = {}) {
	const mapped = new Map(matches.map((match) => [match.field, match.other]));
	const spreadOf = new Map(matches.filter((match) => match.spread).map((match) => [match.field, match.spread]));
	const tuple = (row, names) => names.map((name) => textOf(row[name])).join("\u001f");
	const keptRows = new Map();
	const isKept = (row, fields) => {
		if (!keptRowsOnly) return true;
		const names = fields.filter((field) => (result.rows || []).includes(field));
		if (!keptRows.has(names.length)) keptRows.set(names.length, new Set((result.leaf?.rows || []).map((own) => tuple(own, names))));
		return keptRows.get(names.length).has(tuple(row, names));
	};
	const blendPart = (part, otherPart, fields) => {
		if (!part) return part;
		const keys = valueKeys(otherPart);
		const otherFields = fields.map((field) => mapped.get(field));
		const spreadAt = fields.findIndex((field) => spreadOf.has(field));
		if (spreadAt >= 0) return { ...part, rows: spreadRows(part.rows || [], otherPart?.rows || [], keys, fields, otherFields, spreadAt, spreadOf.get(fields[spreadAt]), cover), columns: withTheirColumns(part, otherPart) };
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
			// Kept to the pivot's own rows, a combination only the other table has is left out.
			if (seen.has(id) || ownRowsOnly) continue;
			const added = {};
			fields.forEach((field, index) => { added[field] = row[otherFields[index]]; });
			if (!isKept(added, fields)) continue;
			for (const key of keys) added[otherKey(key)] = row[key];
			rows.push(added);
		}
		return { ...part, rows, columns: withTheirColumns(part, otherPart) };
	};
	// The result's column list names the other table's values, which gives them
	// their headings, even in a part that holds none of them.
	const withTheirColumns = (part, otherPart) => {
		const keys = valueKeys(otherPart);
		return [...(part.columns || []), ...(otherPart?.columns || []).filter((column) => keys.includes(column.key)).map((column) => ({ ...column, key: otherKey(column.key) }))];
	};
	const namedOnly = (part, otherPart) => (part ? { ...part, columns: withTheirColumns(part, otherPart) } : part);
	const rows = result.rows || [];
	const columns = result.columns || [];
	const whole = depth >= rows.length;
	// The pivot's own cells by the fields both tables have, read or found from
	// its deeper cells when it has no such level.
	const cellFields = [...rows.slice(0, depth), ...columns];
	const ownCells = whole ? result.leaf?.rows || [] : (result.levelTotals || []).find((level) => level.depth === depth)?.cells?.rows || firstOfEach(result.leaf?.rows || [], cellFields);
	// Each subtotal level the other table has: its own level totals, and, when
	// it matches fewer row fields, its cells and row totals at that depth.
	const otherLevels = new Map((other.levelTotals || []).map((level) => [level.depth, level]));
	if (!whole) otherLevels.set(depth, { depth, rows: other.rowTotals, cells: other.leaf });
	const levels = new Map((result.levelTotals || []).map((level) => [level.depth, level]));
	const empty = { columns: [], rows: [] };
	if (!whole && ownRowsOnly && !levels.has(depth)) {
		const fields = rows.slice(0, depth);
		levels.set(depth, { depth, rows: { columns: [], rows: firstOfEach(ownCells, fields) }, cells: { columns: [], rows: ownCells } });
	}
	const levelTotals = [];
	for (let level = 1; level < rows.length; level += 1) {
		const own = levels.get(level);
		const theirs = otherLevels.get(level);
		if (!theirs) {
			if (own) levelTotals.push(own);
			continue;
		}
		const fields = rows.slice(0, level);
		levelTotals.push({
			...own,
			depth: level,
			rows: blendPart(own?.rows || empty, theirs.rows, fields),
			// Without column fields the cells are the rows.
			cells: columns.length ? blendPart(own?.cells || empty, theirs.cells, [...fields, ...columns]) : blendPart(own?.cells || empty, theirs.rows, fields),
		});
	}
	const leaf = whole ? blendPart(result.leaf, other.leaf, [...rows, ...columns]) : namedOnly(result.leaf, other.leaf);
	// Spread over weeks or days, a total of the other table's Sum or Count is
	// the sum of what its weeks were given, so it covers the same days: not
	// the whole months, which can run past the first and last week shown.
	const spreadKeys = valueKeys(other.leaf).filter(additiveKey);
	const fromWeeks = spreadOf.size && whole && !result.leaf?.truncated && spreadKeys.length
		? (part, fields) => {
			if (!part || fields.some((field) => spreadOf.has(field))) return part;
			const tuple = (row) => fields.map((name) => textOf(row[name])).join("\u001f");
			const sums = new Map();
			for (const row of leaf.rows || []) {
				const id = tuple(row);
				const sum = sums.get(id) || new Map();
				for (const key of spreadKeys) {
					if (isHidden(row[otherKey(key)]) || isHidden(sum.get(key))) {
						sum.set(key, hiddenValue);
						continue;
					}
					const value = Number(row[otherKey(key)]);
					if (row[otherKey(key)] === null || row[otherKey(key)] === undefined || row[otherKey(key)] === "" || !Number.isFinite(value)) continue;
					sum.set(key, (sum.get(key) || 0) + value);
				}
				sums.set(id, sum);
			}
			return { ...part, rows: (part.rows || []).map((row) => {
				const sum = sums.get(tuple(row));
				if (!sum) return row;
				const respread = { ...row };
				for (const key of spreadKeys) respread[otherKey(key)] = sum.has(key) ? sum.get(key) : null;
				return respread;
			}) };
		}
		: (part) => part;
	if (ownRowsOnly) {
		const cells = whole ? leaf : levelTotals.find((level) => level.depth === depth)?.cells;
		const blendCut = Boolean(result.leaf?.truncated || other.leaf?.truncated || result.levelTotals?.some((level) => level.cells?.truncated));
		const own = ownRowsTotals({ cells: cells?.rows || [], cellFields, theirs: other.leaf?.rows || [], mapped, spreadOf, keys: valueKeys(other.leaf), cut: blendCut, cover });
		return {
			...result,
			leaf,
			rowTotals: whole ? own(blendPart(result.rowTotals, other.rowTotals, rows), rows) : namedOnly(result.rowTotals, other.rowTotals),
			columnTotals: own(blendPart(result.columnTotals, other.columnTotals, columns), columns),
			grandTotal: own(blendPart(result.grandTotal, other.grandTotal, []), []),
			...(levelTotals.length ? { levelTotals: levelTotals.map((level) => (level.depth > depth ? level : { ...level, rows: own(level.rows, rows.slice(0, level.depth)), cells: own(level.cells, [...rows.slice(0, level.depth), ...columns]) })) } : {}),
			...(blendCut ? { blendCut } : {}),
		};
	}
	return {
		...result,
		leaf,
		rowTotals: fromWeeks(whole ? blendPart(result.rowTotals, other.rowTotals, rows) : namedOnly(result.rowTotals, other.rowTotals), rows),
		columnTotals: fromWeeks(blendPart(result.columnTotals, other.columnTotals, columns), columns),
		grandTotal: fromWeeks(blendPart(result.grandTotal, other.grandTotal, []), []),
		...(levelTotals.length ? { levelTotals: levelTotals.map((level) => ({ ...level, rows: fromWeeks(level.rows, rows.slice(0, level.depth)), cells: fromWeeks(level.cells, [...rows.slice(0, level.depth), ...columns]) })) } : {}),
	};
}

// firstOfEach is the values of some fields in rows, each combination once.
function firstOfEach(rows, fields) {
	const seen = new Map();
	for (const row of rows) {
		const id = fields.map((name) => textOf(row[name])).join("\u001f");
		if (!seen.has(id)) seen.set(id, Object.fromEntries(fields.map((name) => [name, row[name]])));
	}
	return [...seen.values()];
}

// ownRowsTotals makes the other table's totals cover the pivot's own rows
// alone, where a search or a filter that table lacks leaves some out: a month
// with a target and no sales of the restaurant is no row, so no total has its
// target. A group whose every row of the other table has a cell keeps that
// table's own total. In any other a Sum or Count adds up its cells, a Min or
// Max is the smallest or largest of them, and an average, distinct count or
// ratio is blank, as it cannot be worked out from them. So is any total when
// the cells were cut short. The file does the same (pivot_compare_own.go).
function ownRowsTotals({ cells, cellFields, theirs, mapped, spreadOf, keys, cut, cover = null }) {
	const spreadField = cellFields.find((field) => spreadOf.has(field));
	const monthsOf = (row) => {
		if (!spreadField) return [""];
		const start = Date.parse(`${String(row[spreadField] ?? "").slice(0, 10)}T00:00:00Z`);
		if (!Number.isFinite(start)) return [];
		const last = new Date(start + (spreadOf.get(spreadField) === "week" ? 6 : 0) * dayMs);
		return [...new Set([new Date(start), last].map((day) => day.toISOString().slice(0, 7)))];
	};
	const ownId = (row, fields, month) => fields.map((field) => (field === spreadField ? month : textOf(row[field]))).join("\u001f");
	const theirId = (row, fields) => fields.map((field) => (field === spreadField ? monthOf(row[mapped.get(field)]) : textOf(row[mapped.get(field)]))).join("\u001f");
	return (part, fields) => {
		if (!part || fields.length === cellFields.length) return part;
		const expected = new Map();
		for (const row of theirs) {
			const id = theirId(row, fields);
			if (!expected.has(id)) expected.set(id, []);
			expected.get(id).push(theirId(row, cellFields));
		}
		const groups = new Map();
		for (const cell of cells) {
			const id = ownId(cell, fields, textOf(cell[spreadField]));
			const group = groups.get(id) || { cells: [], covered: new Set(), months: new Set() };
			group.cells.push(cell);
			for (const month of monthsOf(cell)) {
				group.months.add(month);
				group.covered.add(ownId(cell, cellFields, month));
			}
			groups.set(id, group);
		}
		return { ...part, rows: (part.rows || []).map((row) => {
			const group = groups.get(ownId(row, fields, textOf(row[spreadField])));
			const complete = !cut && group && [...group.months].every((month) => (expected.get(ownId(row, fields, month)) || []).every((id) => group.covered.has(id)));
			const covered = { ...row };
			for (const key of keys) {
				const name = otherKey(key);
				const adds = additiveKey(key);
				if (complete && (!spreadField || !adds)) continue;
				if (group?.cells.some((cell) => isHidden(cell[name]))) {
					covered[name] = adds || /^__aggregate__(min|max)__/.test(key) ? hiddenValue : null;
					continue;
				}
				const values = (group?.cells || []).map((cell) => cell[name]).filter((value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)));
				if (cut || !values.length) covered[name] = null;
				else if (adds) covered[name] = spreadField ? values.reduce((sum, value) => sum + Number(value), 0) : 0 - difference(0, values);
				// A month the date filter cuts has none, so neither has the group.
				else if (cover && !spreadField) covered[name] = null;
				else if (/^__aggregate__(min|max)__/.test(key)) covered[name] = values.map(Number).reduce((left, right) => (key.startsWith("__aggregate__min") ? Math.min(left, right) : Math.max(left, right)));
				else covered[name] = null;
			}
			return covered;
		}) };
	};
}

const dayMs = 86400000;
const monthOf = (value) => String(value ?? "").slice(0, 7);
// additiveKey is a value that adds up over days (a Sum or Count), so a month's
// is shared out by days; any other (an Average, a Max) holds for each day.
const additiveKey = (key) => /^__aggregate__(sum|count)__/.test(key);

// spreadRows gives each week or day of the pivot the other table's values by
// month: a Sum or Count shared out by the days of each month it covers (a week
// across Sep and Oct takes 3/30 of September's and 4/31 of October's), any
// other value the average over its days. A month the pivot shows no week of
// is not added as a row, as it has no week to be shown in.
function spreadRows(rows, otherRows, keys, fields, otherFields, at, bucket, cover = null) {
	const keyOf = (values) => values.join("\u001f");
	const byMonth = new Map(otherRows.map((row) => [keyOf(otherFields.map((name, index) => (index === at ? monthOf(row[name]) : textOf(row[name])))), row]));
	const days = bucket === "week" ? 7 : 1;
	return rows.map((row) => {
		const start = Date.parse(`${String(row[fields[at]] ?? "").slice(0, 10)}T00:00:00Z`);
		if (!Number.isFinite(start)) return row;
		const sums = new Map();
		const counts = new Map();
		for (let offset = 0; offset < days; offset += 1) {
			const day = new Date(start + offset * dayMs);
			if (cover && !cover.covers(day.getTime())) continue;
			const month = day.toISOString().slice(0, 7);
			const match = byMonth.get(keyOf(fields.map((field, index) => (index === at ? month : textOf(row[field])))));
			if (!match) continue;
			const monthDays = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
			for (const key of keys) {
				if (match[key] === null || match[key] === undefined || match[key] === "") continue;
				if (isHidden(match[key]) || isHidden(sums.get(key))) {
					sums.set(key, hiddenValue);
					continue;
				}
				const value = Number(match[key]);
				if (!Number.isFinite(value)) continue;
				sums.set(key, (sums.get(key) || 0) + (additiveKey(key) ? value / monthDays : value));
				counts.set(key, (counts.get(key) || 0) + 1);
			}
		}
		if (!sums.size) return row;
		const blended = { ...row };
		for (const [key, sum] of sums) blended[otherKey(key)] = additiveKey(key) || isHidden(sum) ? sum : sum / counts.get(key);
		return blended;
	});
}

// requestRowRule points a pivot's ranking at its value among the values the
// request sends, which leave out repeats and other tables' values. A ranking
// by another table's value is not sent, as this table's query cannot rank by
// it; nor is a Top N or value filter on a value shown as something other than
// its amount (a % difference from the target), which Snowflake would rank by
// the amount. Those keep their rows in the browser (keepShownRows).
export function requestRowRule(pivot, measures, keyOf) {
	// Other is drawn from the result, so the query carries it only for an Other
	// row in each group, which needs the groups' own totals and counts.
	// It never carries the order a Top N's kept rows are shown in, which is drawn here.
	const { other, shownDirection, ...rule } = pivot.rowRule || {};
	if (!pivot.rowRule) return undefined;
	const ranked = pivot.measures[rule.measureIndex];
	if (!ranked) return rule;
	if (otherInGroups(pivot)) rule.other = true;
	const keepsSome = rule.limit > 0 || Boolean(rule.operator);
	if (keepsSome && ranked.showAs && ranked.showAs !== "normal") return undefined;
	const index = measures.findIndex((measure) => keyOf(measure) === keyOf(ranked));
	return index < 0 ? undefined : { ...rule, measureIndex: index };
}
