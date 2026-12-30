// The rules for how columns are arranged: order, which are hidden, which are
// pinned ("frozen") to the left, and their widths. Pure functions over plain
// data, so every rule can be tested without a browser.
//
// A layout is { order: [key], hidden: [key], pinned: [key], widths: { key: px } },
// with `groups` (see column-groups.js) when columns are grouped.
// Functions return new values and never modify their arguments.
import { normalizeGroups } from "./column-groups.js";

export const minimumColumnWidth = 80;
export const maximumColumnWidth = 600;

export function clampColumnWidth(width) {
	// A width that is not a number (a column drawn without one) is the narrowest, never 0.
	const number = Number(width);
	return Number.isFinite(number) ? Math.max(minimumColumnWidth, Math.min(maximumColumnWidth, number)) : minimumColumnWidth;
}

// columnMatchesQuery is the column search used by the Columns panel and the
// source picker: a case-insensitive match on label, key, or type. `query` is
// expected trimmed and lower-case.
export function columnMatchesQuery(column, query) {
	return !query || `${column.label} ${column.key} ${column.type}`.toLowerCase().includes(query);
}

export function visibleColumnCount(layout) {
	return layout.order.length - layout.hidden.length;
}

export function defaultLayout(availableKeys) {
	return { order: [...availableKeys], hidden: [], pinned: [], widths: {} };
}

// normalizeLayout reconciles a saved layout with the columns that exist now:
// drops columns that are gone, puts new ones (or ones that come back, as when a
// restriction is lifted) where the table has them, or at the end once the
// columns have been rearranged, keeps at least one column
// visible, keeps restricted columns hidden, keeps pins to visible columns (up
// to the limit), and clamps widths.
// `withheld` are the columns a table rule keeps out for now: each remembers its
// place (the column before it), its width and whether it was hidden, to come
// back to as it was when it is lifted. Once back, nothing of it is kept here.
export function normalizeLayout(layout, availableKeys, maximumPinned, withheld = []) {
	const available = new Set(availableKeys);
	const out = new Set(withheld);
	const kept = layout.order.filter((key, index, keys) => available.has(key) && keys.indexOf(key) === index);
	const parked = (layout.withheld || []).filter((entry) => !kept.includes(entry.key));
	layout.order.forEach((key, index) => {
		if (available.has(key) || !out.has(key) || parked.some((entry) => entry.key === key)) return;
		parked.push({ key, after: layout.order[index - 1] || "", ...(layout.widths[key] ? { width: layout.widths[key] } : {}), ...(layout.hidden.includes(key) && !layout.restricted?.includes(key) ? { hidden: true } : {}) });
	});
	const returned = parked.filter((entry) => available.has(entry.key));
	for (const { key, after } of returned) {
		// The column before may itself be out still: the one before that.
		let before = after;
		for (let steps = 0; before && !kept.includes(before) && steps < parked.length; steps += 1) before = parked.find((entry) => entry.key === before)?.after || "";
		kept.splice(before && kept.includes(before) ? kept.indexOf(before) + 1 : before ? kept.length : 0, 0, key);
	}
	const stillOut = parked.filter((entry) => !available.has(entry.key));
	const order = [...kept, ...availableKeys.filter((key) => !kept.includes(key))];
	const restricted = (layout.restricted || []).filter((key, index, keys) => available.has(key) && keys.indexOf(key) === index);
	let hidden = [...new Set([...layout.hidden, ...restricted, ...returned.filter((entry) => entry.hidden).map((entry) => entry.key)])].filter((key) => available.has(key));
	// At least one column shows: the last hidden one that is not restricted.
	if (hidden.length >= availableKeys.length) {
		const shown = hidden.findLast((key) => !restricted.includes(key)) ?? hidden.at(-1);
		hidden = hidden.filter((key) => key !== shown);
	}
	// A frozen column hidden by a collapsed group stays frozen, to be frozen
	// again when the group opens.
	const folded = new Set((layout.groups || []).filter((group) => group.collapsed).flatMap((group) => group.keys));
	const hiddenSet = new Set(hidden.filter((key) => !folded.has(key)));
	const pinned = layout.pinned
		.filter((key, index, keys) => available.has(key) && !hiddenSet.has(key) && keys.indexOf(key) === index)
		.slice(0, maximumPinned);
	const widths = {};
	for (const { key, width } of returned) if (width) widths[key] = clampColumnWidth(width);
	for (const [key, width] of Object.entries(layout.widths)) {
		if (available.has(key) && Number.isFinite(Number(width))) widths[key] = clampColumnWidth(width);
	}
	const groups = normalizeGroups(layout.groups || [], order);
	return { order, hidden, pinned, widths, ...(groups.length ? { groups } : {}), ...(restricted.length ? { restricted } : {}), ...(stillOut.length ? { withheld: stillOut } : {}), ...(layout.sortOrders ? { sortOrders: layout.sortOrders } : {}) };
}

