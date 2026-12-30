// Values shown as a share of the group one level above them ("% of parent row
// total", "% of parent column total"). A row's parent is the subtotal of its
// group as its line shows it, so under a Top N inside groups the sum of the
// rows shown. A balance at a date has no subtotals among the pivot's own, so
// they are read. A column's parent is the row's total over the columns of its
// group (a year's months), which a pivot does not otherwise read. Pure.
import { cellsToAddUp } from "./pivot-blend-model.js";
import { rankedInBrowser } from "./pivot-draft.js";

const shows = (pivot, kind) => (pivot?.measures || []).filter((measure) => measure.showAs === kind);

// parentReads says which further reads a pivot's shares of a parent need:
// { rows, columns }.
export function parentReads(pivot) {
	const inRows = (pivot?.rows || []).length > 1 ? shows(pivot, "percentOfParentRow") : [];
	return {
		rows: inRows.some((measure) => measure.timeRule),
		columns: (pivot?.columns || []).length > 1 && shows(pivot, "percentOfParentColumn").length > 0,
	};
}

// changesParents says a pivot differing from the one shown only in how its
// values are shown cannot be drawn from the result here: a share needs totals
// it was read without, or a Top N now ranks by a share of a parent (or no
// longer does), which keeps other rows.
export function changesParents(next, shown, result) {
	const ranks = (pivot) => rankedInBrowser(pivot) && pivot.measures[pivot.rowRule.measureIndex].showAs;
	const [now, before] = [ranks(next), ranks(shown)];
	if (now !== before && [now, before].includes("percentOfParentRow")) return true;
	const wanted = parentReads(next);
	return Boolean((wanted.rows && !result?.parents?.rows) || (wanted.columns && !result?.parents?.columns));
}

// parentRequests are those reads: the pivot's request without its innermost
// row field and its rule, and without its innermost column field. `spread` is
// the row or column field a compared table's months are shared out over, whose
// totals add up its weeks: the groups are then read with that field. So they
// are when `ownRows` says a compared table is kept to the pivot's own rows: a
// group's total covers the months it has, which only its cells say.
export function parentRequests(request, pivot, { spread = "", ownRows = false } = {}) {
	const wanted = parentReads(pivot);
	const asked = {};
	const byCells = ownRows || request.rows?.at(-1) === spread;
	if (wanted.rows) asked.rows = { ...request, rows: byCells ? request.rows : request.rows.slice(0, -1), rowRule: undefined, ...(ownRows ? { limit: Math.max(request.limit || 0, cellsToAddUp) } : {}) };
	if (wanted.columns) asked.columns = { ...request, columns: request.columns.slice(0, -1) };
	return asked;
}
