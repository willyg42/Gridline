// The arithmetic behind the whole-table scrollbar. The grid only holds a few
// pages, and no browser can scroll an element a billion rows tall, so the thumb
// is placed on a fixed track by proportion instead.
import { number } from "./format.js";

const minimumThumb = 28;

// resultSize is how many rows the current result has: {rows, exact}, or null
// when that is not known. lastRow is the last loaded row's number, and more
// whether rows follow it. A filtered result has a size only once its matching
// rows are counted, because the table's own count would be wrong for it.
export function resultSize({ filtered, matching = null, exactCount = null, approximateRows = 0, lastRow, more }) {
	if (!lastRow) return null;
	if (!more) return { rows: lastRow, exact: true };
	const counted = filtered ? matching : exactCount;
	const rows = Number(counted ?? (filtered ? 0 : approximateRows));
	// A figure the loaded rows have already passed says nothing about the end.
	if (!(rows > lastRow)) return null;
	return { rows, exact: counted !== null };
}

// thumbAt places the thumb. first is how many rows are above the view, which
// may be a fraction, and visible how many rows fit in it.
export function thumbAt({ rows, first, visible, track }) {
	const height = Math.min(track, Math.max(minimumThumb, (visible / rows) * track));
	const furthest = Math.max(0, rows - visible);
	const share = furthest ? Math.min(1, Math.max(0, first / furthest)) : 0;
	return { top: share * (track - height), height };
}

// rowAt is the row at the top of the view when the thumb is at top.
export function rowAt({ rows, top, height, visible, track }) {
	const room = track - height;
	const share = room > 0 ? Math.min(1, Math.max(0, top / room)) : 0;
	return Math.min(rows, Math.round(share * Math.max(0, rows - visible)) + 1);
}

// loadedMark is the part of the track the loaded rows cover, at least 2 px.
export function loadedMark({ rows, firstRow, lastRow, track }) {
	const height = Math.max(2, ((lastRow - firstRow + 1) / rows) * track);
	return { top: Math.min(track - height, ((firstRow - 1) / rows) * track), height };
}

export function railLabel(row, size) {
	return `Row ${number.format(row)} of ${size.exact ? "" : "about "}${number.format(size.rows)}`;
}