// columnNeighbour is the column shown beside `key`, a step to the left (-1)
// or right (1), past hidden ones, among the frozen columns or the others; null
// at the edge.
export function columnNeighbour(columns, pinnedKeys, key, step) {
	const index = (columns || []).findIndex((column) => column.key === key);
	const neighbour = index < 0 ? null : columns[index + step];
	if (!neighbour) return null;
	const pinned = new Set(pinnedKeys || []);
	return pinned.has(key) === pinned.has(neighbour.key) ? neighbour : null;
}

// moveColumn puts `sourceKey` where `targetKey` is. It returns the new order, or
// null when there is nothing to do.
export function moveColumn(order, sourceKey, targetKey) {
	if (!sourceKey || sourceKey === targetKey) return null;
	const sourceIndex = order.indexOf(sourceKey);
	const targetIndex = order.indexOf(targetKey);
	if (sourceIndex < 0 || targetIndex < 0) return null;
	const moved = [...order];
	moved.splice(sourceIndex, 1);
	moved.splice(targetIndex, 0, sourceKey);
	return moved;
}

// pinnedFirst moves the pinned columns to the front, each group keeping its order.
function pinnedFirst(order, pinnedKeys) {
	const pinned = order.filter((key) => pinnedKeys.has(key));
	return { pinned, order: [...pinned, ...order.filter((key) => !pinnedKeys.has(key))] };
}

// withVisibility shows or hides a column. Hiding also unpins it, and the last
// visible column cannot be hidden (null). A restricted column stays hidden.
export function withVisibility(layout, key, visible) {
	if (!visible && visibleColumnCount(layout) <= 1) return null;
	const hidden = new Set(layout.hidden);
	if (visible && layout.restricted?.includes(key)) return { hidden: [...hidden], pinned: layout.pinned };
	if (visible) {
		hidden.delete(key);
		return { hidden: [...hidden], pinned: layout.pinned };
	}
	hidden.add(key);
	return { hidden: [...hidden], pinned: layout.pinned.filter((pinnedKey) => pinnedKey !== key) };
}

// withRestriction restricts a column: it is hidden and stays hidden until the
// restriction is lifted. The last visible column cannot be restricted (null).
export function withRestriction(layout, key) {
	const hiding = layout.hidden.includes(key) ? { hidden: [...layout.hidden], pinned: layout.pinned } : withVisibility(layout, key, false);
	if (!hiding) return null;
	return { ...hiding, restricted: [...new Set([...(layout.restricted || []), key])] };
}

// withoutRestriction lifts a column's restriction. It stays hidden, to be shown
// as any hidden column is.
export function withoutRestriction(layout, key) {
	return { restricted: (layout.restricted || []).filter((restricted) => restricted !== key) };
}

// withPinToggled pins or unpins one column, which moves pinned columns to the
// front. It returns null when pinning would exceed the limit.
export function withPinToggled(layout, key, maximumPinned) {
	const pinned = new Set(layout.pinned);
	if (pinned.has(key)) pinned.delete(key);
	else {
		if (pinned.size >= maximumPinned) return null;
		pinned.add(key);
	}
	return pinnedFirst(layout.order, pinned);
}

// withFrozen pins exactly the given columns (those that are visible), moving
// them to the front. It returns null when there are more than the limit.
export function withFrozen(layout, keys, visibleKeys, maximumPinned) {
	const visible = new Set(visibleKeys);
	const frozen = [...new Set(keys)].filter((key) => visible.has(key));
	if (frozen.length > maximumPinned) return null;
	return pinnedFirst(layout.order, new Set(frozen));
}

// layoutedColumns is the list of columns the grid shows: the layout's order,
// without hidden columns, limited to those the server returned (or that are
// calculated), carrying their width and whether they are pinned. A width set by
// hand wins over a fitted one, which wins over the server's default.
export function layoutedColumns({ layout, returnedKeys, metadata, fitted = {} }) {
	const hidden = new Set(layout.hidden);
	const pinned = new Set(layout.pinned);
	return layout.order
		.filter((key) => !hidden.has(key) && (returnedKeys.has(key) || metadata.get(key)?.calculated))
		.map((key) => ({ ...metadata.get(key), width: layout.widths[key] || fitted[key] || metadata.get(key).width, pinned: pinned.has(key) }));
}

// rowNumberWidth is the width of the row-number gutter: wide enough for the
// largest row number loaded, with thousands separators ("3,994,001"), and never
// narrower than the usual 52 pixels.
export function rowNumberWidth(largestRowNumber) {
	const characters = Math.max(1, Number(largestRowNumber) || 1).toLocaleString("en-US").length;
	return Math.max(52, (characters * 8) + 20);
}

