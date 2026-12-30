// A pivot worksheet made with "Pivot" from a data worksheet starts with that
// worksheet's filters, and takes its current ones each time it is shown until
// its pivot is built. From then on the pivot keeps the filters it was built
// with, as in a spreadsheet: filtering the data worksheet leaves it alone, and
// a line above it offers the data worksheet's filters instead. Editing the
// filters on a pivot worksheet with no pivot yet ends the link too. The search
// is never followed: a pivot takes the one there was when it was made.
// These are the pure decisions; worksheets.js and query-history.js apply them.
import { uniqueRowsColumn } from "./unique-rows-model.js";

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const filtersOf = (view) => view?.filters || [];

// dataFilters are a data worksheet's filters as a pivot can use them: one on
// the count of unique rows is on a column its table does not have.
const dataFilters = (view) => filtersOf(view).filter((filter) => !view.unique || filter.column !== uniqueRowsColumn);

// linkedOrigin is the worksheet a pivot worksheet was made from, while it is
// still there and reads the same table, or null.
function linkedOrigin(table, sheets, tableOf) {
	const sheet = table?.followsWorksheetId ? sheets.find((each) => each.id === table.followsWorksheetId) : null;
	const origin = sheet ? tableOf(sheet) : null;
	return origin && origin.source === table.source ? { sheet, view: origin.view } : null;
}

// followedScope is the filters a following table with no pivot yet should use
// now, or null when it follows nothing usable. `sheets` are the workbook's
// worksheets and `tableOf` finds a worksheet's connected table. A source that
// is gone, or now reads a different table, ends the link (`unlink: true`).
export function followedScope(table, sheets, tableOf) {
	if (!table?.followsWorksheetId || table.followPaused) return null;
	const origin = linkedOrigin(table, sheets, tableOf);
	return origin ? { unlink: false, filters: dataFilters(origin.view) } : { unlink: true };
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

// pausedOrigin is the worksheet a pivot worksheet with no pivot used to follow
// and could follow again: the person gave it its own filters, and the
// worksheet is still there and reads the same table. Null otherwise.
export function pausedOrigin(table, sheets, tableOf) {
	return table?.followPaused ? linkedOrigin(table, sheets, tableOf)?.sheet || null : null;
}

// otherFilters is what a built pivot could use instead of its own filters:
// { sheet, filters } of the worksheet it was made from, when that one is
// filtered differently now. Null when they agree or it has none.
export function otherFilters(table, current, sheets, tableOf) {
	const origin = linkedOrigin(table, sheets, tableOf);
	const filters = origin ? dataFilters(origin.view) : null;
	return filters && scopeDiffers(current, { filters }) ? { sheet: origin.sheet, filters } : null;
}

// addedCalculatedColumns are the calculated columns the data worksheet has that
// a pivot worksheet made from it lacks: added after the pivot was made, they
// join its field list. Its own are left as they are.
export function addedCalculatedColumns(table, sheets, tableOf) {
	const origin = linkedOrigin(table, sheets, tableOf);
	if (!origin) return [];
	const own = table.calculatedColumns || [];
	const taken = new Set(own.flatMap((column) => [column.id, column.key, String(column.name).toLowerCase()]));
	return (tableOf(origin.sheet).calculatedColumns || []).filter((column) => ![column.id, column.key, String(column.name).toLowerCase()].some((mark) => taken.has(mark)));
}

export const relinkText = (originName) => `Follow ${originName} again`;
export const useFiltersText = (originName) => `Use ${originName}'s filters`;
export const keptFiltersText = (originName) => `This pivot keeps its own filters. ${originName} is now filtered differently.`;
