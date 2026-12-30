// A pivot's Top N or value filter on a value Snowflake cannot rank: one shown
// as something other than its amount (a % difference from the target, a share
// of the total) or one from a table the pivot is compared with. The query
// brings every row; this keeps the ones the rule keeps, by each row's total as
// it is shown, after the other table's values are joined in. It filters what
// the server's own rule filters (the cells and the row totals) and ranks as it
// ranks: whole rows across the pivot, a row field's items within their parent.
import { buildPivotMatrix, tupleKey } from "./globals.js";

const keeps = (rule, value) => {
	switch (rule.operator) {
		case "greater_than": return value > rule.value;
		case "greater_than_or_equal": return value >= rule.value;
		case "less_than": return value < rule.value;
		case "less_than_or_equal": return value <= rule.value;
	}
	return true;
};

// rankedHere says the pivot's rule keeps only some rows by a value the
// request could not send (see requestRowRule).
export function rankedHere(pivot, sent) {
	const rule = pivot?.rowRule;
	if (!rule || !(rule.limit > 0 || rule.operator) || sent) return false;
	return Boolean(pivot.measures?.[rule.measureIndex]);
}

// keepShownRows keeps the rows the rule keeps. A value shown as a percentage
// is compared as the fraction it is (-2% is -0.02), as the filter box reads it.
export function keepShownRows(result, pivot) {
	const rule = pivot.rowRule;
	const measure = pivot.measures[rule.measureIndex];
	// Every row is here, so each group's subtotals are its own, whole.
	const matrix = buildPivotMatrix({ ...result, rankedHere: true }, pivot);
	const fields = matrix.rowFields;
	if (!fields.length) return result;
	const level = rule.field ? Math.max(0, fields.indexOf(rule.field)) : fields.length - 1;
	const groups = new Map();
	const visit = (nodes, parent) => {
		for (const node of nodes) {
			if (node.level === level) {
				const group = rule.field ? parent : "";
				if (!groups.has(group)) groups.set(group, []);
				groups.get(group).push(node);
			} else visit(node.children, node.key);
		}
	};
	visit(matrix.rows, "");
	const kept = new Set();
	for (const members of groups.values()) {
		const ranked = members
			.map((node) => ({ node, value: Number(matrix.shownRowTotal(measure, node.key)) }))
			.filter(({ value }) => value !== null && Number.isFinite(value) && keeps(rule, value))
			.sort((left, right) => (rule.direction === "desc" ? right.value - left.value : left.value - right.value));
		for (const { node } of rule.limit > 0 ? ranked.slice(0, rule.limit) : ranked) kept.add(node.key);
	}
	const keepRow = (row) => kept.has(tupleKey(fields.slice(0, level + 1).map((field) => row[field] ?? null)));
	const narrow = (part) => (part ? { ...part, rows: (part.rows || []).filter(keepRow) } : part);
	return { ...result, leaf: narrow(result.leaf), rowTotals: narrow(result.rowTotals), rankedHere: true };
}
