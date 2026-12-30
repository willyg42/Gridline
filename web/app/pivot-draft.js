// The rules for the Pivot panel: what a draft pivot may contain, what to tell
// the user while they build it, how a ranking rule follows the values, and how
// the applied pivot is described. Pure functions; the panel and grid that use
// them live in pivot-panel.js and pivot-grid.js.

import { bannerPart } from "./pivot-banner.js";
import { largestLeafLimit, leafCap, leafLimitChoices, maximumLeafCells } from "./pivot-limits.js";
import { dimensionLabel, isCalendarBucket, isPeriodField, pivotFieldUsable, splitDimension, timeRuleNames } from "./field-keys.js";
import { decimalsOf, inDollars, presetCodes, withDecimals } from "./number-format-code.js";
import { describeFilter, filterNeedsValue, filterUsesRangeInput, rollingProblem } from "./filter-model.js";
import { aggregateKey as measureKeyOf, labelFor, subtotalCovers, timeKinds, varianceKinds } from "./globals.js";
import { narrowedText } from "./pivot-scope.js";
import { keptPeriodsText, leftOutLatestText } from "./latest-periods.js";
import { coveredSpans, dataEndsText, dataRangeText, latestWholeText, periodGapsText } from "./partial-periods.js";

export { largestLeafLimit, leafCap, leafLimitChoices, maximumLeafCells };

export const maximumPivotRows = 4;
export const maximumPivotColumns = 3;
export const maximumPivotFields = 6;
export const maximumPivotMeasures = 8;
// widerLimit is the cell limit to offer for a pivot that was cut short: the
// next one that holds all of it, when its size is known, or else the next one.
// Null at the highest.
export function widerLimit(pivot, result) {
	if (!result?.leaf?.truncated) return null;
	const higher = leafLimitChoices.filter((limit) => limit > leafCap(pivot) && limit <= largestLeafLimit(pivot));
	const all = cellsInAll(pivot, result)?.count;
	return (all && higher.find((limit) => limit >= all)) || higher[0] || null;
}
export const maximumDecimals = 6;
export const maximumPivotFilters = 10;
export const pivotMeasureFormats = [["automatic", "Auto format"], ["number", "Number"], ["currency", "Currency"], ["percent", "Percentage"], ["accounting", "Accounting (1,234)"], ["thousands", "Thousands"], ["millions", "Millions"], ["billions", "Billions"]];

// "Show values as": a value can be its own number or a share of a total.
export const showAsOptions = [
	["normal", "Normal"], ["percentOfGrand", "% of grand total"], ["percentOfRow", "% of row total"], ["percentOfColumn", "% of column total"],
	["percentOfParentRow", "% of parent row total"], ["percentOfParentColumn", "% of parent column total"],
	["rankLargest", "Rank largest to smallest"], ["rankSmallest", "Rank smallest to largest"],
	["rankLargestAll", "Rank largest to smallest, across all groups"], ["rankSmallestAll", "Rank smallest to largest, across all groups"],
	["diffFromValue", "Difference from another value"], ["percentDiffFromValue", "% difference from another value"], ["percentOfValue", "% of another value"],
	["diffFromPreviousColumn", "Difference from the previous column"], ["percentDiffFromPreviousColumn", "% difference from the previous column"],
	["diffFromPreviousRow", "Difference from the previous row"], ["percentDiffFromPreviousRow", "% difference from the previous row"],
	["runningTotal", "Running total"], ["yearToDate", "Year to date"], ["quarterToDate", "Quarter to date"], ["trailingTwelveMonths", "Trailing 12 months"],
	["movingAverage3", "Moving average (3 periods)"], ["movingAverage4", "Moving average (4 periods)"], ["movingAverage6", "Moving average (6 periods)"],
	["movingAverage7", "Moving average (7 periods)"], ["movingAverage12", "Moving average (12 periods)"], ["movingAverage13", "Moving average (13 periods)"],
	["priorYear", "Same period last year"], ["diffFromPriorYear", "Difference from the same period last year"], ["percentDiffFromPriorYear", "% difference from the same period last year"],
];

// varianceChoice reads a value's variance settings: which kind it is, whether it compares
// with another value, and the rules that say what counts as favourable and worth a flag.
export function varianceChoice(measure) {
	const kind = measure?.showAs || "normal";
	const variance = kind.includes("iffFrom") || kind === "percentOfValue";
	// A count against another period, a headcount say, starts as neither good
	// nor bad whichever way it moves.
	const countOverTime = variance && !kind.endsWith("Value") && ["count", "distinct"].includes(measure?.function);
	const direction = ["higher", "lower", "neither"].includes(measure?.direction) ? measure.direction : countOverTime ? "neither" : "higher";
	return {
		variance,
		needsValue: variance && kind.endsWith("Value"),
		direction,
		// Whether a change is marked with an F or U, on screen and in files: never
		// one that is neither good nor bad.
		letters: measure?.letters !== false && direction !== "neither",
		flagAbove: Number.isFinite(Number(measure?.flagAbove)) && measure?.flagAbove !== null && measure?.flagAbove !== "" && Number(measure.flagAbove) >= 0 ? Number(measure.flagAbove) : null,
		// On plan within this percent of the compared value either way: no F or U.
		tolerance: Number.isFinite(Number(measure?.tolerance)) && measure?.tolerance !== null && measure?.tolerance !== "" && Number(measure.tolerance) > 0 ? Number(measure.tolerance) : null,
	};
}

// shareTolerance gives every value compared with the same one (Attainment,
// Var vs target and Var % against Sum of Target sales) the on-plan band just
// set on `measure`, so one region does not read on plan in one column and
// unfavourable in the next. It changes the measures in place.
export function shareTolerance(measures, measure) {
	const choice = varianceChoice(measure);
	if (!choice.needsValue || !measure.compareTo) return;
	for (const other of measures || []) {
		if (other === measure || other.compareTo !== measure.compareTo || !varianceChoice(other).needsValue) continue;
		if (choice.tolerance === null) delete other.tolerance;
		else other.tolerance = choice.tolerance;
	}
}

// siblingTolerance is the on-plan band of another value compared with the
// same one, for a value newly compared with it, or null.
export function siblingTolerance(measures, measure) {
	if (!varianceChoice(measure).needsValue || !measure.compareTo) return null;
	const sibling = (measures || []).find((other) => other !== measure && other.compareTo === measure.compareTo && varianceChoice(other).tolerance !== null);
	return sibling ? varianceChoice(sibling).tolerance : null;
}

// showAsLabel is the short note added to a value's heading, or "" for normal.
export const showAsLabel = (measure) => showAsOptions.find(([value]) => value === measure?.showAs && value !== "normal")?.[1] || "";

// shownMeasureLabel names a value wherever values are listed (the Values
// chips, the chart's value lists, the sort list), as its heading does: a
// custom name alone, or else the default name and how it is shown, naming the
// value it is compared with, as in "Sum of Net sales (Difference from Budget)".
// Two values of one field shown differently can then be told apart.
// Two values with the same default name are numbered, the second
// "Sum of Net sales (2)", so a pivot never has two headers alike.
export function shownMeasureLabel(measure, measures, columns) {
	if (measureName(measure.name)) return measureName(measure.name);
	const label = unnumberedLabel(measure, measures, columns);
	const alike = sameNamedBefore(measure, measures, columns, label);
	return alike ? `${label} (${alike + 1})` : label;
}

// sameNamedBefore counts the values before this one with its default name.
function sameNamedBefore(measure, measures, columns, label = unnumberedLabel(measure, measures, columns)) {
	const list = measures || [];
	const position = list.indexOf(measure);
	if (position <= 0 || measureName(measure.name)) return 0;
	return list.slice(0, position).filter((other) => !measureName(other.name) && unnumberedLabel(other, list, columns) === label).length;
}

// numberedNames numbers the values without a name of their own that
// `nameOf` names alike, the second "Sum of Net sales (2)", as
// shownMeasureLabel does: a Map from each value to its name.
export function numberedNames(measures, nameOf) {
	const seen = new Map();
	return new Map((measures || []).map((measure) => {
		const name = nameOf(measure);
		if (measureName(measure.name)) return [measure, name];
		const count = (seen.get(name) || 0) + 1;
		seen.set(name, count);
		return [measure, count > 1 ? `${name} (${count})` : name];
	}));
}

// numberedMeasureName is the name a value takes in a file's header: its
// custom name, or its numbered default name when an earlier value has the
// same one, and "" when the file's own header will do.
export function numberedMeasureName(measure, measures, columns) {
	if (measureName(measure.name)) return measureName(measure.name);
	return columns.length && sameNamedBefore(measure, measures, columns) ? shownMeasureLabel(measure, measures, columns) : "";
}

function unnumberedLabel(measure, measures, columns) {
	const base = defaultMeasureLabel(measure, columns);
	let shown = showAsLabel(measure);
	if (shown.includes("another value")) {
		const other = (measures || []).find((item) => item !== measure && measureKeyOf(item) === measure.compareTo);
		if (other) shown = shown.replace("another value", measureLabel(other, columns));
	}
	return shown ? `${base} (${shown})` : base;
}

