// The status shown while the warehouse works. Under a second nothing is shown
// when there is a page to keep looking at, so quick reads do not flash; after a
// second the elapsed time counts up, and after ten seconds the status says the
// work is still running. Query progress estimates are unreliable, so no
// percentage or time remaining is ever shown.

export const quietMilliseconds = 1000;
export const longMilliseconds = 10000;

export function elapsedText(milliseconds) {
	const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
	if (seconds < 60) return `${seconds} s`;
	return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}

// loadingView says whether the status is visible, whether it covers the grid
// (only when there is nothing loaded to look at), and the elapsed text.
export function loadingView(elapsedMilliseconds, hasPage) {
	const elapsed = Math.max(0, elapsedMilliseconds);
	return {
		visible: !hasPage || elapsed >= quietMilliseconds,
		covering: !hasPage,
		elapsed: elapsed >= quietMilliseconds ? elapsedText(elapsed) : "",
		long: elapsed >= longMilliseconds,
	};
}

// showsNullMarker is true for a source cell whose value is NULL in Snowflake.
// An empty text stays blank, and typed values, formulas and calculated columns
// keep their own display.
export function showsNullMarker(value, { formula = false, overlay = false, calculated = false, showingFormula = false } = {}) {
	return value === null && !formula && !overlay && !calculated && !showingFormula;
}
