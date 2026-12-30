// The session's run history, apart from the DOM: each run is the definition a
// result was read with and what came back (when, how long, how many, the
// Snowflake query ID). Results themselves are never kept, only definitions,
// so the list stays small and returning to a run asks Snowflake again.
import { describeSort } from "./sort-model.js";
import { describeFilter } from "./filter-model.js";
import { uniqueRowsColumn } from "./unique-rows-model.js";
import { outcomeText } from "./scheduled-exports-model.js";
import { leafCap } from "./pivot-limits.js";

export const runHistoryLimit = 50;

// How long after its last read a job of many reads may go on as one entry.
const gatherMs = 60_000;

// usualCellLimit is a pivot's cell limit unless another is chosen (maximumLeafCells).
export const usualCellLimit = 500;

// runKey is what makes two runs the same view. A warehouse question (a
// count, statistics, a whole-column total) is also told apart by what it was,
// and a run that failed from one that came back.
export function runKey(run) {
	// Each file made in the browser is its own entry, never folded into the last.
	if (run.kind === "change") return run.id;
	return JSON.stringify([run.kind, run.definition, run.pivot || null, run.kind === "question" ? [run.question, ...(run.columns || []), ...(Number.isFinite(run.row) ? [run.row] : []), ...(run.range ? [`${run.range.from}-${run.range.to}`] : []), ...(run.when ? [JSON.stringify(run.when)] : []), ...(run.share === undefined ? [] : [`share ${run.share}`]), ...(run.spread ? ["spread"] : []), ...(run.nth ? [`nth ${run.nth.count} ${run.nth.largest}`] : []), ...(run.distinct ? ["distinct"] : []), ...(run.several || run.by ? [`${run.several || 1} by ${run.by}`] : []), ...(run.of ? [`${run.of.source} ${run.of.sheet}`] : [])].join("|") : null, Boolean(run.failed), Boolean(run.cancelled), ...(run.kind === "export" ? [run.at] : [])]);
}

// warehouseQuestions name the questions, other than reading rows or building
// a pivot, that Gridline asks Snowflake about a table.
const warehouseQuestions = [
	[/^\/api\/v1\/column-statistics(?:[?]|$)/, "Column statistics"],
	[/^\/api\/v1\/distinct-values(?:[?]|$)/, "List of values"],
	[/^\/api\/v1\/matching-count(?:[?]|$)/, "Count of matching rows"],
	[/^\/api\/v1\/counts?(?:[?]|$)/, "Count of all rows"],
	[/^\/api\/v1\/row-diff(?:[?]|$)/, "Row comparison"],
	[/^\/api\/v1\/query-sessions\/[^/]+\/totals(?:[?]|$)/, "Whole-column total"],
	[/^\/api\/v1\/query-sessions\/[^/]+\/rank(?:[?]|$)/, "Ranking"],
	[/^\/api\/v1\/query-sessions\/[^/]+\/lookup(?:[?]|$)/, "Lookup"],
	[/^\/api\/v1\/query-sessions\/[^/]+\/find(?:[?]|$)/, "Find"],
	[/^\/api\/v1\/query-sessions\/[^/]+\/data-edge(?:[?]|$)/, "Jump to the last row"],
];

// questionFor names the warehouse question a request asks, or "" for one the
// history does not list (rows and pivots are listed as views).
export function questionFor(url) {
	const path = String(url || "");
	return warehouseQuestions.find(([pattern]) => pattern.test(path))?.[1] || "";
}

// withRun puts a run at the top. Running the same view again (a refresh)
// updates the top entry instead of adding one, and counts the repeat. A job of
// many reads that reports each (`gathered`: pages a formula reads, a search
// that goes on) is one entry while it goes on, with all its reads and time.
export function withRun(list, run, limit = runHistoryLimit) {
	const [latest, ...rest] = list;
	if (latest && runKey(latest) === runKey(run)) {
		if (run.gathered) {
			if (Date.parse(run.at) - Date.parse(latest.at) > gatherMs) return [{ ...run, repeats: 1 }, ...list].slice(0, limit);
			const added = [latest.elapsedMs, run.elapsedMs].filter(Number.isFinite);
			return [{
				...latest, ...run, ...(latest.id ? { id: latest.id } : {}), repeats: 1,
				elapsedMs: added.length ? added.reduce((sum, value) => sum + value, 0) : undefined,
				pages: (latest.pages || 1) + (run.pages || 1),
				queryId: joinedQueryIds([latest.queryId, run.queryId]),
			}, ...rest];
		}
		return [{ ...latest, ...run, ...(latest.id ? { id: latest.id } : {}), rows: run.rows ?? latest.rows, repeats: (latest.repeats || 1) + 1 }, ...rest];
	}
	return [{ ...run, repeats: 1 }, ...list].slice(0, limit);
}