// previousPeriodHeading heads a value shown against the previous column where
// that column is known: "% change from Aug 2026", with the value's name before
// it when the pivot has other values it could be the change of. "" for any
// other value, for one with a name of its own, and in the first column. A file
// says the same (previousHeading in internal/server/previous_heading.go).
export function previousPeriodHeading(measure, measures, before, column, label) {
	const words = { diffFromPreviousColumn: "change", percentDiffFromPreviousColumn: "% change" }[measure?.showAs];
	if (!words || !before || measureName(measure.name)) return "";
	const alike = (measures || []).filter((other) => measureKeyOf(other) === measureKeyOf(measure));
	if (alike.filter((other) => other.showAs === measure.showAs && !measureName(other.name)).length > 1) return "";
	const [last, parents] = [before.path?.at(-1), before.path?.slice(0, -1)];
	const same = last && JSON.stringify(parents.map((step) => step.value)) === JSON.stringify((column.path || []).slice(0, -1).map((step) => step.value));
	const from = same ? labelFor([last]) : before.label;
	return alike.length === (measures || []).length ? `${words[0].toUpperCase()}${words.slice(1)} from ${from}` : `${label}, ${words} from ${from}`;
}

// changeHeading heads such a value where no one column is before it: in the
// first column and the total, "Sum of Net sales, % change". "" as above.
export function changeHeading(measure, measures, label) {
	const words = { diffFromPreviousColumn: "change", percentDiffFromPreviousColumn: "% change" }[measure?.showAs];
	const alike = (measures || []).filter((other) => measureKeyOf(other) === measureKeyOf(measure) && other.showAs === measure?.showAs && !measureName(other.name));
	return !words || measureName(measure.name) || alike.length > 1 ? "" : `${label}, ${words}`;
}

// exportedShowAs are the ways of showing a value a pivot's file can write:
// each needs only another value of the same line. Others (running totals,
// shares of a row) are written as plain values, and their headers say so.
export const exportedShowAs = new Set(["diffFromValue", "percentDiffFromValue", "percentOfValue"]);

// previousColumnShowAs are the ways of showing a value against itself a
// column before (this month against last), with the way each is worked out
// as. An Excel file of a pivot with column fields, laid out as it is shown,
// works them out across its columns; any other file writes the values.
// shareShowAs are the ways of showing a value as a share of a total. A file
// never writes the amounts in their place.
export const shareShowAs = new Set(["percentOfGrand", "percentOfRow", "percentOfColumn", "percentOfParentRow", "percentOfParentColumn"]);

export const previousColumnShowAs = new Map([["diffFromPreviousColumn", "diffFromValue"], ["percentDiffFromPreviousColumn", "percentDiffFromValue"]]);

// previousRowShowAs are the ways of showing a value against itself a row
// before, along the innermost row field (this week against last). An Excel
// file of a pivot with row fields, laid out as it is shown, works them out
// down its rows; any other file writes the values.
export const previousRowShowAs = new Map([["diffFromPreviousRow", "diffFromValue"], ["percentDiffFromPreviousRow", "percentDiffFromValue"]]);

// exportValueColumns are the value columns of a pivot's file, as the pivot
// shows them: `measures` are the pivot's values, `requested` the distinct
// summaries the request reads (a value shown twice is read once) and
// `compared` those it reads from a compared table, numbered after the
// pivot's. Each column names its summary by that number, its heading, and how
// it is shown. A compared table's value is left out when `compared` does not
// have it. `plain` lists the ways of showing that the file writes as plain
// values. `previousColumns` says the file can compare a column with the one
// before it (an Excel file of a pivot with column fields), `previousRows`
// a row with the one above it (an Excel file of a pivot with row fields).
export function exportValueColumns(measures, requested, columns, compared = [], { previousColumns = false, previousRows = false } = {}) {
	// A value of money keeps its dollar sign in thousands or millions.
	const typeOf = (measure) => (["sum", "average", "median", "p25", "p75", "p90", "min", "max"].includes(measure.function) ? (columns || []).find((column) => column.key === measure.column)?.type || "" : "");
	const keys = [...(requested || []).map(measureKeyOf), ...(compared || []).map((measure) => measureKeyOf({ ...measure, from: "compared" }))];
	const indexOf = (key) => keys.indexOf(key);
	const values = [];
	const plain = [];
	// positions maps each shown value to its column in the file, or -1.
	const positions = [];
	for (const measure of measures || []) {
		const index = indexOf(measureKeyOf(measure));
		positions.push(index < 0 ? -1 : values.length);
		if (index < 0) continue;
		const kind = measure.showAs && measure.showAs !== "normal" ? measure.showAs : "";
		if (shareShowAs.has(kind)) {
			// Every file divides by its totals, read before its lines.
			values.push(withCode({ measure: index, name: shownMeasureLabel(measure, measures, columns).slice(0, maximumMeasureNameLength), kind, compareTo: index }, valueFileCode(measure, "percentOfValue", typeOf(measure))));
			continue;
		}
		const base = (previousColumns && previousColumnShowAs.get(kind)) || (previousRows && previousRowShowAs.get(kind));
		if (base) {
			const value = withCode({ measure: index, name: shownMeasureLabel(measure, measures, columns).slice(0, maximumMeasureNameLength), kind, compareTo: index }, valueFileCode(measure, base, typeOf(measure)));
			values.push(withFlag(value, measure, base));
			continue;
		}
		const other = kind && exportedShowAs.has(kind) ? indexOf(measure.compareTo) : -1;
		if (other >= 0 && other !== index) {
			const value = withCode({ measure: index, name: shownMeasureLabel(measure, measures, columns).slice(0, maximumMeasureNameLength), kind, compareTo: other }, valueFileCode(measure, kind, typeOf(measure)));
			values.push(withFlag(value, measure, kind));
			continue;
		}
		const name = kind ? `${measureLabel(measure, columns)} (values, not ${showAsLabel(measure).toLowerCase()})` : shownMeasureLabel(measure, measures, columns);
		if (kind) plain.push(showAsLabel(measure));
		values.push(withCode({ measure: index, name: name.slice(0, maximumMeasureNameLength) }, valueFileCode(measure, "", typeOf(measure))));
	}
	return { values, plain: [...new Set(plain)], positions };
}

// withFlag gives a file's value its F/U column, unless its letters are off.
function withFlag(value, measure, kind) {
	return varianceChoice(measure).letters ? { ...value, flag: exportFlag(measure, kind) } : value;
}

// exportFlag is how a value shown against another is marked F or U in a
// file, as the pivot marks it: its direction, its on-plan band, and the
// smallest change that shows at its precision (a share reading 100.0% is
// on target, a difference reading $0.0M is none).
export function exportFlag(measure, kind) {
	const choice = varianceChoice(measure);
	let zero;
	if (kind === "percentOfValue" || kind === "percentDiffFromValue") {
		zero = 0.5 * 10 ** -(percentDecimals(measure) + 2);
	} else {
		const decimals = Number.isInteger(chosenDecimals(measure)) ? chosenDecimals(measure) : impliedDecimals(measure?.format || "");
		const scale = { thousands: 1e3, millions: 1e6, billions: 1e9 }[measure?.format] || 1;
		zero = 0.5 * 10 ** -decimals * scale;
	}
	return { direction: choice.direction, ...(choice.tolerance ? { tolerance: choice.tolerance } : {}), zero };
}

// exportOrder is the file's row order as the pivot shows it: by the value it
// is sorted by (under the column it was sorted from, or in total), or by its
// labels Z to A; null for labels A to Z. `positions` maps shown values to the
// file's value columns.
// A Top N or value filter on a value Snowflake cannot rank (one shown as
// something other than its amount, or from a compared table) goes with the
// order, so the file keeps the same rows, when the file writes that value as
// it is shown (see keptInFile).
export function exportOrder(pivot, positions, values = []) {
	if (pivot?.labelSort) return pivot.labelSort === "desc" ? { labelOrder: "desc" } : null;
	const rule = pivot?.rowRule;
	const value = positions?.[rule?.measureIndex];
	if (!rule?.direction || !Number.isInteger(value) || value < 0) return null;
	const sort = activeColumnSort(pivot);
	let column;
	try {
		column = sort ? JSON.parse(sort.key) : undefined;
	} catch {
		column = undefined;
	}
	const keep = keptInFile(pivot, positions, values) ? { ...(rule.limit > 0 ? { limit: rule.limit } : {}), ...(rule.operator ? { operator: rule.operator, threshold: Number(rule.value) || 0 } : {}), ...(rankedField(rule, pivot.rows || []) ? { field: rankedField(rule, pivot.rows || []) } : {}) } : {};
	// Rows a Top N keeps may be shown the other way round from their ranking;
	// ranked here, both go with them, and otherwise only the order shown.
	const shown = Array.isArray(column) ? rule.direction : shownOrder(rule);
	const direction = Object.keys(keep).length ? rule.direction : shown;
	if (direction !== shown) keep.shown = shown;
	return { order: { value, direction: direction === "asc" ? "asc" : "desc", ...(Array.isArray(column) ? { column } : {}), ...keep } };
}

// rankedInBrowser says the pivot's Top N or value filter is on a value
// Snowflake cannot rank, so the browser keeps its rows (see requestRowRule).
export function rankedInBrowser(pivot) {
	const rule = pivot?.rowRule;
	const measure = pivot?.measures?.[rule?.measureIndex];
	if (!measure || !(rule.limit > 0 || rule.operator)) return false;
	return Boolean(measure.from) || Boolean(measure.showAs && measure.showAs !== "normal");
}

// keptInFile says a file keeps the rows such a rule keeps: it writes the
// ranked value as it is shown. One written as its values (a share of the
// grand total) cannot be ranked there, and the file has every row.
export function keptInFile(pivot, positions, values) {
	if (!rankedInBrowser(pivot)) return false;
	const at = positions?.[pivot.rowRule.measureIndex];
	if (!Number.isInteger(at) || at < 0 || !values[at]) return false;
	const measure = pivot.measures[pivot.rowRule.measureIndex];
	return measure.showAs && measure.showAs !== "normal" ? Boolean(values[at].kind) : true;
}

