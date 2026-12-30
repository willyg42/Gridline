// The matrix of the pivot on screen, worked out once: the grid, its charts and
// a collapse or expand read the same one until the result or the pivot's
// settings change.
import { buildPivotMatrix } from "./globals.js";
import { orderSignature } from "./sort-order.js";

let last = null;

// settingsWithoutOrder is a pivot's settings as text, without the order its
// rows are shown in: a sort alone changes no value, so the matrix and the rows
// already worked out serve it. A Top N or value rule also chooses the rows, and
// a value compared with the row before changes with the order: those keep it.
export function settingsWithoutOrder(pivot) {
	const { labelSort, columnSort, rowRule, ...rest } = pivot || {};
	const ordered = rowRule?.limit > 0 || rowRule?.operator || (rest.measures || []).some((measure) => String(measure.showAs || "").endsWith("FromPreviousRow"));
	return JSON.stringify(ordered ? pivot : rest);
}

export function pivotMatrix(result, pivot) {
	const key = `${settingsWithoutOrder(pivot)}${orderSignature()}`;
	// The pivot's own values are found again by identity, so a copy starts afresh.
	if (last && last.result === result && last.measures === pivot?.measures && last.key === key) return last.matrix;
	last = { result, measures: pivot?.measures, key, matrix: buildPivotMatrix(result, pivot) };
	return last.matrix;
}

// Past this many cells the matrix is worked out before the pivot is drawn.
const cellsWorkedOutFirst = 5000;
const pause = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// prepareMatrix works out a large result's matrix in a turn of its own, so the
// page answers between reading a pivot and drawing it.
export async function prepareMatrix(result, pivot) {
	if ((result?.leaf?.rows?.length || 0) < cellsWorkedOutFirst) return;
	await pause();
	pivotMatrix(result, pivot);
	await pause();
}