// joinedQueryIds lists the queries of one job of several, the first of them
// when there are very many.
export const joinedQueryIds = (ids) => ids.flatMap((id) => String(id || "").split(", ")).filter(Boolean).slice(0, 100).join(", ");

// withRows notes the row count of the latest run once it is known (the exact
// count arrives after the rows), when the latest run is still the view shown.
export function withRows(list, key, rows) {
	const [latest, ...rest] = list;
	if (!latest || runKey(latest) !== key || latest.rows === rows) return list;
	return [{ ...latest, rows }, ...rest];
}

// pivotVariant words what tells two pivots of the same fields apart: "Top 10",
// "Bottom 5 Restaurant", "value filter", "with Other", "2,000-cell limit".
function pivotVariant(pivot, labelOf) {
	const rule = pivot?.rowRule;
	const parts = [];
	if (rule?.limit > 0) {
		const field = rule.field && (pivot.rows?.length || 0) > 1 ? ` ${labelOf(rule.field)}` : "";
		parts.push(`${rule.direction === "asc" ? "Bottom" : "Top"} ${rule.limit}${field}`);
	}
	if (rule?.operator) parts.push("value filter");
	if (rule?.other && (rule.limit > 0 || rule.operator)) parts.push("with Other");
	// The usual limit is not stored with the pivot, but it applied all the same.
	// Past 25,000 cells, only as many as its values allow are read (pivot-draft.js).
	const limit = Number.isFinite(pivot?.leafLimit) && pivot.leafLimit > 0 ? (pivot.leafLimit > usualCellLimit && pivot.measures?.length ? leafCap(pivot) : pivot.leafLimit) : usualCellLimit;
	parts.push(`${limit.toLocaleString("en-US")}-cell limit`);
	return parts;
}

// aggregateText names what a total asked for: with a share of the numbers, the
// value they are at or below; how spread out they are; or the nth of them.
function aggregateText({ share, spread, nth, distinct }, usual) {
	if (distinct) return "Different values";
	if (spread) return "Standard deviation and variance";
	if (nth) return `${ordinal(nth.count)}${nth.largest ? "largest" : "smallest"}`;
	if (share === undefined) return usual;
	const named = { 0: "Smallest", 0.25: "First quartile", 0.5: "Median", 0.75: "Third quartile", 1: "Largest" };
	return named[share] || `Percentile ${share}`;
}

// ordinal is "" for the first (the largest), else "2nd ", "3rd ", "11th ".
function ordinal(count) {
	if (count === 1) return "";
	const ending = count % 100 >= 11 && count % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[count % 10] || "th";
	return `${count.toLocaleString("en-US")}${ending} `;
}

const count = (value) => value.toLocaleString("en-US");

const comparisons = { ">": "is more than", ">=": "is at least", "<": "is less than", "<=": "is at most", "=": "is", "<>": "is not" };

// criterionText words a condition written as SUMIFS takes it: "Region is West",
// "Net sales is more than 1000", "Status is blank".
export function criterionText(label, criterion) {
	const [, operator, value] = /^(>=|<=|<>|[><=])?([\s\S]*)$/.exec(String(criterion ?? ""));
	return `${label} ${comparisons[operator || "="]} ${value === "" ? "blank" : value}`;
}

// conditionalTotalText words a total with conditions, as SUMIFS and COUNTIFS
// ask it: "Total of Net sales where Region is West and Year is 2024". Counting
// rows names no column of its own, so it comes with the first condition's,
// which is not one to add up.
function conditionalTotalText({ columns = [], when, ...asked }, labelFor, columnFor, conditionText) {
	const counts = aggregateText(asked, "") === "" && columns.length === 1 && columns[0] === when[0].column && !["number", "currency", "percent", "integer"].includes(columnFor(columns[0])?.type);
	const what = counts ? "Count of rows" : `${aggregateText(asked, "Total")} of ${columns.map(labelFor).join(", ")}`;
	return `${what} where ${when.map((condition) => conditionText(condition, labelFor(condition.column))).join(" and ")}`;
}

