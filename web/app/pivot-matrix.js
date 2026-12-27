// The matrix of the pivot on screen, worked out once: the grid, its charts and
// a collapse or expand read the same one until the result or the pivot's
// settings change.
import { buildPivotMatrix } from "./globals.js";

let last = null;

export function pivotMatrix(result, pivot) {
	const key = JSON.stringify(pivot);
	// The pivot's own values are found again by identity, so a copy starts afresh.
	if (last && last.result === result && last.measures === pivot?.measures && last.key === key) return last.matrix;
	last = { result, measures: pivot?.measures, key, matrix: buildPivotMatrix(result, pivot) };
	return last.matrix;
}