// columnPinnedOffsets is how far from the left edge each pinned column sticks:
// after the row-number gutter, stacked by width.
export function columnPinnedOffsets(columns, gutter = 52) {
	const offsets = new Map();
	let left = gutter;
	for (const column of columns) {
		if (!column.pinned) continue;
		offsets.set(column.key, left);
		left += column.width;
	}
	return offsets;
}

// snappedScrollLeft is a sideways scroll position moved to a column's start,
// as a spreadsheet scrolls past frozen columns a whole column at a time: the
// column at the frozen edge never shows a slice ("ess date"). The nearest
// start, or the next one ("up") when a column is being brought into view at
// the right. Without frozen columns it is unchanged.
export function snappedScrollLeft(columns, scrollLeft, maxScroll = Infinity, mode = "nearest") {
	if (!(columns || []).some((column) => column.pinned)) return scrollLeft;
	let start = 0;
	for (const column of columns) {
		if (column.pinned) continue;
		const width = Number(column.width) || 0;
		const end = start + width;
		if (scrollLeft < end) {
			if (scrollLeft <= start) return start;
			const snapped = mode === "up" || scrollLeft - start > width / 2 ? end : start;
			return Number.isFinite(maxScroll) ? Math.min(snapped, Math.max(0, maxScroll)) : snapped;
		}
		start = end;
	}
	return scrollLeft;
}

// revealingScrollLeft is where a grid scrolls to bring a column wholly into
// view past the row numbers (gutter) and the frozen columns. Brought in at
// the right, past frozen columns, it stops at a column's start, so the one at
// the frozen edge is never cut. A frozen column needs no scrolling.
export function revealingScrollLeft(columns, index, { scrollLeft = 0, viewportWidth = 0, gutter = 52, maxScroll = Infinity } = {}) {
	const width = (column) => Number(column.width) || 0;
	const target = columns?.[index];
	if (!target || target.pinned) return scrollLeft;
	const pinnedWidth = columns.filter((column) => column.pinned).reduce((total, column) => total + width(column), 0);
	const available = Math.max(1, viewportWidth - gutter - pinnedWidth);
	const start = columns.slice(0, index).filter((column) => !column.pinned).reduce((total, column) => total + width(column), 0);
	const end = start + width(target);
	if (start < scrollLeft) return start;
	if (end > scrollLeft + available) return Math.max(0, Math.min(start, snappedScrollLeft(columns, end - available, maxScroll, "up")));
	return scrollLeft;
}

// rightEndSnap is where a grid scrolled all the way right comes to rest with
// frozen columns: at the start of the column cut at the frozen edge, so it is
// whole, when the free space past the last column (spareRight) leaves the
// last column whole there too; otherwise where it is.
export function rightEndSnap(columns, scrollLeft, spareRight) {
	if (!(columns || []).some((column) => column.pinned)) return scrollLeft;
	let start = 0;
	for (const column of columns) {
		if (column.pinned) continue;
		const end = start + (Number(column.width) || 0);
		if (scrollLeft < end) return scrollLeft > start && scrollLeft - start <= spareRight ? start : scrollLeft;
		start = end;
	}
	return scrollLeft;
}

// cutColumnAtRight finds the column cut by the grid's right edge and how
// many of its pixels lie past it, so its values can be drawn in the part that
// shows: a number is set against the cell's right side, which is out of view.
// Positions are in the grid's own pixels: the row-number gutter, then the
// frozen columns, then the others scrolled by scrollLeft. Null when no column
// is cut, or too little of it shows to hold anything (minimumShown).
export function cutColumnAtRight(columns, { scrollLeft = 0, viewportWidth = 0, gutter = 52, minimumShown = 24 } = {}) {
	const pinnedWidth = (columns || []).filter((column) => column.pinned).reduce((total, column) => total + (Number(column.width) || 0), 0);
	const frozenEdge = gutter + pinnedWidth;
	let offset = 0;
	for (const [index, column] of (columns || []).entries()) {
		if (column.pinned) continue;
		const width = Number(column.width) || 0;
		const left = frozenEdge + offset - scrollLeft;
		offset += width;
		const right = left + width;
		if (right <= viewportWidth) continue;
		if (left >= viewportWidth) return null;
		const shown = viewportWidth - Math.max(left, frozenEdge);
		return shown >= minimumShown ? { index, key: column.key, hidden: right - viewportWidth } : null;
	}
	return null;
}

// hiddenRuns finds, for each shown column, the hidden columns just before it in
// the layout's order, and the hidden columns after the last shown one, so the
// header can mark where columns were hidden.
export function hiddenRuns(layout, shownKeys) {
	const shown = new Set(shownKeys);
	// A restricted column is not offered to be shown again.
	const hidden = new Set(layout.hidden.filter((key) => !layout.restricted?.includes(key)));
	const before = new Map();
	let pending = [];
	for (const key of layout.order) {
		if (hidden.has(key)) pending.push(key);
		else if (shown.has(key)) {
			if (pending.length) before.set(key, pending);
			pending = [];
		}
	}
	return { before, after: pending };
}