// rangeTotalText words a total of a stretch of rows: "Total of Transactions,
// F5000:F6987 (1,988 rows)".
function rangeTotalText({ range, columns, ...asked }, labelFor) {
	const rows = range.to - range.from + 1;
	const of = columns?.length ? ` of ${columns.map(labelFor).join(", ")}` : "";
	return `${aggregateText(asked, "Total")}${of}, ${range.reference ? `${range.reference} ` : `rows ${count(range.from)}–${count(range.to)} `}(${count(rows)} ${rows === 1 ? "row" : "rows"})`;
}

function searchedIn(columns, labelFor) {
	if (!columns?.length) return "";
	const more = columns.length > 4 ? columns.length - 3 : 0;
	const named = columns.slice(0, more ? 3 : 4).map(labelFor);
	return ` in ${more ? `${named.join(", ")} and ${more} more columns` : [named.slice(0, -1).join(", "), named.at(-1)].filter(Boolean).join(" and ")}`;
}

// describeRun names a run the way the chips above the grid do. An entry kept
// from an earlier session, or a change, comes with its words. `filterText` and
// `searchText` word its conditions otherwise, as keptRun does.
export function describeRun(run, labelFor, columnFor = () => null, { filterText = describeFilter, searchText = (search) => `Search "${search}"`, conditionText = ({ criterion }, label) => criterionText(label, criterion) } = {}) {
	if (run.kept || run.kind === "change") return run.text;
	if (run.kind === "scheduled") return `${run.runNow ? "Run now" : "Scheduled export"} "${run.name}"${run.runBy ? ` by ${run.runBy}` : ""}`;
	// A file made in the browser, with no warehouse query: what it held.
	if (run.kind === "export") return run.text;
	// The whole table's count does not depend on the worksheet's filters or
	// search, so they are not named beside it.
	if (run.kind === "question" && run.question === "Count of all rows") return run.question;
	const { definition = {} } = run;
	const parts = [];
	// A total names the columns it added up: "Whole-column total of Net sales".
	if (Number.isFinite(run.row)) parts.push(`${run.question} ${run.row.toLocaleString("en-US")}`);
	// Of part of a column, it names the range and its rows.
	else if (run.range) parts.push(rangeTotalText(run, labelFor));
	else if (run.question === "Lookup" && run.by?.length) parts.push(`Lookup${run.several ? ` of ${count(run.several)} values` : ""} in ${run.by.map(labelFor).join(", ")}`);
	else if (run.several) parts.push(`${count(run.several)} totals of ${(run.columns || []).map(labelFor).join(", ")} in one query, by ${run.by.map(labelFor).join(", ")}`);
	else if (run.when?.length) parts.push(conditionalTotalText(run, labelFor, columnFor, conditionText));
	else if (aggregateText(run, "")) parts.push(`${aggregateText(run)} of ${(run.columns || []).map(labelFor).join(", ")}`);
	else if (run.kind === "question") parts.push(run.columns?.length ? `${run.question} of ${run.columns.map(labelFor).join(", ")}` : run.question);
	// Read from another worksheet's table, by a formula.
	if (run.of?.sheet) parts.push(`from ${run.of.sheet}`);
	// Asked of the whole table while a search or filter narrowed the view.
	if (run.wholeTable) parts.push("whole table");
	// Unique rows sort by their count as "Rows", never the internal column.
	const labelOf = (key) => (key === uniqueRowsColumn ? "Rows" : labelFor(key));
	if (definition.unique) parts.push("Unique rows");
	if (run.kind === "pivot") {
		const rows = (run.pivot?.rows || []).map(labelOf).join(", ");
		const columns = (run.pivot?.columns || []).map(labelOf).join(", ");
		const values = run.pivot?.measures?.length || 0;
		parts.push(`Pivot${rows ? ` by ${rows}` : ""}${columns ? ` across ${columns}` : ""}${values ? ` · ${values} value${values === 1 ? "" : "s"}` : ""}`);
		// Variants of one layout are told apart by their Top N, Other and cell limit.
		parts.push(...pivotVariant(run.pivot, labelOf));
		for (const filter of run.pivot?.filters || []) parts.push(filterText(filter, columnFor(filter.column)));
	}
	const sort = describeSort(definition, labelOf);
	if (sort && (run.kind === "rows" || run.range || Number.isFinite(run.row))) parts.push(`sorted by ${sort}`);
	for (const filter of definition.filters || []) parts.push(filterText(filter, columnFor(filter.column)));
	// A search of certain columns finds other rows than one of them all.
	if (definition.search) parts.push(`${searchText(definition.search)}${searchedIn(definition.searchColumns, labelOf)}`);
	const text = parts.join(" · ");
	return text ? text[0].toUpperCase() + text.slice(1) : "All rows";
}

