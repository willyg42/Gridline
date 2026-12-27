// What the Pivot panel's choices are, in words: on the pivot sheet before its
// first Update, and beside a date field that keeps only its latest periods. Pure.
import { dimensionLabel, splitDimension } from "./field-keys.js";
import { describeFilter } from "./filter-model.js";
import { cleanLatestPeriods } from "./latest-periods.js";
import { draftProblem, isStartingCount, shownMeasureLabel } from "./pivot-draft.js";
import { keptPeriodOf } from "./pivot-field-menu-model.js";

// periodsMark says which periods of a field in Rows or Columns are kept:
// "latest 2 whole months", "whole months only", or "" when all of them are.
// A date placed twice (year, then month) is marked where its shortest is.
export function periodsMark(draft, key) {
	const { column, bucket } = splitDimension(key);
	if (!draft?.wholePeriods || !bucket || keptPeriodOf(draft, column) !== bucket) return "";
	const latest = cleanLatestPeriods(draft.latestPeriods);
	if (!latest) return `whole ${bucket}s only`;
	return latest === 1 ? `latest whole ${bucket}` : `latest ${latest} whole ${bucket}s`;
}

// pickedSoFar is what the pivot sheet says while fields are chosen and no
// pivot is built: { text, ready }, ready once Update can build it. Null
// before anything is chosen (a new pivot's row count is not a choice).
export function pickedSoFar(draft, columns) {
	const { rows = [], columns: across = [], measures = [], filters = [] } = draft || {};
	const chosen = measures.length === 1 && isStartingCount(measures[0]) ? [] : measures;
	if (!rows.length && !across.length && !chosen.length && !filters?.length) return null;
	const field = (key) => [dimensionLabel(columns, key), periodsMark(draft, key)].filter(Boolean).join(", ");
	const listed = (name, items) => (items.length ? [`${name}: ${items.join("; ")}`] : []);
	const parts = [
		...listed("Rows", rows.map(field)),
		...listed("Columns", across.map(field)),
		...listed("Values", measures.map((measure) => shownMeasureLabel(measure, measures, columns))),
		...listed("Filters", (filters || []).map((filter) => describeFilter(filter, columns.find((column) => column.key === filter.column)))),
	];
	const problem = draftProblem(draft);
	const next = !rows.length && !across.length ? "Add a field to Rows or Columns next." : problem || "Choose Update to build the pivot table.";
	return { text: `Picked so far. ${parts.join(". ")}. ${next}`, ready: !problem };
}
