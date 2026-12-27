// What the menu on a pivot field offers. Everything dragging can do in the
// pivot panel has an entry here, so it can be done from the keyboard. Pure.
import { aggregateKey } from "./globals.js";
import { isCalendarBucket, splitDimension } from "./field-keys.js";
import { fieldUsage, maximumPivotFilters, maximumPivotMeasures, normalizeMeasure, placeField } from "./pivot-draft.js";

const entry = (id, label, reason = "") => (reason ? { id, label, disabled: true, reason } : { id, label });

const moveEntries = (index, count) => [
	entry("up", "Move up", index > 0 ? "" : "Already first"),
	entry("down", "Move down", index < count - 1 ? "" : "Already last"),
];

const periodWords = { day: "day", week: "week", month: "month", quarter: "quarter", year: "year" };

// changeAlong is what a value's change can be worked out along: the date
// period running across the columns, else the one running down the rows, else
// whatever columns there are. { showAs, from }, or null when the pivot has
// nothing that follows on. isDate says whether a column holds dates.
export function changeAlong(draft, isDate = () => false) {
	const wordOf = (key) => {
		if (!key) return "";
		const { column, bucket } = splitDimension(key);
		if (!isDate(column) || isCalendarBucket(bucket)) return "";
		return bucket ? periodWords[bucket] || "period" : "date";
	};
	const across = wordOf(draft.columns.at(-1));
	if (across) return { showAs: "percentDiffFromPreviousColumn", from: `the previous ${across}` };
	const down = wordOf(draft.rows.at(-1));
	if (down) return { showAs: "percentDiffFromPreviousRow", from: `the previous ${down}` };
	return draft.columns.length ? { showAs: "percentDiffFromPreviousColumn", from: "the previous column" } : null;
}

// changeEntry offers the % change of a value shown as itself, in one step.
function changeEntry(draft, index, isDate) {
	const measure = draft.measures[index];
	const along = changeAlong(draft, isDate);
	if (!measure || !along || (measure.showAs || "normal") !== "normal") return null;
	const there = draft.measures.some((other) => other.showAs === along.showAs && aggregateKey(other) === aggregateKey(measure));
	const reason = there ? "Already one of the values" : draft.measures.length >= maximumPivotMeasures ? `A pivot takes at most ${maximumPivotMeasures} values` : "";
	return entry("change", `Add % change from ${along.from}`, reason);
}

// addChange puts the % change of the value at index right after it, and keeps
// the ranking on the value it ranked. The only value's change is named
// "% change"; beside others it keeps the name that says whose it is.
export function addChange(draft, index, isDate) {
	const measure = draft.measures[index];
	const along = changeAlong(draft, isDate);
	if (!measure || !along || draft.measures.length >= maximumPivotMeasures) return { measures: draft.measures, rowRule: draft.rowRule };
	const { name, decimals, format, compareTo, ...summary } = structuredClone(measure);
	const change = normalizeMeasure({ ...summary, showAs: along.showAs, ...(measure.from ? { name: `${name} % change` } : draft.measures.length === 1 ? { name: "% change" } : {}) });
	const measures = [...draft.measures.slice(0, index + 1), change, ...draft.measures.slice(index + 1)];
	const ranked = draft.rowRule?.measureIndex;
	return { measures, rowRule: ranked > index ? { ...draft.rowRule, measureIndex: ranked + 1 } : draft.rowRule };
}

// pivotFieldMenu lists the moves for a field at place ("list", "rows",
// "columns" or "values"). key is the field; index is its position there.
// A date in the field list (`dateField`) not yet grouped also offers to go
// in by month at once, the grouping a trend across the top most often wants.
export function pivotFieldMenu(draft, place, key, index = 0, { dateField = false, isDate = () => false } = {}) {
	if (place === "values") return [changeEntry(draft, index, isDate), ...moveEntries(index, draft.measures.length), entry("settings", "Value settings…"), entry("remove", "Remove")].filter(Boolean);
	const verb = place === "list" ? "Add" : "Move";
	const axis = (id, name) => (place === id ? null : entry(id, `${verb} to ${name}`, place === "list" && fieldUsage(draft, splitDimension(key).column) === id ? `Already in ${name}` : placeField(draft, id, key)?.refused || ""));
	const { column, bucket } = splitDimension(key);
	const byMonth = (id, name) => {
		if (place !== "list" || !dateField || bucket) return null;
		const used = fieldUsage(draft, column);
		return entry(`${id}@month`, `Add to ${name} by month`, used === id ? `Already in ${name}` : placeField(draft, id, `${column}@month`)?.refused || "");
	};
	// Months of the year (or days of the week) placed alone go with the years
	// beside them, and years with the months: January to December, a line for
	// each year.
	const byYear = (id, name) => {
		if (place !== "list" || !dateField) return null;
		const placed = [...draft.rows, ...draft.columns].map(splitDimension).filter((field) => field.column === column);
		if (placed.length !== 1 || fieldUsage(draft, column) === id) return null;
		if (placed[0].bucket === "year") return entry(`${id}@monthofyear`, `Add to ${name} by month of year`, placeField(draft, id, `${column}@monthofyear`)?.refused || "");
		if (!isCalendarBucket(placed[0].bucket)) return null;
		return entry(`${id}@year`, `Add to ${name} by year`, placeField(draft, id, `${column}@year`)?.refused || "");
	};
	return [
		place === "list" ? null : latestEntry(draft, column, isDate),
		axis("rows", "Rows"),
		axis("columns", "Columns"),
		byMonth("columns", "Columns"),
		byMonth("rows", "Rows"),
		byYear("columns", "Columns"),
		byYear("rows", "Rows"),
		entry("values", `${verb} to Values`, draft.measures.length >= maximumPivotMeasures ? `A pivot takes at most ${maximumPivotMeasures} values` : ""),
		entry("filters", "Add to Filters…", (draft.filters || []).length >= maximumPivotFilters ? `A pivot takes at most ${maximumPivotFilters} filters` : ""),
		...(place === "list" ? [] : [...moveEntries(index, draft[place].length), entry("remove", "Remove")]),
	].filter(Boolean);
}