// pivotLayout reads how the pivot is laid out: the total and subtotal switches
// (each on unless saved off), compact or tabular, and where subtotals sit.
export const pivotLayout = (pivot) => ({
	grandTotalRow: pivot?.grandTotalRow !== false,
	grandTotalColumn: pivot?.grandTotalColumn !== false,
	subtotals: pivot?.subtotals !== false,
	layout: pivot?.layout === "tabular" ? "tabular" : "compact",
	subtotalsAt: pivot?.subtotalsAt === "bottom" ? "bottom" : "top",
	// A trend column of small charts across the pivot's columns: off, line or column.
	sparkline: ["line", "column"].includes(pivot?.sparkline) ? pivot.sparkline : "",
	// Rows sorted as one list, across their groups: a tabular pivot without
	// subtotals, ranked by a value, as a flat table sorts.
	flat: pivot?.flat === true,
});

// flatRows is whether a pivot's rows are drawn as one sorted list: asked
// for, tabular, without subtotals, with more than one row field.
export const flatRows = (pivot) => {
	const layout = pivotLayout(pivot);
	return layout.flat && layout.layout === "tabular" && !layout.subtotals && (pivot?.rows || []).length > 1;
};

// nextLabelSort cycles the row label sort: ascending, descending, off.
export const nextLabelSort = (current) => (current === "asc" ? "desc" : current === "desc" ? "" : "asc");

export function newPivotDraft() {
	return { rows: [], columns: [], measures: [{ function: "count", column: "" }] };
}

// draftFromPivot starts a draft from the pivot in force (copied), or empty if there is none.
export function draftFromPivot(pivot, active) {
	return structuredClone(active ? pivot : newPivotDraft());
}

// pivotFields are the columns offered in the field list, filtered by the search text.
export function pivotFields(columns, query, warehouseFormulas = false) {
	const needle = String(query || "").trim().toLowerCase();
	return columns.filter((field) => pivotFieldUsable(field, warehouseFormulas) && (!needle || field.label.toLowerCase().includes(needle)));
}

// fieldsNote says what the field list leaves out, so a field looked for is
// not just missing: restricted columns and, where formulas are worked out in
// the browser alone, calculated ones; and that nothing matches a search.
export function fieldsNote(columns, restricted, query, warehouseFormulas = false) {
	const needle = String(query || "").trim();
	const matching = columns.filter((column) => !needle || column.label.toLowerCase().includes(needle.toLowerCase()));
	const isRestricted = (column) => Boolean(restricted?.includes(column.key));
	const named = (list) => (list.length > 3 ? `${list.slice(0, 3).map((column) => column.label).join(", ")} and ${list.length - 3} more` : list.map((column) => column.label).join(", "));
	const kept = needle ? matching.filter(isRestricted) : [];
	const local = matching.filter((column) => !isRestricted(column) && !pivotFieldUsable(column, warehouseFormulas));
	const notes = [];
	if (kept.length) notes.push(`${named(kept)} ${kept.length === 1 ? "is" : "are"} restricted in this workbook, so a pivot does not offer ${kept.length === 1 ? "it" : "them"}.`);
	if (local.length) notes.push(`${named(local)} ${local.length === 1 ? "is a calculated column" : "are calculated columns"} worked out in the browser on this table, for the rows loaded, so a pivot cannot use ${local.length === 1 ? "it" : "them"}.`);
	if (needle && !matching.length) notes.push(`No field matches “${needle}”.`);
	return notes.join(" ");
}

// pivotFiltersForRequest is the pivot's own filters as the server takes them:
// each in a group of its own, so every one narrows the pivot (AND).
export const pivotFiltersForRequest = (filters) => (filters || []).map((filter, index) => ({ ...filter, group: `pivot-${index + 1}`, groupLogic: "and" }));

// pivotValueRequest is what to ask for when offering values for one of the
// pivot's filters: the rows the pivot covers, that is the worksheet's search
// and filters and the pivot's filters on other columns. A filter on the same
// column is left out, so its list keeps the values it could add.
export function pivotValueRequest({ source, search, searchColumns, filters, calculatedColumns, pivotFilters }, column, typed) {
	const others = (pivotFilters || []).filter((filter) => filter.column !== column);
	return {
		source, column, search: typed, limit: 20,
		filters: filters || [],
		pivotFilters: others.length ? pivotFiltersForRequest(others) : undefined,
		rowSearch: search || undefined,
		rowSearchColumns: search && searchColumns?.length ? searchColumns : undefined,
		calculatedColumns: (calculatedColumns || []).map(({ key, name, expression, type, ranges }) => ({ key, name, expression, type, ...(ranges ? { ranges } : {}) })),
	};
}

// withPivotFilter adds a filter to a draft's filters, or says why it cannot.
export function withPivotFilter(filters, filter) {
	if ((filters || []).length >= maximumPivotFilters) return { refused: `Use at most ${maximumPivotFilters} filters.` };
	if (!filter?.column || !filter.operator) return { refused: "Choose a field and a condition." };
	return { filters: [...(filters || []), filter] };
}

export const limitMessage = "Use at most four row fields, three column fields, and six fields combined.";

// placeField puts a field on an axis (moving it if it is on the other one) and
// returns the new rows and columns, or { refused: message } when a limit would be
// broken, or null when the request does not make sense.
export function placeField(draft, axis, key, targetIndex = null) {
	if (!draft || !["rows", "columns"].includes(axis)) return null;
	// A date column can sit on the pivot once, whatever its bucket, and once
	// more as a day of the week or month of the year: months down, years across.
	const base = splitDimension(key);
	const other = (field) => {
		const { column, bucket } = splitDimension(field);
		return column !== base.column || (Boolean(bucket) && Boolean(base.bucket) && isCalendarBucket(bucket) !== isCalendarBucket(base.bucket));
	};
	const rows = draft.rows.filter(other);
	const columns = draft.columns.filter(other);
	const target = axis === "rows" ? rows : columns;
	const maximum = axis === "rows" ? maximumPivotRows : maximumPivotColumns;
	if (target.length >= maximum || rows.length + columns.length >= maximumPivotFields) return { refused: limitMessage };
	const index = targetIndex === null ? target.length : Math.max(0, Math.min(target.length, targetIndex));
	target.splice(index, 0, key);
	return { rows, columns };
}

// addedKey is the field that Row or Column in the field list (or a drag from
// it) adds to an axis: the field as the list groups it, except that a date
// already on the other axis by month of year or day of week goes in by year
// beside it, January to December with a line for each year. It would
// otherwise only move across.
export function addedKey(draft, axis, key) {
	const { column, bucket } = splitDimension(key);
	const places = placesOf(draft, column);
	return isCalendarBucket(bucket) && places.length === 1 && places[0][0] !== axis && places[0][2] === key ? `${column}@year` : key;
}

// pivotHint is the line under the panel while a pivot is being built.
export function pivotHint(draft) {
	if (!draft.rows.length && !draft.columns.length) return "Add a row or column field.";
	if (!draft.measures.length) return "Add at least one value.";
	return `Snowflake returns at most ${leafCap(draft).toLocaleString("en-US")} pivot cells plus accurate totals.`;
}

// draftProblem is why a draft cannot be applied, or "" if it can.
export function draftProblem(draft) {
	if (!draft || (!draft.rows.length && !draft.columns.length) || !draft.measures.length) return "Choose at least one row or column field, and a value.";
	if (draft.measures.some((measure) => measure.function !== "count" && !measure.column)) return "Numeric values require a column.";
	if (draft.measures.some((measure) => measure.function === "ratio" && !measure.denominator)) return "A ratio needs a field to divide by.";
	if (draft.measures.some((measure) => measure.timeRule && !measure.timeColumn)) return "A value combined across dates needs a date field.";
	if (draft.measures.some((measure) => measure.when && ((filterNeedsValue(measure.when.operator) && !String(measure.when.value ?? "").trim()) || (filterUsesRangeInput(measure.when.operator) && !String(measure.when.valueTo ?? "").trim())))) return "A value's condition needs a value to compare with.";
	const rolling = draft.measures.map((measure) => (measure.when ? rollingProblem(measure.when.operator, measure.when.value) : "")).find(Boolean);
	if (rolling) return `A value's condition: ${rolling}`;
	return "";
}

// normalizeMeasure fills in the display settings a value may lack (older saved pivots).
export function normalizeMeasure(measure) {
	if (!measure.format) measure.format = "automatic";
	if (!measure.showAs) measure.showAs = "normal";
	if (!Number.isInteger(Number(measure.decimals))) measure.decimals = null;
	return measure;
}

// chosenDecimals is a value's decimals, or NaN on automatic: null and "" are
// automatic, though Number() reads them as 0.
const chosenDecimals = (measure) => (measure?.decimals === null || measure?.decimals === undefined || measure?.decimals === "" ? NaN : Number(measure.decimals));

// decimalsFromInput turns the decimals box into null (automatic) or 0 to 6.
export function decimalsFromInput(text) {
	return text === "" ? null : Math.max(0, Math.min(maximumDecimals, Number(text)));
}

// measureFormat is the cell format a value asks for, or null for automatic.
export function measureFormat(measure, type = "") {
	const format = measure?.format;
	const decimals = chosenDecimals(measure);
	const result = {};
	if (presetCodes[format]) {
		// A named code carries its own decimals, so the box edits the code.
		// A value of money keeps its dollar sign in thousands or millions.
		const chosen = Number.isInteger(decimals) && decimals >= 0 && decimals <= maximumDecimals ? decimals : null;
		const code = type === "currency" ? inDollars(presetCodes[format]) : presetCodes[format];
		return { numberFormat: "custom", code: chosen === null ? code : withDecimals(code, chosen) };
	}
	if (format && format !== "automatic") result.numberFormat = format;
	if (Number.isInteger(decimals) && decimals >= 0 && decimals <= maximumDecimals) result.decimals = decimals;
	return Object.keys(result).length ? result : null;
}

