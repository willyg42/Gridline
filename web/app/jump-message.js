// What to tell a person while a jump to a far row is loading. Jumping deep into a
// sorted result makes Snowflake sort every row first, which takes seconds however
// far the jump goes, so a sorted jump says so and says it can be cancelled.
import { number } from "./format.js";

// A page this deep is slow enough to need a warning when the result is sorted.
const slowSortedRow = 100_000;

export function isSortedJump(query) {
	return Boolean(query?.sort) || (query?.thenBy?.length || 0) > 0;
}

export function jumpMessage({ row, sorted, exactCount }) {
	const place = number.format(row);
	if (sorted && row > slowSortedRow) {
		const total = Number.isFinite(exactCount) && exactCount >= row ? ` all ${number.format(exactCount)} rows` : " every row";
		return `Sorting${total} in Snowflake to reach row ${place}. The first jump in a sorted view can take 15 seconds or more; Cancel stops it.`;
	}
	if (row > 1_000_000) return `Locating row ${place} in Snowflake\u2026 Deep jumps may take longer.`;
	return `Locating row ${place}\u2026`;
}
