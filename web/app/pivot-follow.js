// A pivot worksheet made with "Pivot" from a data worksheet follows that
// worksheet's search and filters: whenever the pivot worksheet is shown, it
// takes the data worksheet's current ones. Editing the search or filters on the
// pivot worksheet itself ends the link, so it keeps its own from then on.
// These are the pure decisions; worksheets.js and query-history.js apply them.

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const scopeOf = (view) => ({ search: view?.search || "", searchColumns: view?.searchColumns || [], filters: view?.filters || [] });

// followedScope is the search and filters a following table should use now, or
// null when it follows nothing usable. `sheets` are the workbook's worksheets
// and `tableOf` finds a worksheet's connected table. A source that is gone, or
// now reads a different table, ends the link (`unlink: true`).
export function followedScope(table, sheets, tableOf) {
	const id = table?.followsWorksheetId;
	if (!id || table.followPaused) return null;
	const origin = sheets.find((sheet) => sheet.id === id);
	const originTable = origin ? tableOf(origin) : null;
	if (!originTable || originTable.source !== table.source) return { unlink: true };
	return { unlink: false, ...scopeOf(originTable.view) };
}

// scopeDiffers reports whether the current search and filters are not `scope`.
export function scopeDiffers(current, scope) {
	return !same(scopeOf(current), scopeOf(scope));
}

// changedOwnScope reports whether the search or filters differ between two
// query definitions (a sort or page size change does not count).
export function changedOwnScope(previous, next) {
	return !same([previous.search, previous.searchColumns || [], previous.filters], [next.search, next.searchColumns || [], next.filters]);
}

// pausedOrigin is the worksheet a pivot used to follow and could follow again:
// the person gave the pivot its own search or filters, and the worksheet is
// still there and reads the same table. Null otherwise.
export function pausedOrigin(table, sheets, tableOf) {
	if (!table?.followsWorksheetId || !table.followPaused) return null;
	const origin = sheets.find((sheet) => sheet.id === table.followsWorksheetId);
	const originTable = origin ? tableOf(origin) : null;
	return originTable && originTable.source === table.source ? origin : null;
}

export const relinkText = (originName) => `Follow ${originName} again`;

export function followNote(originName) {
	return `Search and filters follow ${originName}`;
}