// formattedMeasures is the pivot's values with the toolbar's change made to
// those at `indexes` (the values under the selection): a number format, which
// brings back its own decimals, or a step of decimals from those shown.
// `shown` has, by index, how a value's cell reads now: { decimals, percent },
// since Automatic shows as many as the number has. Null when nothing changes
// or the format is not one a pivot's value takes.
export function formattedMeasures(measures, indexes, { format, decimalsStep = 0, shown = new Map() } = {}) {
	if (format !== undefined && !pivotMeasureFormats.some(([value]) => value === format)) return null;
	let changed = false;
	const next = (measures || []).map((measure, index) => {
		if (!indexes.includes(index)) return measure;
		const updated = { ...measure };
		if (format !== undefined) {
			updated.format = format;
			updated.decimals = null;
		}
		if (decimalsStep) {
			const seen = shown.get(index);
			const from = seen?.decimals ?? (Number.isInteger(updated.decimals) ? updated.decimals : impliedDecimals(updated.format));
			const stepped = Math.max(0, Math.min(maximumDecimals, from + decimalsStep));
			// At the end of the range the value shows as it did: left alone.
			if (stepped !== from) {
				updated.decimals = stepped;
				// A share or a % change takes its decimals from Percentage only
				// (percentDecimals), which is how it is shown already.
				if (seen?.percent) updated.format = "percent";
				else if (seen?.preset && (updated.format || "automatic") === "automatic") updated.format = seen.preset;
			}
		}
		if ((updated.format || "automatic") !== (measure.format || "automatic") || (updated.decimals ?? null) !== (measure.decimals ?? null)) changed = true;
		return updated;
	});
	return changed ? next : null;
}

// impliedDecimals is how many decimals a format shows when none are chosen.
function impliedDecimals(format) {
	if (presetCodes[format]) return decimalsOf(presetCodes[format]);
	return { currency: 2, percent: 1 }[format] ?? 0;
}

// sharedMeasureFormat is the format the values at `indexes` share, for the
// toolbar to show, or "mixed".
export function sharedMeasureFormat(measures, indexes) {
	const formats = new Set(indexes.map((index) => measures?.[index]?.format || "automatic"));
	return formats.size === 1 ? [...formats][0] : "mixed";
}

// valueFileCode is how a spreadsheet should show a value of the pivot's file,
// as the pivot shows it: a number format code such as `"$"#,##0.00` or
// `0.0%`, or "" to show it by its column's type. `kind` is how the value is
// shown, for a % of another value or a % difference.
export function valueFileCode(measure, kind = "", type = "") {
	const fixed = (places) => (places > 0 ? `.${"0".repeat(places)}` : "");
	// A share has as many decimals as the pivot showed it with, so one
	// store's 0.012% is not 0.0% in the file.
	if (kind === "percentOfValue" && shareShowAs.has(measure?.showAs)) return `0${fixed(Math.max(percentDecimals(measure), shownShareDecimals.get(shareKey(measure)) ?? 0))}%`;
	if (kind === "percentOfValue" || kind === "percentDiffFromValue") return `0${fixed(percentDecimals(measure))}%`;
	const format = measureFormat(measure, type);
	if (!format) return "";
	if (format.numberFormat === "custom") return format.code;
	const decimals = Number.isInteger(format.decimals) ? format.decimals : null;
	if (format.numberFormat === "currency") return `"$"#,##0${fixed(decimals ?? 2)}`;
	if (format.numberFormat === "percent") return `0${fixed(decimals ?? 1)}%`;
	if (format.numberFormat === "number" || decimals !== null) return `#,##0${fixed(decimals ?? 0)}`;
	return "";
}

const withCode = (value, code) => (code ? { ...value, code } : value);

// shownShareDecimals is, for each value shown as a share, the most decimals
// the pivot drawn last showed one of its cells with (see shareDecimals).
const shownShareDecimals = new Map();
const shareKey = (measure) => `${measureKeyOf(measure)}\u001f${measure?.showAs || ""}`;

// forgetShownShareDecimals starts a pivot's drawing afresh.
export function forgetShownShareDecimals() {
	shownShareDecimals.clear();
}

// noteShownShareDecimals records the decimals a share's cell was shown with.
export function noteShownShareDecimals(measure, decimals) {
	const key = shareKey(measure);
	shownShareDecimals.set(key, Math.max(shownShareDecimals.get(key) ?? 0, decimals));
}

// percentDecimals is how many decimals a value shown as a percentage (a share
// or a % change) has: the value's own when its format is Percentage, else one.
// The decimals of an amount, often none for money, would turn a change of
// 0.4% into "0%".
export function percentDecimals(measure, fraction = null) {
	const decimals = chosenDecimals(measure);
	if (measure?.format === "percent" && Number.isInteger(decimals) && decimals >= 0 && decimals <= maximumDecimals) return decimals;
	return shareDecimals(fraction);
}

// shareDecimals is how many decimals an automatic share shows: one, or for a
// share under 0.1% as many as its first two digits need, up to four, so one
// store's 0.012% of the whole is not shown as 0.0%.
export function shareDecimals(fraction) {
	const percent = Math.abs(Number(fraction) * 100);
	if (!Number.isFinite(percent) || percent === 0 || percent >= 0.1) return 1;
	return Math.min(4, Math.ceil(-Math.log10(percent)) + 1);
}

// defaultMeasureLabel names a value by what it summarizes, such as
// "Sum of Net sales" or "Count of Rows".
// percentileNames name the percentile values: "90th percentile of Pay".
const percentileNames = { p25: "25th percentile", p75: "75th percentile", p90: "90th percentile" };

export function defaultMeasureLabel(measure, columns) {
	const column = columns.find((candidate) => candidate.key === measure.column)?.label || "Rows";
	// A saved value with no function (an older or hand-edited workbook) is
	// still named, so the panel can draw it and let it be fixed.
	const name = String(measure.function || "value");
	const functionName = { average: "Average", distinct: "Distinct count", ...percentileNames }[name] || name[0].toUpperCase() + name.slice(1);
	let base = `${functionName} of ${column}`;
	if (measure.function === "ratio") base = `${column} per ${columns.find((candidate) => candidate.key === measure.denominator)?.label || measure.denominator || "?"}`;
	else if (timeRuleNames[measure.timeRule]) base += ` (${timeRuleNames[measure.timeRule]})`;
	if (!measure.when) return base;
	const field = columns.find((candidate) => candidate.key === measure.when.column);
	return `${base} where ${describeFilter(measure.when, field)}`;
}

// measureLabel is a value's custom name, or else its default name.
export function measureLabel(measure, columns) {
	return measureName(measure.name) || defaultMeasureLabel(measure, columns);
}

export const maximumMeasureNameLength = 80;

// measureName tidies a typed custom name: trimmed, at most 80 characters, and ""
// for none.
export function measureName(text) {
	return typeof text === "string" ? text.trim().slice(0, maximumMeasureNameLength) : "";
}

// withMeasureName sets or clears a value's custom name. A name equal to the
// default is not kept, so the value follows its field if that is renamed.
export function withMeasureName(measure, text, columns) {
	const name = measureName(text);
	const { name: previous, ...rest } = measure;
	void previous;
	return name && name !== defaultMeasureLabel(measure, columns) ? { ...rest, name } : rest;
}

// measureForField is the value a field dropped on Values becomes: the sum of a
// number field, the average of a percentage (a sum of rates means nothing), or
// a count of anything else.
export function measureForField(columnKey, isNumber, type = "") {
	if (!isNumber) return { function: "count", column: columnKey };
	return { function: type === "percent" ? "average" : "sum", column: columnKey };
}

