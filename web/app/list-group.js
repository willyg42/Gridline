// The cells of a grouped summary (GROUPBY, PIVOTBY) from the pivot the
// warehouse answered it with: the groups in order, the totals the warehouse
// worked out, and a heading row when asked. A summary that is cut has no total
// row, and one that cannot be ordered or laid out from what was read is
// refused rather than guessed. Pure functions.
import { aggregateKey, calendarOrder } from "./globals.js";
import { maximumListColumns, maximumListRows } from "./list-formula.js";

// How many groups are read of a summary, to order them and to say how many
// there are; the browser keeps only the rows it shows.
export const summaryGroupsRead = 25_000;

// summaryRequest is the structured pivot a summary asks (never SQL), with the
// table's source, filters and calculated columns as `query` has them.
export function summaryRequest(query, plan) {
	const { rows, columns, values, function: summarize } = plan.group;
	return {
		source: query.source, search: "", filters: query.filters, calculatedColumns: query.calculatedColumns,
		rows, columns, measures: values.map((column) => ({ column, function: summarize })), limit: summaryGroupsRead,
	};
}

export class SummaryRefusal extends Error {
	constructor(summary, detail) {
		super(summary);
		this.detail = detail;
	}
}

const narrow = "Narrow it with the filter_array argument, or use a pivot of the table.";
const count = (value) => value.toLocaleString("en-US");
const folded = (value) => String(value ?? "").trim().toLowerCase();
const label = (value) => (value === null || value === undefined ? "" : value);
const tuple = (row, fields) => JSON.stringify(fields.map((field) => row[field] ?? null));

function compareValues(left, right) {
	const blank = (value) => value === null || value === undefined || value === "";
	if (blank(left) || blank(right)) return Number(blank(left)) - Number(blank(right));
	const numbers = [Number(left), Number(right)];
	return numbers.every(Number.isFinite) ? numbers[0] - numbers[1] : folded(left).localeCompare(folded(right));
}

// orderFor is the custom or calendar order of a field's labels, or null.
function orderFor(field, lines, orderOf) {
	const given = orderOf(field);
	const values = () => lines.map((line) => line[field]);
	const order = given ?? (values().every((value) => value === null || value === undefined || typeof value === "string") ? calendarOrder(values()) : null);
	return order?.length ? new Map(order.map((value, place) => [folded(value), place])) : null;
}

// inOrder puts lines, which come in the order of their labels, in the order
// asked: listed values of a custom order first, then by label, turned round
// when descending, or by a figure with blanks last.
function inOrder(lines, fields, sort, figureAt, orderOf) {
	const orders = fields.map((field) => orderFor(field, lines, orderOf));
	const custom = orders.some(Boolean);
	const placed = (order, value) => order.get(folded(value)) ?? order.size;
	let sorted = lines;
	if (custom) {
		// Where each label first stands keeps the order of those not listed.
		const firsts = fields.map(() => new Map());
		lines.forEach((line, at) => fields.forEach((_, level) => { const key = tuple(line, fields.slice(0, level + 1)); if (!firsts[level].has(key)) firsts[level].set(key, at); }));
		sorted = [...lines].sort((left, right) => {
			for (let level = 0; level < fields.length; level += 1) {
				const [one, two] = [left, right].map((line) => tuple(line, fields.slice(0, level + 1)));
				if (one === two) continue;
				const order = orders[level];
				return (order ? placed(order, left[fields[level]]) - placed(order, right[fields[level]]) : 0) || firsts[level].get(one) - firsts[level].get(two);
			}
			return 0;
		});
	}
	const column = Math.abs(sort) - 1;
	if (column >= fields.length && figureAt) {
		const way = sort < 0 ? -1 : 1;
		return [...sorted].sort((left, right) => {
			const [one, two] = [left, right].map((line) => figureAt(line, column));
			const blank = [one, two].map((value) => value === null || value === undefined);
			return blank[0] || blank[1] ? Number(blank[0]) - Number(blank[1]) : way * compareValues(one, two);
		});
	}
	if (sort >= 0) return sorted;
	// Largest label first; the rows within one keep their order.
	const groups = new Map();
	for (const line of sorted) {
		const key = tuple(line, fields.slice(0, 1));
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(line);
	}
	return [...groups.values()].reverse().flat();
}

// reordered says whether a summary's rows are wanted in another order than the
// warehouse reads them in, which needs every one of them.
const reordered = (lines, fields, sort, orderOf) => sort !== 1 || fields.some((field) => orderFor(field, lines, orderOf));

const needsAll = () => new SummaryRefusal(`has more than ${count(summaryGroupsRead)} groups, too many to put in the order asked.`, narrow);