const dated = (at) => {
	const date = new Date(at);
	return Number.isNaN(date.getTime()) ? "" : `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${clock(at)}`;
};

// scheduledRuns lists the runs of the scheduled exports that read one of
// `sources` (a table's source, as a connected table names it), as Query
// history entries: each schedule keeps its latest runs on the server.
export function scheduledRuns(schedules, sources) {
	const wanted = new Set((sources || []).filter(Boolean));
	const runs = [];
	for (const schedule of schedules || []) {
		const source = schedule?.request?.pivot?.source || schedule?.request?.source || "";
		if (!wanted.has(source)) continue;
		// Who set it up: the Snowflake user of its connection ("ACME as ANA").
		const runBy = String(schedule.connection || "").split(" as ").at(1) || "";
		for (const run of schedule.runs || []) {
			const failed = String(run.outcome || "").startsWith("Failed");
			runs.push({
				kind: "scheduled",
				name: schedule.name,
				source,
				at: run.at,
				elapsedMs: Number.isFinite(run.durationMs) ? run.durationMs : undefined,
				rows: failed ? undefined : run.rows,
				queryId: run.queryId || "",
				outcome: run.outcome || "",
				...(run.runNow ? { runNow: true } : {}),
				...(runBy ? { runBy } : {}),
				...(run.file ? { file: run.file } : {}),
				...(run.emailed ? { emailed: run.emailed } : {}),
				...(failed ? { failed: String(run.outcome).replace(/^Failed:\s*/, "") } : {}),
			});
		}
	}
	return runs;
}

// byTime orders runs newest first.
export function byTime(runs) {
	const time = (run) => {
		const at = Date.parse(run.at);
		return Number.isNaN(at) ? 0 : at;
	};
	return [...runs].sort((left, right) => time(right) - time(left));
}