// isRateColumn says whether a calculated column is a ratio of two fields
// ([Net sales] / [Transactions]), worked out on each row: added up it means
// nothing, as a sum of percentages does. A price times a quantity made from a
// ratio ([Net sales] / [Units] * [Orders]) is an amount again.
const rateFormula = /(?:\[[^\]]*\]|\))\s*\/\s*\(?\s*(?:(?:NULLIF|SUM|AVERAGE|MAX)\s*\(\s*)?\[[^\]]*\](?![\s)]*\*\s*\[)/i;
export const isRateColumn = (column) => Boolean(column?.calculated) && rateFormula.test(String(column.expression || "").replace(/"(?:[^"]|"")*"/g, '""'));

// summaryType is the type a field's first summary goes by: a ratio is
// averaged, as a percentage is.
export const summaryType = (column) => (isRateColumn(column) ? "percent" : column?.type);

// summaryForNewField is the summary a value takes when its field changes:
// the new field's own (Sum of an amount, Average of a percentage) when the
// value still had the old field's, so a value moved from Labor % to Net sales
// is a Sum, not an Average; a summary chosen on purpose (Max) stays.
export function summaryForNewField(fn, from, to, typeOf) {
	const isDefault = (key) => key && measureForField(key, true, typeOf(key)).function === fn;
	if (!from || !to || from === to || !isDefault(from)) return fn;
	return measureForField(to, true, typeOf(to)).function;
}

// isStartingCount says whether a value is the Count of Rows a new pivot starts
// with, untouched: every setting blank or at its default.
const startingCount = { function: "count", format: "automatic", showAs: "normal" };
export function isStartingCount(measure) {
	return measure?.function === "count" && Object.entries(measure).every(([key, value]) => value === undefined || value === null || value === "" || startingCount[key] === value);
}

// withAddedMeasure adds a value. A new pivot starts with a Count of Rows so it
// is never empty; the first value the person chooses takes its place, however
// they add it (ticking, moving a field to Values, or + Add value). Once a pivot
// shows that count (`built`, the values it is built with) it is one of its
// values, and adding one adds.
export function withAddedMeasure(measures, measure, built = []) {
	const onlyTheStartingCount = measures.length === 1 && isStartingCount(measures[0]) && !built.some(isStartingCount);
	return onlyTheStartingCount ? [measure] : [...measures, measure];
}

// nextMeasure is what "+ Add value" adds: the last value's number field again;
// after a count, the sum of the first amount (not a percentage) not yet used,
// then of the first number field, and a count of rows when the table has no
// numbers. `percentKeys` are the percentage fields, which come last and are
// averaged.
export function nextMeasure(measures, numberKeys, percentKeys = []) {
	const used = new Set(measures.map((measure) => measure.column));
	const percent = new Set(percentKeys);
	// The field of the last value again, as a second copy of a field is added
	// beside the first (Sum of Net sales (2)), to show as a change or a share.
	const last = measures.at(-1);
	if (last?.column && numberKeys.includes(last.column)) return measureForField(last.column, true, percent.has(last.column) ? "percent" : "");
	const column = numberKeys.find((key) => !used.has(key) && !percent.has(key)) || numberKeys.find((key) => !used.has(key)) || numberKeys[0];
	return column ? measureForField(column, true, percent.has(column) ? "percent" : "") : { function: "count", column: "" };
}

// addValueChoices are the fields "+ Add value" offers, as a spreadsheet's
// field list does rather than adding one unasked: the value nextMeasure would
// add first, then every other number field, then a count of rows. `numbers`
// are the number columns ({ key, label, type }).
export function addValueChoices(measures, numbers, percentKeys = []) {
	const percent = new Set(percentKeys);
	const suggested = nextMeasure(measures, numbers.map((column) => column.key), percentKeys);
	const choices = [];
	const offer = (measure) => {
		const id = measure.function === "count" && !measure.column ? "count" : `field:${measure.column}`;
		if (choices.some((choice) => choice.id === id)) return;
		choices.push({ id, label: defaultMeasureLabel(measure, numbers), measure });
	};
	if (suggested.column) offer(suggested);
	for (const column of numbers) offer(measureForField(column.key, true, percent.has(column.key) ? "percent" : ""));
	offer({ function: "count", column: "" });
	return choices;
}

// withoutMeasure removes a value and keeps the ranking rule pointing at the
// same value: the rule is dropped if it ranked the removed one, and moves down
// by one if it ranked a later one.
export function withoutMeasure(draft, index) {
	const measures = draft.measures.filter((_, position) => position !== index);
	let rowRule = draft.rowRule;
	if (rowRule?.measureIndex === index) rowRule = null;
	else if (rowRule?.measureIndex > index) rowRule = { ...rowRule, measureIndex: rowRule.measureIndex - 1 };
	return { measures, rowRule };
}

// rowRuleFromControls reads the ranking controls: no rule unless a value is chosen.
// shownAsPercentage says a value is shown as a percentage: a share, or a %
// difference. Its value filter is typed in percent (-2 for -2%).
export function shownAsPercentage(measure) {
	const kind = measure?.showAs;
	if (!kind || kind === "normal" || kind.startsWith("rank")) return false;
	if (varianceKinds.includes(kind) || timeKinds.includes(kind)) return kind.startsWith("percent");
	return true;
}

// thresholdText is the rule's value as its box shows it: in percent for a
// value shown as a percentage, as stored otherwise.
export function thresholdText(rule, measure) {
	const value = Number(rule?.value) || 0;
	return String(shownAsPercentage(measure) ? Number((value * 100).toPrecision(12)) : value);
}

export function rowRuleFromControls(controls, measureCount, measures = []) {
	const measureIndex = Number(controls.measure);
	if (!Number.isInteger(measureIndex) || measureIndex < 0 || measureIndex >= measureCount) return null;
	return {
		measureIndex,
		direction: controls.direction === "asc" ? "asc" : "desc",
		limit: Number(controls.limit) || 0,
		operator: controls.operator,
		value: (Number(controls.value) || 0) / (shownAsPercentage(measures[measureIndex]) ? 100 : 1),
		...(controls.field ? { field: controls.field } : {}),
		...(controls.other ? { other: true } : {}),
	};
}

// keepsRows is whether a rule picks which rows show (a Top N or a value
// filter) rather than only ordering them; a sort leaves such a rule in place.
export function keepsRows(rule) {
	return Boolean(rule?.limit || rule?.operator);
}

// rankedField is the row field a rule ranks within its parents, or "" when it
// ranks whole rows. With one row field the two are the same.
export function rankedField(rule, rows) {
	if (!rule) return "";
	if (rule.field && rows.includes(rule.field)) return rule.field;
	return rows.length === 1 ? rows[0] : "";
}

// nextHeaderRule is the ranking after a click on a value's Total header: the
// first click sorts largest first, the next smallest first, the next clears the
// ranking. A Top N or a value filter is never cleared by a sort: with one set,
// the clicks only switch between largest and smallest first. A click on a
// different value starts at largest first and keeps the limit and value filter.
export function nextHeaderRule(rule, measureIndex) {
	// A Top or Bottom N keeps its rows: a click puts the ones kept in the other
	// order (Top 10, smallest first), as a spreadsheet's pivot sorts the rows
	// its Top 10 filter kept. It never turns a Top 10 into a Bottom 10.
	if (rule?.limit > 0 && rule.measureIndex === measureIndex) return shownInOrder(rule, shownOrder(rule) === "desc" ? "asc" : "desc");
	if (rule && rule.measureIndex === measureIndex) {
		if (rule.direction === "desc") return { ...rule, direction: "asc" };
		return keepsRows(rule) ? { ...rule, direction: "desc" } : null;
	}
	return { measureIndex, direction: "desc", limit: rule?.limit || 0, operator: rule?.operator || "", value: rule?.value || 0, ...(rule?.field ? { field: rule.field } : {}), ...(rule?.other ? { other: true } : {}) };
}

// shownOrder is the order a rule's rows are shown in: the order they were
// ranked in, unless a sort of a Top or Bottom N's rows turned it round.
export function shownOrder(rule) {
	return rule?.shownDirection || rule?.direction || "";
}

// shownInOrder is the rule with its kept rows shown in this order.
export function shownInOrder(rule, direction) {
	const { shownDirection, ...rest } = rule;
	return direction === rule.direction ? rest : { ...rest, shownDirection: direction };
}

// withoutCarriedSort drops a sort by value that the new layout only carried
// over: the rows were sorted (by a click on a total's heading, say), then the
// row fields changed. As in a spreadsheet's pivot, a sort belongs to the rows
// it was made on, so weeks put in place of regions come back in date order,
// while taking an inner field out leaves the outer rows sorted. A
// Top or Bottom N, a value filter, or a sort chosen in this same draft stays.
// A Top or Bottom N, or a value filter, newly chosen orders the rows by the
// value it ranks, so a sort by label or by one column made before it goes:
// only the value it ranks carries the sort arrow.
export function withoutCarriedSort(shape, applied) {
	const rule = shape.rowRule;
	if (keepsRows(rule) && (shape.labelSort || shape.columnSort) && !sameRanking(rule, applied?.rowRule)) {
		const { labelSort, columnSort, ...rest } = shape;
		return rest;
	}
	if (!rule || rule.limit > 0 || rule.operator) return shape;
	const sameRows = JSON.stringify(shape.rows || []) === JSON.stringify(applied?.rows || []);
	const carried = JSON.stringify(rule) === JSON.stringify(applied?.rowRule || null);
	return !sameRows && carried && !onlyTakenOut(shape.rows, applied?.rows, rule.field) ? { ...shape, rowRule: null } : shape;
}

// onlyTakenOut says row fields only lost inner ones the sort does not name:
// regions sorted by sales are the same rows once the months in them are gone.
function onlyTakenOut(rows, before, field) {
	const [now, then] = [rows || [], before || []];
	return now.length > 0 && now[0] === then[0] && now.every((key) => then.includes(key)) && (!field || now.includes(field));
}

// sameRanking says two rules keep and rank the same rows; the order the kept
// rows are shown in does not count.
function sameRanking(left, right) {
	if (!left || !right) return false;
	const { shownDirection: a, ...one } = left;
	const { shownDirection: b, ...other } = right;
	return JSON.stringify(one) === JSON.stringify(other);
}

// rowRuleForControls is the rule the controls should show, or null if none applies.
export function rowRuleForControls(draft) {
	return draft.rowRule && draft.measures[draft.rowRule.measureIndex] ? draft.rowRule : null;
}

// activeColumnSort is the column a pivot's rows are sorted by (from a value
// cell under it), while the sort it was made with still applies: the same
// value, the same direction, and no Top N or condition. Null otherwise.
export function activeColumnSort(pivot) {
	const sort = pivot?.columnSort;
	const rule = pivot?.rowRule;
	if (!sort?.key || !rule || rule.limit || rule.operator) return null;
	return sort.measureIndex === rule.measureIndex && sort.direction === rule.direction ? sort : null;
}

// sortBasisText says under Sort and filter rows which figures sort the rows:
// one column's, once its heading was clicked, else each row's total.
export function sortBasisText(draft) {
	const label = activeColumnSort(draft)?.label;
	if (label) return `Sorted by ${label}, whose heading was clicked. Choose another value or order here to go by each row's total`;
	return draft.columns?.length ? "By each row's total. To sort by one column, such as a month, click its heading in the pivot" : "By the value you choose";
}

// rowOrderOf is what decides the order of a pivot's rows, as text: the same
// for two pivots whose rows come in the same order, so a refresh, another
// value or another cell limit is told from a new ranking or sort.
export function rowOrderOf(pivot) {
	const rule = pivot?.rowRule;
	const measure = rule ? pivot.measures?.[rule.measureIndex] : null;
	const ranked = measure ? [measureKeyOf(measure), measure.showAs || "normal", measure.compareTo || "", rule.direction, shownOrder(rule), rule.limit || 0, rule.operator || "", rule.operator ? Number(rule.value) || 0 : 0, rule.field || ""] : null;
	return JSON.stringify([pivot?.labelSort || "", activeColumnSort(pivot)?.key || "", ranked, Boolean(ranked && flatRows(pivot))]);
}

const operatorWords = { greater_than: "greater than", greater_than_or_equal: "at least", less_than: "less than", less_than_or_equal: "at most" };

// sortedValueText names the value a pivot's rows are sorted by, and the column
// whose heading was clicked: "Net sales in Sep 2026". A sum is named by its
// column alone unless the pivot has another summary of that column.
export function sortedValueText(pivot, columns) {
	const measure = pivot.measures[pivot.rowRule.measureIndex];
	const shown = shownMeasureLabel(measure, pivot.measures, columns);
	const alone = !measureName(measure.name) && measure.function === "sum" && !pivot.measures.some((other) => other.column === measure.column && other.function !== "sum");
	const name = alone ? shown.replace(/^Sum of /, "") : shown;
	const under = activeColumnSort(pivot)?.label;
	return under ? `${name} ${pivot.columns?.length === 1 && isPeriodField(pivot.columns[0]) ? "in" : "under"} ${under}` : name;
}

// ruleDescription is the ranking as one phrase, such as "sorted by Net sales in
// Sep 2026, largest first" or "Top 5 by Net sales", then any value filter.
export function ruleDescription(pivot, columns, formatNumber) {
	const rule = pivot?.rowRule;
	if (!rule || !pivot.measures?.[rule.measureIndex]) return "";
	const value = sortedValueText(pivot, columns);
	const order = shownOrder(rule);
	const direction = order === "desc" ? "largest first" : "smallest first";
	const rows = pivot.rows || [];
	const field = rows.length > 1 ? rankedField(rule, rows) : "";
	const level = rows.indexOf(field);
	// "Top 5 Restaurant in each Region" when a field is ranked within its parent.
	const within = field ? `${labelOf(columns, field)}${level > 0 ? ` in each ${labelOf(columns, rows[level - 1])}` : ""} ` : "";
	const ranked = rule.limit
		? `${rule.direction === "desc" ? "Top" : "Bottom"} ${rule.limit} ${within}by ${value}${order === rule.direction ? "" : `, ${direction}`}`
		: `${within}sorted by ${value}, ${direction}`;
	return rule.operator ? `${ranked} · only ${valueFilterText(pivot, columns, formatNumber)}` : ranked;
}

// valueFilterWords is a value filter's test, worded as the Value filter list
// words it, and the threshold as it was typed: -2% for a value shown as a
// percentage, not -0.02.
function valueFilterWords(pivot, formatNumber) {
	const rule = pivot.rowRule;
	const measure = pivot.measures[rule.measureIndex];
	const threshold = shownAsPercentage(measure) ? `${formatNumber(Number(thresholdText(rule, measure)))}%` : formatNumber(rule.value);
	return `${operatorWords[rule.operator] || rule.operator.replaceAll("_", " ")} ${threshold}`;
}

// valueFilterText is the pivot's value filter in words, "Var % less than
// -10%", or "" without one.
export function valueFilterText(pivot, columns, formatNumber) {
	const rule = pivot?.rowRule;
	const measure = pivot?.measures?.[rule?.measureIndex];
	if (!rule?.operator || !measure) return "";
	return `${shownMeasureLabel(measure, pivot.measures, columns)} ${valueFilterWords(pivot, formatNumber)}`;
}

const labelOf = dimensionLabel;

// pivotRowHeading is the heading of the row label column: "Region / Status".
export function pivotRowHeading(rowFields, columns) {
	return rowFields.map((key) => labelOf(columns, key)).join(" / ");
}

// wholeText says what a pivot that leaves partial periods out covers.
function wholeText(whole) {
	if (!whole) return "";
	if (whole.none) return ` · no ${whole.period} is covered in full, so partial ones are shown`;
	const left = leftOutLatestText(whole);
	return whole.kept?.length ? ` · ${keptPeriodsText(whole.kept)}${left ? ` · ${left}` : ""}` : "";
}

// compareText says which other table a pivot takes values from, or why it
// cannot match it.
function compareText(result) {
	if (result.blendProblem) return ` · ${result.blendProblem}, so its values are blank`;
	if (!result.blendedWith) return "";
	const name = String(result.blendedWith).split(".").at(-1);
	// Matched on the outer row fields only: its values are on their subtotals.
	const short = result.blendMissing;
	// A monthly table on a pivot by week or day is shared out by days.
	const spread = result.blendSpread ? `; its months are shared out over each ${result.blendSpread} by days` : "";
	// Kept to this pivot's rows, its totals add up cells, which were not all read.
	const cut = result.blendCut ? "; its totals are blank until every cell is read" : "";
	return short ? ` · compared with ${name}${spread}; it ${short.problem}, so its values show on the subtotals above ${short.label}${cut}` : ` · compared with ${name}${spread}${cut}`;
}

// missingText names the outer groups a cut-short pivot has no rows for, though
// its totals include them: "Southwest and West not shown".
export function missingText(labels, formatNumber = String) {
	if (!labels?.length) return "";
	const most = 3;
	const named = labels.length > most ? [...labels.slice(0, most), `${formatNumber(labels.length - most)} more`] : labels;
	return `; ${named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]} not shown`;
}

// valuesLimitText says why a pivot stops below the highest limit there is:
// its cells hold too many values to read as many. "" where they do not.
export function valuesLimitText(pivot, formatNumber = String) {
	const [largest, highest] = [largestLeafLimit(pivot), leafLimitChoices.at(-1)];
	if (largest === highest) return "";
	return `a pivot with ${pivot.measures.length} values reads at most ${formatNumber(largest)} cells, and one with up to four values ${formatNumber(highest)}: take a value away, or `;
}

// cutText says, for a pivot cut off at its cell limit, how many cells were
// read, in the same words as the footer, and what a sort then covers: the
// rows past the cut are not in it.
function cutText(pivot, result, formatNumber, missing = []) {
	if (!result.leaf?.truncated) return "";
	const cap = leafCap(pivot);
	// A limit that can be raised has its button beside the bar, which says so.
	const widen = widerLimit(pivot, result) ? "" : ` (${valuesLimitText(pivot, formatNumber)}add a filter to narrow it)`;
	const column = activeColumnSort(pivot);
	const rule = pivot?.rowRule;
	const sorted = column ? `; the sort by ${column.label || "that column"} orders only the cells read`
		: pivot?.labelSort || (rule?.direction && !keepsRows(rule) && result.rowTotals?.truncated) ? "; the sort orders only the rows read" : "";
	const ranks = (pivot?.measures || []).some((measure) => measure.showAs?.startsWith("rank")) ? ", and ranks count only these" : "";
	const of = cellsInAll(pivot, result);
	const rows = rowsLeftOut(pivot, result);
	// Rows on an axis alone are left out whole: there is no cell to show … in.
	// A cell is one row under one column, so the cells run out long before the
	// rows listed do: say how many of those they reach.
	const reached = rows && pivot.columns?.length ? new Set((result.leaf.rows || []).map((row) => JSON.stringify(pivot.rows.map((field) => row[field] ?? null)))).size : 0;
	// Said behind Details (reachedText), to keep the bar short.
	const unread = reached && reached < rows.shown ? "" : pivot?.columns?.length || !rows ? `, ${rows ? "others in these rows" : "the rest"} show …` : "";
	return ` · cell limit reached: ${rows ? `${missingRowsText(rows, formatNumber)}; ` : ""}only the first ${formatNumber(cap)}${of ? ` of ${of.upTo ? "up to " : ""}${formatNumber(of.count)}` : ""} cells were read${unread}${widen}${missingText(missing, formatNumber)}${sorted}${ranks}`;
}

// reachedText says how far down a cut pivot's listed rows its cells go, where
// that is not all of them.
function reachedText(pivot, result, formatNumber) {
	const rows = result?.leaf?.truncated && pivot?.columns?.length ? rowsLeftOut(pivot, result) : null;
	if (!rows) return "";
	const reached = new Set((result.leaf.rows || []).map((row) => JSON.stringify(pivot.rows.map((field) => row[field] ?? null)))).size;
	return reached && reached < rows.shown ? `The cells read are enough for ${formatNumber(reached)} of the ${formatNumber(rows.shown)} rows listed; other cells show …` : "";
}

// rowsLeftOut is the rows a pivot cut short does not list at all, as
// { shown, all, left }: `all` and `left` are null when the warehouse did not
// count them. Null when every row is listed. The rows are listed from their
// totals, which stop at the cell limit too. Under a value filter the
// count is of the rows before it, so it is not given; a Top N lists its rows.
export function rowsLeftOut(pivot, result) {
	const totals = result?.rowTotals;
	if (!result?.leaf?.truncated || !totals?.truncated || !pivot?.rows?.length || !totals.rows?.length || pivot.rowRule?.limit > 0) return null;
	const shown = totals.rows.length;
	const counted = Number(totals.groups);
	const all = !keepsRows(pivot.rowRule) && counted > shown ? counted : null;
	return { shown, all, left: all && all - shown };
}

const missingRowsText = ({ shown, all, left }, formatNumber) => (all
	? `${formatNumber(left)} of ${formatNumber(all)} rows are missing`
	: `only ${formatNumber(shown)} rows are listed and more are missing`);

// cellsInAll is how many cells the whole pivot has: as the warehouse counted
// them, or else from its totals, exactly with fields on one axis only and at
// most rows × columns with both (not every row has every column). Null when
// neither tells.
export function cellsInAll(pivot, result) {
	const counted = Number(result?.leaf?.groups);
	if (result?.leaf?.groups !== undefined && result?.leaf?.groups !== null && Number.isFinite(counted) && counted > leafCap(pivot)) return { count: counted, upTo: false };
	const rows = result?.rowTotals, columns = result?.columnTotals;
	const rowCount = pivot?.rows?.length ? rows?.rows?.length : 1;
	const columnCount = pivot?.columns?.length ? columns?.rows?.length : 1;
	if ((pivot?.rows?.length && (rows?.truncated || !rowCount)) || (pivot?.columns?.length && (columns?.truncated || !columnCount))) return null;
	const count = rowCount * columnCount;
	if (!Number.isFinite(count) || count <= leafCap(pivot)) return null;
	return { count, upTo: Boolean(pivot?.rows?.length && pivot?.columns?.length) };
}

// pivotCellCount says how big a pivot is, for the footer and Query history
// alike. The cell limit counts the combinations of the row and column fields
// that have rows; a whole pivot draws more (empty cells, subtotals, a cell for
// each value): the values are counted, and `withRows` is the other number when
// it differs, for the tooltip. Cut off,
// it is the cells read, of how many when that is known, as the banner says.
// `rows` is the number alone.
export function pivotCellCount(pivot, result, drawn = 0) {
	const format = (value) => value.toLocaleString("en-US");
	const withRows = result?.leaf?.rows?.length || 0;
	const cap = leafCap(pivot);
	if (result?.leaf?.truncated) {
		const of = cellsInAll(pivot, result);
		return { rows: withRows, cells: of ? `${format(Math.min(cap, of.count))} of ${of.upTo ? "up to " : ""}${format(of.count)} pivot cells read` : `First ${format(cap)} pivot cells read` };
	}
	const rows = drawn || withRows;
	return { rows, cells: `${format(rows)} ${rows === 1 ? "value" : "values"}`, ...(withRows && rows !== withRows ? { withRows } : {}) };
}

// ordinal is 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st.
function ordinal(value) {
	const tens = value % 100;
	const suffix = tens >= 11 && tens <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[value % 10] || "th";
	return `${value}${suffix}`;
}

// tieText says, under a Top N, how many rows it leaves out that tie with the
// last one it keeps: the tie is broken by label order, as the rows are listed.
export function tieText(pivot, result, formatNumber = String) {
	const rule = pivot?.rowRule;
	const ties = Number(result?.tiedPastLimit);
	if (!rule?.limit || !Number.isFinite(ties) || ties < 1) return "";
	return ` · ${formatNumber(ties)} more ${ties === 1 ? "row ties" : "rows tie"} with the ${ordinal(rule.limit)}, left out by label order`;
}

// pivotBannerParts describes the applied pivot above the grid.
// `filtered` says whether a search or filter narrows the rows the pivot reads,
// so the banner says what its totals cover: those rows, or the whole table.
// `scope` is that search and those filters, which it names with the pivot's own.
// `today` is the local date (YYYY-MM-DD) and `dataSpans` the dates the table
// itself covers (tableSpans), for saying the data stops well before today.
// It is a list of statements, those marked `detail` folded away (pivot-banner.js).
export function pivotBannerParts({ rowFields, columnFields, pivot, result, empty, filtered = false, today = "", dataSpans = [], missing = [], scope = {} }, columns, formatNumber) {
	const rows = rowFields.map((key) => labelOf(columns, key)).join(" → ");
	const columnsText = columnFields.map((key) => labelOf(columns, key)).join(" → ");
	const rule = ruleDescription(pivot, columns, formatNumber);
	const fields = rows && columnsText ? `${rows} by ${columnsText}` : rows || `by ${columnsText}`;
	// With partial periods left out, the whole-period text gives the range, so
	// the same days are not said twice; otherwise the latest whole period is named.
	const kept = new Set((result.wholePeriods?.kept || []).map((range) => range.column));
	const range = dataRangeText((result.grandTotal?.spans || []).filter((span) => !kept.has(span?.column)), (key) => labelOf(columns, key));
	// It decides what "last month" means, so it is not folded.
	const latest = result.wholePeriods ? "" : latestWholeText([...rowFields, ...columnFields], coveredSpans(result));
	const ends = dataEndsText([...rowFields, ...columnFields], dataSpans, today);
	const covers = `totals cover ${filtered ? "every row the search and filters keep" : kept.size ? "every row" : "the whole table"}${kept.size ? " in those periods" : ""}`;
	// Subtotals of groups the rule leaves rows out of do not cover those.
	// With each group's Other row they do.
	const inside = !Array.isArray(result.groupOthers) && rowFields.length > 1 && pivot?.layout?.subtotals !== false ? subtotalCovers(pivot?.rowRule, rowFields, 0, Boolean(result.rankedHere && result.levelTotals?.length)) : "";
	const totalsCover = inside === "shown" ? `grand ${covers}, subtotals only the rows shown` : covers;
	// The period and where the data ends lead the bar: they say what "last
	// month" means, ahead of the layout and everything else.
	const period = [
		bannerPart(latest),
		bannerPart(wholeText(result.wholePeriods)),
		bannerPart(ends),
	].flat();
	if (period.length) period[0] = { ...period[0], text: period[0].text[0].toUpperCase() + period[0].text.slice(1) };
	return [
		period,
		bannerPart(`Pivot: ${fields}`),
		// Which rows, before any of their figures: a search left on can turn
		// trillions into thousands.
		bannerPart(narrowedText({ ...scope, pivotFilters: pivot?.filters }, columns)),
		bannerPart(range, true),
		bannerPart(periodGapsText([...rowFields, ...columnFields], pivot, result)),
		bannerPart(rule),
		bannerPart(tieText(pivot, result, formatNumber)),
		bannerPart(cutText(pivot, result, formatNumber, missing)),
		bannerPart(reachedText(pivot, result, formatNumber), true),
		bannerPart(empty ? "no rows matched" : ""),
		bannerPart(result.sameDays?.text),
		// Which table it is compared with; that some values are blank is not folded.
		bannerPart(compareText(result), !result.blendProblem && !result.blendMissing && !result.blendCut),
		bannerPart(result.blendNotReached),
		bannerPart(result.blendShared),
		bannerPart(result.blendLeftOut),
		bannerPart(totalsCover, true),
	].flat();
}

// pivotBannerText is all of it as one text.
export const pivotBannerText = (...args) => pivotBannerParts(...args).map((part) => part.text).join(" · ");

export const valueLimitMessage = `Use at most ${maximumPivotMeasures} values.`;

// fieldUsage says where a column is used in a draft: "rows", "columns", "values"
// (a sum, average and so on of it) or "" if it is unused. A date column counts
// whatever its bucket.
export function fieldUsage(draft, column) {
	const base = (key) => splitDimension(key).column;
	if (draft.rows.some((key) => base(key) === column)) return "rows";
	if (draft.columns.some((key) => base(key) === column)) return "columns";
	if (draft.measures.some((measure) => measure.column === column)) return "values";
	return "";
}

// ticking a field in the list places it where a spreadsheet would: a number
// becomes a Sum in Values, anything else becomes a row. key is the column key
// with its date bucket, if any. Returns { rows, columns, measures } or
// { refused: message }. `built` is withAddedMeasure's.
export function tickField(draft, column, key, isNumber, type = "", built = []) {
	if (isNumber) {
		if (draft.measures.length >= maximumPivotMeasures) return { refused: valueLimitMessage };
		return { rows: draft.rows, columns: draft.columns, measures: withAddedMeasure(draft.measures, measureForField(column, true, type), built) };
	}
	const placed = placeField(draft, "rows", key);
	if (placed?.refused) return placed;
	return { rows: placed.rows, columns: placed.columns, measures: draft.measures };
}

// draftOfColumns ticks each of `columns` in turn, as the field list would, with
// a date grouped by bucketOf. One there is no room for is left out. The answer
// is the fields to put in the draft and the columns placed.
export function draftOfColumns(draft, columns, { isNumber, bucketOf }) {
	let next = { rows: draft.rows, columns: draft.columns, measures: draft.measures };
	const placed = [];
	for (const column of columns) {
		const bucket = bucketOf(column);
		const ticked = tickField(next, column.key, bucket ? `${column.key}@${bucket}` : column.key, isNumber(column), summaryType(column));
		if (ticked.refused) continue;
		next = ticked;
		placed.push(column);
	}
	return { draft: next, placed };
}

// untickField removes a column from the rows, the columns and every value that
// uses it, and returns the new rows, columns, measures and row rule.
export function untickField(draft, column) {
	const base = (key) => splitDimension(key).column;
	let result = { measures: draft.measures, rowRule: draft.rowRule };
	for (let index = draft.measures.length - 1; index >= 0; index -= 1) {
		if (draft.measures[index].column === column) result = withoutMeasure({ measures: result.measures, rowRule: result.rowRule }, index);
	}
	// Taking away the last value leaves the pivot with its starting count.
	if (!result.measures.length && draft.measures.length) result = { ...result, measures: [{ function: "count", column: "" }] };
	return {
		rows: draft.rows.filter((key) => base(key) !== column),
		columns: draft.columns.filter((key) => base(key) !== column),
		...result,
	};
}

// Live update: the pivot re-runs a moment after each change to the panel. Every
// run is a warehouse query, so on a very large source it stays manual until the
// person turns it on.
export const liveUpdateDelayMs = 700;
export const largeSourceRows = 100_000_000;

// liveUpdateOn says whether changes apply by themselves. preference is "on",
// "off" or anything else for "not chosen", which means on unless the source is large.
export function liveUpdateOn(preference, sourceRows) {
	if (preference === "on") return true;
	if (preference === "off") return false;
	return !(Number(sourceRows) >= largeSourceRows);
}

// appliedShape is a draft as it is stored once applied, for comparing with the
// pivot in force: a ranking means nothing without row fields.
export function appliedShape(draft) {
	const shape = structuredClone(draft);
	if (!shape.filters?.length) delete shape.filters;
	if (shape.leafLimit === maximumLeafCells || !leafLimitChoices.includes(shape.leafLimit)) delete shape.leafLimit;
	if (!shape.rows.length) shape.rowRule = null;
	// A ranking on a row field goes when that field leaves the rows.
	if (shape.rowRule?.field && !shape.rows.includes(shape.rowRule.field)) shape.rowRule = null;
	return shape;
}

// placesOf are where the draft places a field: [axis, index] for each.
const placesOf = (draft, column) => ["rows", "columns"].flatMap((axis) => (draft?.[axis] || []).map((key, index) => [axis, index, key]).filter(([, , key]) => splitDimension(key).column === column));

// fieldGrouping is how a date field is grouped where the draft places it once,
// or null when it is not placed, or placed more than once (by year in rows and
// by month in columns, say), where each place has its own.
export function fieldGrouping(draft, column) {
	const places = placesOf(draft, column);
	return places.length === 1 ? splitDimension(places[0][2]).bucket || "" : null;
}

// regroupPlace groups the date field at one place of the draft by bucket (""
// for the exact date); a ranking on it follows. A grouping the same axis
// already has is not made twice. It changes the draft and says whether it did.
export function regroupPlace(draft, axis, index, bucket) {
	const key = draft[axis]?.[index];
	if (key === undefined) return false;
	const column = splitDimension(key).column;
	const regrouped = bucket ? `${column}@${bucket}` : column;
	if (regrouped === key || draft[axis].includes(regrouped)) return false;
	draft[axis][index] = regrouped;
	if (draft.rowRule?.field === key) draft.rowRule = { ...draft.rowRule, field: regrouped };
	return true;
}

// regroupField is the field list's grouping of a date field: it regroups the
// field where the draft places it once, so the list and the Rows or Columns
// box never disagree. It says whether the draft changed.
export function regroupField(draft, column, bucket) {
	const places = placesOf(draft, column);
	return places.length === 1 && regroupPlace(draft, places[0][0], places[0][1], bucket);
}

// displayKeys are the settings of a value that change only how it is shown:
// the warehouse is asked the same thing whatever they are. Show values as
// and the value compared with are among them: every way of showing a value
// (a share, a difference, a running total, the prior year) is worked out in
// the browser from the totals the pivot already has.
export const displayKeys = ["format", "decimals", "name", "direction", "letters", "flagAbove", "tolerance", "showAs", "compareTo"];

// restyledPivot is the applied pivot with the draft's display settings, when
// the draft differs from it in those alone (a value's format changed to
// Millions, say), so the change shows at once, with no new query; null when
// the draft changes anything the warehouse is asked.
export function restyledPivot(draft, pivot) {
	if (!draft || !pivot || draftIsApplied(draft, pivot)) return null;
	const shape = appliedShape(draft);
	if ((shape.measures || []).length !== (pivot.measures || []).length) return null;
	const measures = pivot.measures.map((measure, index) => {
		const next = { ...measure };
		for (const key of displayKeys) {
			if (shape.measures[index][key] === undefined) delete next[key];
			else next[key] = shape.measures[index][key];
		}
		return next;
	});
	const restyled = { ...pivot, measures };
	return draftIsApplied(draft, restyled) ? restyled : null;
}

// draftIsApplied is true when applying the draft would change nothing.
export function draftIsApplied(draft, pivot) {
	if (!draft || !pivot) return false;
	// Keys are compared in sorted order: a setting added later (a compared
	// value) is the same pivot whichever order its keys were set in.
	const clean = (value) => JSON.stringify(value, (key, item) => {
		if ((key === "rowRule" && !item) || (key === "filters" && !item?.length)) return undefined;
		if (!item || typeof item !== "object" || Array.isArray(item)) return item;
		return Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]]));
	});
	// The panel fills in the settings a value leaves to their defaults, which a
	// pivot opened with the workbook may lack: that is no change.
	const filled = (shape) => ({ ...shape, measures: (shape.measures || []).map((measure) => normalizeMeasure({ ...measure })) });
	return clean(filled(appliedShape(draft))) === clean(filled(pivot));
}

