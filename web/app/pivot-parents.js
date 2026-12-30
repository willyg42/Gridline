// Values shown as a share of the group one level above them ("% of parent row
// total", "% of parent column total"). A row's parent is the subtotal of its
// group over every row of it, as a grand total covers every row, so under a
// Top N, whose subtotals add up only the rows kept, those subtotals are read
// once more without it. A column's parent is the row's total over the columns
// of its group (a year's months), which a pivot does not otherwise read. Pure.
import { otherInGroups } from "./globals.js";
import { cellsToAddUp } from "./pivot-blend-model.js";
import { rankedInBrowser } from "./pivot-draft.js";

const shows = (pivot, kind) => (pivot?.measures || []).filter((measure) => measure.showAs === kind);

// parentReads says which further reads a pivot's shares of a parent need:
// { rows, columns }. `ranked` says its rule is applied in the browser, which
// then has every row.
export function parentReads(pivot, ranked = false) {
	const rows = pivot?.rows || [];
	const rule = pivot?.rowRule;
	const inRows = rows.length > 1 ? shows(pivot, "percentOfParentRow") : [];
	const at = rule?.field ? Math.max(0, rows.indexOf(rule.field)) : rows.length - 1;
	const narrowed = Boolean(rule && (rule.limit > 0 || rule.operator)) && !ranked && !otherInGroups(pivot) && at > 0;
	return {
		// A balance at a date has no subtotals among the pivot's own.
		rows: inRows.length > 0 && (narrowed || inRows.some((measure) => measure.timeRule)),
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
	const wanted = parentReads(next, Boolean(result?.rankedHere));
	return Boolean((wanted.rows && !result?.parents?.rows) || (wanted.columns && !result?.parents?.columns));
}

// parentRequests are those reads: the pivot's request without its innermost
// row field and its rule, and without its innermost column field. `spread` is
// the row or column field a compared table's months are shared out over, whose
// totals add up its weeks: the groups are then read with that field. So they
// are when `ownRows` says a compared table is kept to the pivot's own rows: a
// group's total covers the months it has, which only its cells say.
export function parentRequests(request, pivot, { ranked = false, spread = "", ownRows = false } = {}) {
	const wanted = parentReads(pivot, ranked);
	const asked = {};
	const byCells = ownRows || request.rows?.at(-1) === spread;
	if (wanted.rows) asked.rows = { ...request, rows: byCells ? request.rows : request.rows.slice(0, -1), rowRule: undefined, ...(ownRows ? { limit: Math.max(request.limit || 0, cellsToAddUp) } : {}) };
	if (wanted.columns) asked.columns = { ...request, columns: request.columns.slice(0, -1) };
	return asked;
}