// summaryAnswer is { columns: [{ key, label, type }], rows: [[value]], more,
// total } of a summary, as a list's answer is. `result` is the pivot's,
// `labelOf(key)` a column's heading and `orderOf(key)` its custom order.
export function summaryAnswer(plan, result, { labelOf, orderOf = () => undefined }) {
	const { rows: fields, columns: across, values, function: summarize, headers, rowTotals, columnTotals, rowSort, columnSort } = plan.group;
	const pivot = across.length > 0;
	const keys = values.map((column) => aggregateKey({ column, function: summarize }));
	const typeIn = (part, key) => (part.columns || []).find((column) => column.key === key)?.type || "";
	const fieldColumn = (part) => (field) => ({ key: field, label: labelOf(field), type: typeIn(part, field) });
	const valueType = (key) => (summarize === "count" ? "number" : typeIn(result.grandTotal, key) || typeIn(result.rowTotals, key) || "number");
	const grand = result.grandTotal.rows[0] || {};
	const labelled = (line) => fields.map((field) => label(line[field]));
	const totalLabels = fields.map((_, at) => (at ? "" : "Total"));

	const lines = pivot ? result.rowTotals : result.leaf;
	if (!lines.rows.length) return { columns: fields.map(fieldColumn(lines)), rows: [], more: false, total: 0 };
	const truncated = Boolean(lines.truncated);
	if (truncated && reordered(lines.rows, fields, rowSort, orderOf)) throw needsAll();

	let columns;
	let headings = [];
	let cellsOf;
	let totalCells;
	if (!pivot) {
		columns = [...fields.map(fieldColumn(lines)), ...values.map((column, at) => ({ key: keys[at], label: labelOf(column), type: valueType(keys[at]) }))];
		cellsOf = (line) => keys.map((key) => line[key] ?? "");
		totalCells = keys.map((key) => grand[key] ?? "");
		if (headers) headings = [columns.map((column) => column.label)];
	} else {
		const [field] = across;
		const [key] = keys;
		const totals = result.columnTotals;
		const room = maximumListColumns - fields.length - (columnTotals ? 1 : 0);
		if (totals.truncated || totals.rows.length > room) {
			throw new SummaryRefusal(`makes ${totals.truncated ? "too many" : count(totals.rows.length)} columns, one for each ${labelOf(field)}, and ${room} fit.`, "Swap the row and column fields, narrow it with filter_array, or use a pivot of the table.");
		}
		const found = inOrder(totals.rows, across, columnSort, null, orderOf);
		const names = found.map((line) => tuple(line, across));
		const cells = new Map(result.leaf.rows.map((line) => [tuple(line, [...fields, field]), line[key]]));
		cellsOf = (line) => {
			const own = found.map((column) => cells.get(tuple({ ...line, [field]: column[field] }, [...fields, field])) ?? "");
			return columnTotals === 0 ? own : columnTotals < 0 ? [line[key] ?? "", ...own] : [...own, line[key] ?? ""];
		};
		const columnKeys = columnTotals === 0 ? names : columnTotals < 0 ? ["total", ...names] : [...names, "total"];
		columns = [...fields.map(fieldColumn(lines)), ...columnKeys.map((name) => ({ key: name, label: name, type: valueType(key) }))];
		const titles = found.map((line) => label(line[field]));
		headings = [[...fields.map((each) => (headers ? labelOf(each) : "")), ...(columnTotals === 0 ? titles : columnTotals < 0 ? ["Total", ...titles] : [...titles, "Total"])]];
		totalCells = found.map((column) => column[key] ?? "");
		if (columnTotals < 0) totalCells.unshift(grand[key] ?? "");
		if (columnTotals > 0) totalCells.push(grand[key] ?? "");
	}

	const figureAt = (line, column) => (pivot ? line[keys[0]] : line[keys[column - fields.length]]);
	const sorted = inOrder(lines.rows, fields, rowSort, figureAt, orderOf);
	let shown = sorted.slice(0, maximumListRows);
	// A cut read of the cells ends part way through a row: that row and those
	// after it are not shown.
	if (pivot && result.leaf.truncated) {
		if (reordered(lines.rows, fields, rowSort, orderOf)) throw needsAll();
		const last = tuple(result.leaf.rows.at(-1) || {}, fields);
		const at = shown.findIndex((line) => tuple(line, fields) === last);
		if (at >= 0) shown = shown.slice(0, at);
	}
	let more = truncated || shown.length < sorted.length;
	const total = truncated ? result.leaf.groups ?? null : sorted.length;
	let body = shown.map((line) => [...labelled(line), ...cellsOf(line)]);
	// No total is put under a list that does not show every row it is of.
	if (rowTotals && !more) {
		const line = [...totalLabels, ...totalCells];
		body = rowTotals < 0 ? [line, ...body] : [...body, line];
	}
	let rows = [...headings, ...body];
	if (plan.take !== null) {
		if (plan.take < rows.length) more = false;
		rows = rows.slice(0, plan.take);
	}
	return { columns, rows, more, total, shown: shown.length };
}