// topRowsActive says whether the Top N action on a row field is on.
export function topRowsActive(draft, field) {
	return draft.rowRule?.limit > 0 && rankedField(draft.rowRule, draft.rows) === field;
}

// toggleTopRows is the Top 10 action on a row field: it keeps the ten members
// of that field with the largest first value, within each member of the field
// above it; used again on the same field it removes the ranking. It is the same
// row rule the ranking section edits, so it replaces a ranking on another field.
export function toggleTopRows(draft, field = draft.rows[0]) {
	if (!draft.rows.length || !draft.measures.length) return { refused: "Add a value to sort by first." };
	if (topRowsActive(draft, field)) return { rowRule: null };
	const rule = draft.rowRule;
	return { rowRule: { measureIndex: rule?.measureIndex ?? 0, direction: rule?.direction || "desc", limit: rule?.limit || 10, operator: rule?.operator || "", value: rule?.value || 0, field } };
}

// ratioFields are the fields a value takes when Ratio (sum ÷ sum) is chosen
// for it: an amount over a count, as revenue per order is Net sales divided
// by Transactions. A value already of an amount keeps it and is divided by
// the first count-like number; a value of a count becomes the first amount
// divided by that count. `columns` are the table's number columns, each with
// its type; with no amount among them, the value keeps its field.
export function ratioFields(column, columns) {
	const money = (columns || []).filter((candidate) => candidate.type === "currency");
	const counts = (columns || []).filter((candidate) => candidate.type !== "currency");
	const own = (columns || []).find((candidate) => candidate.key === column);
	if (own && own.type !== "currency" && money.length) return { column: money[0].key, denominator: own.key };
	const below = counts.find((candidate) => candidate.key !== column) || (columns || []).find((candidate) => candidate.key !== column);
	return { column, denominator: below?.key || "" };
}