const clock = (at) => {
	const date = new Date(at);
	return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

// runFacts are the short facts shown under a run's name. `credits` turns its
// warehouse time into an estimate ("" when the warehouse size is unknown).
export function runFacts(run, credits = () => "") {
	// A scheduled run may be from another day: it gives the date too.
	const facts = [run.kind === "scheduled" || run.kept ? dated(run.at) : clock(run.at)];
	if (run.kind === "change") return [...facts, run.who ? `by ${run.who}` : ""].filter(Boolean);
	if (run.failed === true) facts.push("Failed");
	else if (run.failed) facts.push(`Failed: ${run.failed}`);
	else if (run.cancelled) facts.push("Cancelled before it finished");
	else if (run.cached) facts.push(run.kind === "pivot" ? "from the cache, no query" : "from the page cache");
	// A count says where it came from, with no warehouse time of its own
	// unless a query ran for it.
	else if (run.basis === "metadata") facts.push("from table metadata, no query");
	else if (run.basis === "earlier") facts.push("counted earlier this session");
	else if (run.basis === "background") facts.push(`background count, finished ${clock(run.countedAt)}`);
	else if (Number.isFinite(run.elapsedMs)) {
		facts.push(`${run.elapsedMs.toLocaleString("en-US")} ms`);
		// A scheduled run's time includes writing its file, so its estimate is
		// an upper bound on what the warehouse charged for it.
		const estimate = credits(run.elapsedMs, run.kind === "scheduled" ? "at most" : "about");
		if (estimate) facts.push(estimate);
	}
	if (run.pages > 1) facts.push(`${run.pages.toLocaleString("en-US")} reads`);
	if (run.kind === "scheduled" && !run.failed && run.outcome) facts.push(outcomeText(run.outcome));
	// The file it wrote, as named in the exports folder.
	if ((run.kind === "scheduled" || run.kind === "export") && !run.failed && run.file) facts.push(run.file);
	if (run.kind === "export") facts.push("no query");
	if (run.cells) facts.push(run.cells);
	else if (Number.isFinite(run.rows)) facts.push(run.kind === "pivot" ? `${run.rows.toLocaleString("en-US")} ${run.rows === 1 ? "pivot cell" : "pivot cells"}` : `${run.rows.toLocaleString("en-US")} ${run.rows === 1 ? "row" : "rows"}`);
	// Whom a scheduled file was emailed to, or why it was not.
	if (run.kind === "scheduled" && run.emailed) facts.push(run.emailed);
	if (run.repeats > 1) facts.push(`run ${run.repeats} times`);
	return facts.filter(Boolean);
}

// keptRun is a run as the server keeps it after the page closes: words, not a
// definition. Its words never hold search text, nor the value of a filter that
// reads a hidden or restricted column (`withheld`), directly or through a
// calculated column (`readsOf` gives a column's own key and those it reads);
// `plain` holds no filter value at all, for a column restricted later. Why a
// run failed can quote a value, so only that it failed is kept.
export function keptRun(run, { source, sheet, connection = "", labelFor, columnFor = () => null, withheld = new Set(), readsOf = (key) => [key] }) {
	const { id, at, kind } = run;
	const entry = { id, at, kind, source, sheet, ...(connection ? { connection } : {}) };
	if (kind === "change") return { ...entry, action: run.action, text: run.text, ...(run.columns?.length ? { columns: run.columns } : {}) };
	const filters = [...(run.definition?.filters || []), ...(kind === "pivot" ? run.pivot?.filters || [] : [])];
	const plainFilter = (filter, column) => `${column?.label || labelFor(filter.column)} filter (value not kept)`;
	const hidden = (filter) => readsOf(filter.column).some((key) => withheld.has(key));
	const plainCondition = (condition, label) => `${label} meets a condition (value not kept)`;
	const conditions = [...filters, ...(run.when || [])];
	const pages = run.pages > 1 ? ` · ${run.pages.toLocaleString("en-US")} reads` : "";
	const words = (filterText, conditionText) => describeRun(run, labelFor, columnFor, { filterText, conditionText, searchText: () => "Search (text not kept)" }) + pages;
	return {
		...entry,
		text: words((filter, column) => (hidden(filter) ? plainFilter : describeFilter)(filter, column), (condition, label) => (hidden(condition) ? plainCondition(condition, label) : criterionText(label, condition.criterion))),
		...(conditions.length ? { plain: words(plainFilter, plainCondition), reads: [...new Set(conditions.flatMap((filter) => readsOf(filter.column)))] } : {}),
		...(Number.isFinite(run.elapsedMs) ? { elapsedMs: Math.round(run.elapsedMs) } : {}),
		...(Number.isFinite(run.rows) ? { rows: run.rows } : {}),
		...Object.fromEntries(["queryId", "basis", "countedAt", "file"].filter((name) => run[name]).map((name) => [name, String(run[name])])),
		...(run.cached ? { cached: true } : {}),
		...(run.failed ? { failed: true } : {}),
		...(run.cancelled ? { cancelled: true } : {}),
		...(run.repeats > 1 ? { repeats: run.repeats } : {}),
	};
}

// keptRuns are the entries the server kept about `sources`, newest first,
// other than those this session still holds itself. With `sheet`, those run on
// a worksheet of another name are left to the list of all worksheets. One
// about no table (the history was cleared) is in every list.
export function keptRuns(entries, sources, histories, sheet = "") {
	const wanted = new Set((sources || []).filter(Boolean));
	const held = new Set([...(histories?.values() || [])].flat().map((run) => run.id));
	return (entries || []).filter((entry) => (!entry.source || wanted.has(entry.source)) && !held.has(entry.id) && (!sheet || !entry.sheet || entry.sheet === sheet)).map((entry) => ({ ...entry, kept: true })).reverse();
}

// onlyChanges is every table's runs without the queries: what a cleared
// history still holds.
export function onlyChanges(histories) {
	return new Map([...histories].map(([id, runs]) => [id, runs.filter((run) => run.kind === "change")]));
}

// workbookRuns lists every worksheet's runs together, newest first, each
// labelled with its worksheet, for an auditor's view of the whole workbook.
// histories maps a connected table's id to its runs; sheets are the
// worksheets with the id of the table on each.
export function workbookRuns(histories, sheets) {
	const runs = [];
	for (const { name, tableId } of sheets) {
		for (const run of histories.get(tableId) || []) runs.push({ ...run, sheetName: name, tableId });
	}
	const time = (run) => {
		const at = Date.parse(run.at);
		return Number.isNaN(at) ? 0 : at;
	};
	return runs.sort((left, right) => time(right) - time(left));
}
