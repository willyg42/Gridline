// What the menu on a pivot field offers. Everything dragging can do in the
// pivot panel has an entry here, so it can be done from the keyboard. Pure.
import { aggregateKey } from "./globals.js";
import { bandOf, groupingWords, isCalendarBucket, splitDimension } from "./field-keys.js";
import { activeColumnSort, fieldUsage, maximumPivotFilters, maximumPivotMeasures, measureName, normalizeMeasure, placeField, varianceChoice, withoutMeasure } from "./pivot-draft.js";

const entry = (id, label, reason = "") => (reason ? { id, label, disabled: true, reason } : { id, label });

// explained is an entry whose reason is written under it, not only in its
// tooltip: one a person looks for and would otherwise think missing.
const explained = (item) => (item.reason ? { ...item, explained: true } : item);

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

// changeBlocked is the % change that cannot be worked out as the fields stand:
// what it would be from, and why not. Down the rows it runs along the last
// row field, so a month above Region has no month before it in its group.
function changeBlocked(draft, isDate, fieldLabel) {
	const outer = draft.rows.slice(0, -1).findLast((key) => {
		const { column, bucket } = splitDimension(key);
		return isDate(column) && !isCalendarBucket(bucket);
	});
	if (!outer) return { from: "the previous period", reason: "First add a date to Columns, or last in Rows" };
	const { column, bucket } = splitDimension(outer);
	return { from: `the previous ${bucket ? periodWords[bucket] || "period" : "date"}`, reason: `First move ${fieldLabel(column)} to Columns, or below ${fieldLabel(draft.rows.at(-1))} in Rows` };
}