// flatProblem says why the rows cannot be sorted as one list, or "". Tabular
// row labels and no subtotals, which it also needs, are set with it (asFlatList).
export const flatProblem = (draft) => ((draft?.rows || []).length < 2 ? "needs two row fields; one field is already one list" : "");

// asFlatList is the layout that sorts the rows as one list, and what had to
// change for it, in words.
export function asFlatList(draft) {
	const layout = pivotLayout(draft);
	const changed = [...(layout.layout === "tabular" ? [] : ["set Row labels to Tabular"]), ...(layout.subtotals ? ["turned Subtotals off"] : [])];
	return { layout: { layout: "tabular", subtotals: false, flat: true }, changed: changed.join(" and ") };
}

// exactDateToGroup is where the exact date is that leaves a value worked out
// along a period (the same period last year, year to date) all dashes:
// { axis, index, column }, or null when the value has its periods or no date
// in Rows or Columns could give it them by being grouped.
export function exactDateToGroup(showAs, draft, isDate) {
	if (!timeShowAsNote(showAs, draft).startsWith("Needs ")) return null;
	for (const axis of ["rows", "columns"]) {
		const index = (draft?.[axis] || []).length - 1;
		const { column, bucket } = splitDimension(draft?.[axis]?.[index] || "");
		if (index >= 0 && !bucket && isDate(column)) return { axis, index, column };
	}
	return null;
}