// The periods the latest of which can be kept, shortest first.
const keptPeriods = ["week", "month", "quarter", "year"];

// keptPeriodOf is the period a date column's latest are counted by: the
// shortest it is grouped by on either axis (year, then month: months), or "".
function keptPeriodOf(draft, column) {
	const buckets = [...draft.rows, ...draft.columns].map(splitDimension).filter((field) => field.column === column).map((field) => field.bucket);
	return keptPeriods.find((period) => buckets.includes(period)) || "";
}

// latestEntry offers a date field its latest two whole periods, for comparing
// one with the one before, or every period again once those are all it shows.
function latestEntry(draft, column, isDate) {
	const period = keptPeriodOf(draft, column);
	if (!period) {
		const grouped = [...draft.rows, ...draft.columns].map(splitDimension).some((field) => field.column === column && isCalendarBucket(field.bucket));
		return isDate(column) && !grouped ? entry("latest", "Latest 2 whole periods", "Group it by week, month, quarter or year first") : null;
	}
	return draft.wholePeriods && draft.latestPeriods === 2 ? entry("everyPeriod", `Show every ${period} again`) : entry("latest", `Latest 2 whole ${period}s`);
}

// keepLatestPeriods is what choosing it changes: only the latest two periods
// the data covers in full, or (id "everyPeriod") all of them, partial ones too.
export function keepLatestPeriods(draft, id) {
	const { wholePeriods, latestPeriods, ...rest } = draft;
	return id === "everyPeriod" ? rest : { ...rest, wholePeriods: true, latestPeriods: 2 };
}

// moveMeasure swaps the value at index with the one offset places away, and
// keeps the ranking on the value it ranked.
export function moveMeasure(draft, index, offset) {
	const to = index + offset;
	if (!draft.measures[index] || !draft.measures[to]) return { measures: draft.measures, rowRule: draft.rowRule };
	const measures = [...draft.measures];
	[measures[index], measures[to]] = [measures[to], measures[index]];
	const ranked = draft.rowRule?.measureIndex;
	const next = ranked === index ? to : ranked === to ? index : ranked;
	return { measures, rowRule: draft.rowRule ? { ...draft.rowRule, measureIndex: next } : draft.rowRule };
}

// chartMeasuresAfter points a chart's settings at the same values once the
// pivot's values have been reordered or one was removed. Values are matched by
// `identityOf` (what a value works out and how it is shown) first: a sum and
// the same sum as a moving average share `keyOf`, and must not be confused.
// `keyOf` alone then finds a value whose way of being shown was changed.
export function chartMeasuresAfter(config, before, after, keyOf, identityOf = keyOf) {
	const locate = (measure) => {
		if (!measure) return -1;
		const same = after.findIndex((candidate) => identityOf(candidate) === identityOf(measure));
		if (same >= 0) return same;
		// Only a value that no other value before had the same identity as.
		const claimed = new Set(before.map(identityOf));
		return after.findIndex((candidate) => keyOf(candidate) === keyOf(measure) && !claimed.has(identityOf(candidate)));
	};
	const follow = (index) => {
		const found = locate(before[index]);
		return found < 0 ? index : found;
	};
	// An extra value that went is dropped rather than replaced by another.
	const also = (config.alsoMeasures || []).map((index) => locate(before[index])).filter((index) => index >= 0);
	const next = { ...config, measureIndex: follow(config.measureIndex), yMeasureIndex: follow(config.yMeasureIndex) };
	if (config.alsoMeasures) next.alsoMeasures = also.filter((index) => index !== next.measureIndex);
	return next;
}