// changeEntry offers the % change of a value shown as itself, in one step, or
// says what the fields need for it. A table without dates has none to offer.
function changeEntry(draft, index, isDate, { hasDates, fieldLabel }) {
	const measure = draft.measures[index];
	if (!measure || (measure.showAs || "normal") !== "normal") return null;
	const along = changeAlong(draft, isDate);
	if (!along) {
		const blocked = hasDates ? changeBlocked(draft, isDate, fieldLabel) : null;
		return blocked && explained(entry("change", `Add % change from ${blocked.from}`, blocked.reason));
	}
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

// differenceKinds are the ways to compare a value with another in one step,
// each with the name a planner gives it.
const differenceKinds = [["percentDiffFromValue", "% difference", "Var %"], ["diffFromValue", "difference", "Var"]];

// staleChangeName says a value's name was given for a comparison it no longer
// makes ("% change" over a share), which would head the wrong figures.
export function staleChangeName(name, showAs) {
	if (/(^| )% change$/.test(name || "")) return !["percentDiffFromPreviousColumn", "percentDiffFromPreviousRow"].includes(showAs);
	const made = differenceKinds.find(([, , words]) => words === name);
	return Boolean(made) && made[0] !== showAs;
}

// comparable are the places of the other values one can be compared with:
// those shown as themselves, each field and summary once.
function comparable(draft, index) {
	const measure = draft.measures[index];
	if (!measure || (measure.showAs || "normal") !== "normal") return [];
	const seen = new Set([aggregateKey(measure)]);
	return draft.measures.flatMap((other, at) => {
		const key = aggregateKey(other);
		if ((other.showAs || "normal") !== "normal" || seen.has(key)) return [];
		seen.add(key);
		return [at];
	});
}

// compareEntries offer a value's % difference and difference from each other
// value (sales against their target). An id holds how and against which:
// "percentDiffFromValue:1".
function compareEntries(draft, index, labelOf) {
	const measure = draft.measures[index];
	return comparable(draft, index).flatMap((at) => {
		const compareTo = aggregateKey(draft.measures[at]);
		return differenceKinds.map(([showAs, words]) => {
			const there = draft.measures.some((other) => other.showAs === showAs && other.compareTo === compareTo && aggregateKey(other) === aggregateKey(measure));
			const reason = there ? "Already one of the values" : draft.measures.length >= maximumPivotMeasures ? `A pivot takes at most ${maximumPivotMeasures} values` : "";
			return entry(`${showAs}:${at}`, `Add ${words} from ${labelOf(draft.measures[at])}`, reason);
		});
	});
}

// addDifference adds the value at index as its difference from another, as a
// compareEntries id asks: named "Var %" (a percentage) or "Var" (in the
// value's own format), after both values and what already compares with the
// same one, with that one's on-plan band and direction. It answers the
// values, the ranking kept on the value it ranked, and where the new one is.
export function addDifference(draft, index, id, labelOf = (measure) => measure.name || measure.column) {
	const [showAs, place] = String(id).split(":");
	const measure = draft.measures[index];
	const other = draft.measures[Number(place)];
	const kind = differenceKinds.find(([value]) => value === showAs);
	if (!kind || !measure || !other || draft.measures.length >= maximumPivotMeasures) return null;
	const compareTo = aggregateKey(other);
	const { name, decimals, format, ...summary } = structuredClone(measure);
	const taken = new Set(draft.measures.map((each) => measureName(each.name).toLowerCase()));
	const added = normalizeMeasure({
		...summary, showAs, compareTo,
		name: taken.has(kind[2].toLowerCase()) ? measureName(`${kind[2]} vs ${labelOf(other)}`) : kind[2],
		...(showAs === "percentDiffFromValue" ? { format: "percent" } : { format, decimals }),
	});
	const alike = (each) => each?.compareTo === compareTo && varianceChoice(each).needsValue;
	const sibling = draft.measures.find(alike);
	for (const setting of ["tolerance", "direction"]) if (sibling?.[setting] !== undefined) added[setting] = sibling[setting];
	let at = Math.max(index, Number(place)) + 1;
	while (alike(draft.measures[at])) at += 1;
	const measures = [...draft.measures.slice(0, at), added, ...draft.measures.slice(at)];
	const ranked = draft.rowRule?.measureIndex;
	return { at, measures, rowRule: ranked >= at ? { ...draft.rowRule, measureIndex: ranked + 1 } : draft.rowRule };
}

// pivotFieldMenu lists the moves for a field at place ("list", "rows",
// "columns" or "values"). key is the field; index is its position there.
// A date in the field list (`dateField`) not yet grouped also offers to go
// in by month at once, the grouping a trend across the top most often wants;
// one grouped already says how it goes in. `hasDates` says the table has a date
// to compare periods along, and fieldLabel names a column. A number
// (`isNumber`) can be grouped into bands.
export function pivotFieldMenu(draft, place, key, index = 0, { dateField = false, isDate = () => false, isNumber = () => false, hasDates = false, fieldLabel = (column) => column, labelOf = (measure) => measure.name || measure.column || "Rows" } = {}) {
	if (place === "values") return [changeEntry(draft, index, isDate, { hasDates, fieldLabel }), ...compareEntries(draft, index, labelOf), ...moveEntries(index, draft.measures.length), entry("settings", "Value settings…"), entry("remove", "Remove")].filter(Boolean);
	const verb = place === "list" ? "Add" : "Move";
	const grouped = place === "list" && dateField ? groupingWords(splitDimension(key).bucket) : "";
	const axis = (id, name) => (place === id ? null : entry(id, `${verb} to ${name}${grouped ? ` by ${grouped}` : ""}`, place === "list" && fieldUsage(draft, splitDimension(key).column) === id ? `Already in ${name}` : placeField(draft, id, key)?.refused || ""));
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
		compareEntry(draft, column, isDate, fieldLabel),
		place === "list" ? null : latestEntry(draft, column, isDate),
		isNumber(column) ? bandsEntry(draft, place, column, bucket) : null,
		place !== "list" && bandOf(bucket) ? entry("unband", "Ungroup") : null,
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

// bandsEntry groups a number into bands where it is placed; from the field list
// it goes to Rows in bands when it is in neither Rows nor Columns.
function bandsEntry(draft, place, column, bucket) {
	const placed = place === "list" ? [...draft.rows, ...draft.columns].map(splitDimension).find((field) => field.column === column) : { bucket };
	if (placed) return entry("bands", bandOf(placed.bucket) ? "Change bands…" : "Group into bands…");
	return entry("bands", "Add to Rows in bands…", placeField(draft, "rows", column)?.refused || "");
}

// The periods the latest of which can be kept, shortest first.
const keptPeriods = ["week", "month", "quarter", "year"];

// keptPeriodOf is the period a date column's latest are counted by: the
// shortest it is grouped by on either axis (year, then month: months), or "".
export function keptPeriodOf(draft, column) {
	const buckets = [...draft.rows, ...draft.columns].map(splitDimension).filter((field) => field.column === column).map((field) => field.bucket);
	return keptPeriods.find((period) => buckets.includes(period)) || "";
}

// latestEntry offers a date field its latest two whole periods, for comparing
// one with the one before, or every period again once those are all it shows.
function latestEntry(draft, column, isDate) {
	const period = keptPeriodOf(draft, column);
	if (!period) {
		const grouped = [...draft.rows, ...draft.columns].map(splitDimension).some((field) => field.column === column && isCalendarBucket(field.bucket));
		return isDate(column) && !grouped ? explained(entry("latest", "Latest 2 whole periods", "Group it by week, month, quarter or year first")) : null;
	}
	return draft.wholePeriods && draft.latestPeriods === 2 ? entry("everyPeriod", `Show every ${period} again`) : entry("latest", `Latest 2 whole ${period}s`);
}

// keepLatestPeriods is what choosing it changes: only the latest two periods
// the data covers in full, or (id "everyPeriod") all of them, partial ones too.
export function keepLatestPeriods(draft, id) {
	const { wholePeriods, latestPeriods, ...rest } = draft;
	return id === "everyPeriod" ? rest : { ...rest, wholePeriods: true, latestPeriods: 2 };
}

const plainValue = (measure) => (measure.showAs || "normal") === "normal";

// periodComparison is a placed date's comparison of its latest whole period
// with the one before, made in one step: the period it is grouped by, whether
// it is on (only the latest two are shown, with a % change between them), and
// why it cannot be made as the fields stand, if so. Null for a date not placed
// by week, month, quarter or year.
export function periodComparison(draft, column, isDate, fieldLabel = (key) => key) {
	const period = draft && keptPeriodOf(draft, column);
	if (!period) return null;
	const along = changeAlong(draft, isDate);
	const field = along?.showAs.endsWith("Column") ? draft.columns.at(-1) : draft.rows.at(-1);
	const follows = along?.from === `the previous ${period}` && splitDimension(field).column === column;
	const compared = draft.measures.some((measure) => measure.showAs === along?.showAs);
	const reason = !follows ? `First move ${fieldLabel(column)} last in Columns or in Rows`
		: compared ? "" : !draft.measures.some(plainValue) ? "First add a value to compare"
			: draft.measures.length >= maximumPivotMeasures ? `A pivot takes at most ${maximumPivotMeasures} values` : "";
	return { period, showAs: along?.showAs || "", on: Boolean(follows && compared && draft.wholePeriods && draft.latestPeriods === 2), reason };
}

export const comparisonLabel = ({ period, on }) => `${on ? "Stop comparing" : "Compare"} with the previous ${period}`;

function compareEntry(draft, column, isDate, fieldLabel) {
	const comparison = periodComparison(draft, column, isDate, fieldLabel);
	return comparison && explained(entry("compare", comparisonLabel(comparison), comparison.on ? "" : comparison.reason));
}

// comparePeriods turns that comparison on (the latest two whole periods, and
// after each value shown as itself its % change, while there is room) or off
// again (every period, and no such changes). The rows stay sorted by the value
// they were, unless it went. Across the columns the Total column goes with it,
// as adding the two periods up answers nothing; the Layout setting shows it.
export function comparePeriods(draft, column, isDate) {
	const comparison = periodComparison(draft, column, isDate);
	if (!comparison || (comparison.reason && !comparison.on)) return draft;
	const sort = activeColumnSort(draft);
	let next = keepLatestPeriods(draft, comparison.on ? "everyPeriod" : "latest");
	if (comparison.showAs.endsWith("Column")) {
		const { grandTotalColumn, ...rest } = next;
		void grandTotalColumn;
		next = comparison.on ? rest : { ...rest, grandTotalColumn: false };
	}
	// From the last, so that the places before it stay as they were.
	for (let index = draft.measures.length - 1; comparison.on && index >= 0; index -= 1) {
		if (draft.measures[index].showAs === comparison.showAs) next = { ...next, ...withoutMeasure(next, index) };
	}
	for (let index = 0; !comparison.on && index < next.measures.length; index += 1) {
		const measure = next.measures[index];
		const there = next.measures.some((other) => other.showAs === comparison.showAs && aggregateKey(other) === aggregateKey(measure));
		if (plainValue(measure) && !there) next = { ...next, ...addChange(next, index, isDate) };
	}
	if (!sort) return next;
	const { columnSort, ...rest } = next;
	return next.rowRule ? { ...rest, columnSort: { ...columnSort, measureIndex: next.rowRule.measureIndex } } : rest;
}

// withoutDates is a draft whose last date grouped by a period was taken out, or
// null when that is not what changed from `before`. What rested on the date goes
// with it: keeping only whole periods, and any change from the period before,
// which would go on to compare one group with the next without being asked.
export function withoutDates(before, draft, isDate) {
	const dated = (shape) => [...shape.rows, ...shape.columns].some((key) => keptPeriodOf(shape, splitDimension(key).column));
	if (!before || !dated(before) || dated(draft)) return null;
	const compared = [...before.rows, ...before.columns].map((key) => periodComparison(before, splitDimension(key).column, isDate)).find((comparison) => comparison?.on);
	const { wholePeriods, latestPeriods, ...next } = draft;
	void wholePeriods;
	void latestPeriods;
	if (compared?.showAs.endsWith("Column")) delete next.grandTotalColumn;
	let changes = 0;
	const stale = (measure) => /^(diff|percentDiff)FromPrevious(Column|Row)$/.test(measure.showAs || "");
	for (let index = next.measures.length - 1; index >= 0; index -= 1) {
		const measure = next.measures[index];
		if (!stale(measure)) continue;
		changes += 1;
		if (next.measures.some((other) => other !== measure && plainValue(other) && aggregateKey(other) === aggregateKey(measure))) Object.assign(next, withoutMeasure(next, index));
		else next.measures = next.measures.map((other, at) => (at === index ? { ...other, showAs: "normal" } : other));
	}
	return { draft: next, changes };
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