// timeShowAsNote says, under Show values as, when a choice worked out along
// a period (year to date, the same period last year) has none to work along:
// the last field in Rows or Columns must be a date grouped by day, week,
// month, quarter, year or a fiscal period. For the same period last year it
// says which period it is compared with, as the cells' titles do. "" when
// there is nothing to say.
export function timeShowAsNote(showAs, draft) {
	if (!timeKinds.includes(showAs)) return "";
	const grouped = (field) => /@(day|week|month|quarter|year|f[yqp](1[0-2]|[1-9]))$/.exec(String(field || ""))?.[1] || "";
	const along = grouped(draft?.rows?.at(-1)) || grouped(draft?.columns?.at(-1));
	if (!along) return "Needs a date field grouped by day, week, month, quarter or year as the last field in Rows or Columns: until then every cell shows –.";
	if (!/PriorYear$|^priorYear$/.test(showAs)) return "";
	const period = { day: "day", week: "week", month: "month", quarter: "quarter", year: "year" }[along] || "fiscal period";
	const missing = ` Where the pivot has no ${period} a year before, the cell shows –.`;
	if (along === "day") return `Along days, last year is the same weekday 52 weeks back, or the same date for dates that are not every day (the first of each month).${missing}`;
	if (along === "week") return `Along weeks, last year is the same week 52 weeks back.${missing}`;
	return `Each ${period} is compared with the same ${period} a year before.${missing}`;
}
