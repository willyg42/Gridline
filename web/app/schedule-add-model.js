// What a sheet added to a scheduled export would send that the schedule does
// not send now, in plain words, for the question before it is added: another
// table, rows its sheets leave out, the rows themselves beside totals, and
// columns. Pure functions over plain data.
import { groupedFilters } from "./filter-model.js";
import { splitDimension } from "./field-keys.js";
import { listed, rowsText } from "./schedule-change-model.js";

const list = (value) => (Array.isArray(value) ? value : []);
const same = (one, other) => String(one || "").toLowerCase() === String(other || "").toLowerCase();

// readsOf are the tables an export reads, each with what it keeps of it:
// { source, query, detail, columns }. `detail` says it writes the rows and not
// only totals of them, and `columns` is null for every column of the table.
function readsOf(request) {
	const { pivot } = request;
	if (!pivot) return [{ source: request.source, query: request, detail: true, columns: list(request.columns).length ? list(request.columns) : null }];
	const read = (query, fields) => ({ source: query.source, query, detail: false, columns: [...new Set([...fields, ...list(query.measures).flatMap((measure) => [measure.column, measure.denominator])].filter(Boolean).map((key) => splitDimension(key).column))] });
	const compare = request.pivotOptions?.compare;
	return [read(pivot, [...list(pivot.rows), ...list(pivot.columns)]), ...(compare?.source ? [read(compare, [])] : [])];
}

// partsOf are a schedule's exports, but for one a restriction holds back.
const partsOf = (schedule) => [schedule, ...list(schedule.sheets)].filter((part) => part.request && !part.leftOut?.whole).map((part) => part.request);

const conditions = (query) => groupedFilters([...list(query.filters), ...list(query.pivotFilters)]).flatMap(({ logic, entries }) => {
	const each = entries.map(({ filter: { group, groupLogic, ...filter } }) => (void group, void groupLogic, JSON.stringify(Object.entries(filter).filter(([, value]) => value !== "" && value !== undefined && value !== null && value !== false).sort(([a], [b]) => (a < b ? -1 : 1)))));
	return logic === "or" ? [each.sort().join(" or ")] : each;
});

// within says whether every row `inner` keeps is sure to be one `outer`
// keeps: it has all of its conditions, and its search.
export function within(inner, outer) {
	const kept = new Set(conditions(inner));
	const searched = (query) => JSON.stringify([query.search || "", query.search ? [...list(query.searchColumns)].sort() : []]);
	return conditions(outer).every((condition) => kept.has(condition)) && (!outer.search || searched(inner) === searched(outer));
}

// addedLines say what `after`, an export about to become one more sheet of
// `schedule`, sends that the schedule does not send now, a sentence each;
// empty when it is all there already. `rows` is how many rows it has, when
// that is known, `labelOf` names a column, `columnOf` gives it ({ label, type })
// and `withheld` says of one that its filters' values are not told.
export function addedLines(schedule, after, { labelOf = (key) => key, columnOf = (key) => ({ label: labelOf(key) }), withheld, rows = null, formatNumber = String } = {}) {
	const now = partsOf(schedule).flatMap(readsOf);
	const count = Number.isFinite(rows) && rows !== null ? ` (${formatNumber(rows)} ${rows === 1 ? "row" : "rows"})` : "";
	const kept = (query) => rowsText(query, columnOf, { withheld });
	const lines = [];
	readsOf(after).forEach((read, index) => {
		const table = String(read.source || "").split(".").at(-1);
		const have = now.filter((part) => same(part.source, read.source));
		const text = kept(read.query);
		// Only the rows themselves are counted, not what a pivot sums up.
		const many = index === 0 && read.detail ? count : "";
		const covers = text ? `only rows where ${text}${many}` : `every row${many}, with no filter`;
		const wrote = read.detail ? "" : "totals of ";
		if (!have.length) {
			lines.push(`It adds the table ${table}, which ${schedule.name} does not send now: ${wrote}${covers}.`);
			if (read.columns) lines.push(`Its columns are ${listed(read.columns.map(labelOf))}.`);
			return;
		}
		// Rows already sent only as totals are no answer for the rows themselves,
		// nor is a column that another sheet has of fewer rows.
		const alike = read.detail && have.some((part) => part.detail) ? have.filter((part) => part.detail) : have;
		const covering = alike.filter((part) => within(read.query, part.query));
		if (!covering.length) {
			const before = [...new Set(alike.map((part) => kept(part.query)))].map((each) => `rows where ${each}`);
			lines.push(`It sends ${wrote}${covers}. Now ${schedule.name} sends only ${listed(before)}.`);
		}
		if (read.detail && !have.some((part) => part.detail)) lines.push(`It sends the rows of ${table} themselves${many}. Now ${schedule.name} sends only totals of them.`);
		const beside = covering.length ? covering : have;
		if (beside.some((part) => !part.columns)) return;
		const sent = new Set(beside.flatMap((part) => part.columns));
		const elsewhere = have.some((part) => !part.columns || (!beside.includes(part) && read.columns?.some((key) => !sent.has(key) && part.columns.includes(key))));
		const more = read.columns ? read.columns.filter((key) => !sent.has(key)) : null;
		if (!more) lines.push(`It sends every column of ${table}.`);
		else if (more.length) lines.push(`It also sends ${listed(more.map(labelOf))}, which ${schedule.name} does not send now${elsewhere ? " for all these rows" : ""}.`);
	});
	return lines;
}
