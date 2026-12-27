// A pivot worksheet made with "Pivot" from a data worksheet follows that
// worksheet's filters: whenever the pivot worksheet is shown, it takes the data
// worksheet's current ones. Editing the filters on the pivot worksheet itself
// ends the link, so it keeps its own from then on. The search is not followed:
// a pivot takes the one there was when it was made, as its own, and looking
// something up on the data worksheet later leaves the pivot alone.
// These are the pure decisions; worksheets.js and query-history.js apply them.

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const filtersOf = (view) => view?.filters || [];

// followedScope is the filters a following table should use now, or
// null when it follows nothing usable. `sheets` are the workbook's worksheets
// and `tableOf` finds a worksheet's connected table. A source that is gone, or
// now reads a different table, ends the link (`unlink: true`).
export function followedScope(table, sheets, tableOf) {
	const id = table?.followsWorksheetId;
	if (!id || table.followPaused) return null;
	const origin = sheets.find((sheet) => sheet.id === id);
	const originTable = origin ? tableOf(origin) : null;
	if (!originTable || originTable.source !== table.source) return { unlink: true };
	return { unlink: false, filters: filtersOf(originTable.view) };
}

// scopeDiffers reports whether the current filters are not those of `scope`.
export function scopeDiffers(current, scope) {
	return !same(filtersOf(current), filtersOf(scope));
}

// changedOwnScope reports whether the filters differ between two query
// definitions (a sort, search or page size change does not count).
export function changedOwnScope(previous, next) {
	return !same(filtersOf(previous), filtersOf(next));
}

// pausedOrigin is the worksheet a pivot used to follow and could follow again:
// the person gave the pivot its own filters, and the worksheet is
// still there and reads the same table. Null otherwise.
export function pausedOrigin(table, sheets, tableOf) {
	if (!table?.followsWorksheetId || !table.followPaused) return null;
	const origin = sheets.find((sheet) => sheet.id === table.followsWorksheetId);
	const originTable = origin ? tableOf(origin) : null;
	return originTable && originTable.source === table.source ? origin : null;
}

export const relinkText = (originName) => `Follow ${originName} again`;

export function followNote(originName) {
	return `Filters follow ${originName}`;
}
