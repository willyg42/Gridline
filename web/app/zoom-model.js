// The zoom levels and the rules for them, apart from the page so they can be
// tested on their own.
export const zoomLevels = [50, 75, 90, 100, 110, 125, 150, 175, 200];
export const minimumZoom = 50;
export const maximumZoom = 200;

// validZoom is a whole percentage within the range, or 100.
export function validZoom(value) {
	const percent = Math.round(Number(value));
	return Number.isFinite(percent) && percent >= minimumZoom && percent <= maximumZoom ? percent : 100;
}

// nextZoom is the next level up (direction > 0) or down from `current`, which
// need not be a level itself; it stays at the ends of the range.
export function nextZoom(current, direction) {
	const percent = validZoom(current);
	if (direction > 0) return zoomLevels.find((level) => level > percent) ?? maximumZoom;
	return [...zoomLevels].reverse().find((level) => level < percent) ?? minimumZoom;
}
