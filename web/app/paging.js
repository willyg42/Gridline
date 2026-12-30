// Query parameters, the page cache, cursor history, and how loaded pages are
// stitched into the rolling window. Pure functions over plain data.

export function isCalculatedColumnKey(key) {
	return String(key || "").startsWith("__calculated__");
}

// buildQueryParams is the query string for one page of a frozen query.
export function buildQueryParams(cursor, query) {
	const params = new URLSearchParams({ source: query.source, limit: String(query.pageSize), sort: query.sort, direction: query.direction });
	if (cursor) params.set("cursor", cursor);
	if (query.thenBy?.length) params.set("thenBy", JSON.stringify(query.thenBy));
	if (query.search) params.set("search", query.search);
	if (query.searchColumns?.length) params.set("searchColumns", JSON.stringify(query.searchColumns));
	if (query.filters.length) params.set("filters", JSON.stringify(query.filters));
	if (query.columns.length) params.set("columns", JSON.stringify(query.columns));
	if (query.calculatedColumns.length) params.set("calculatedColumns", JSON.stringify(query.calculatedColumns));
	if (query.unique) params.set("unique", "true");
	if (query.sortOrders?.length) params.set("sortOrders", JSON.stringify(query.sortOrders));
	return params;
}

// pageCacheKey identifies a page by its cursor and the query that produced it.
export function pageCacheKey(cursor, query) {
	return buildQueryParams(cursor, query).toString();
}

// projectedColumnKeys lists the columns to request: the visible ones in layout
// order, plus (until the provider reports it can evaluate formulas itself) the
// source columns that visible calculated columns depend on.
export function projectedColumnKeys({ layoutReady, columnLayout, calculatedColumns, supportsWarehouseFormulas }) {
	if (!layoutReady || columnLayout.order.length === 0) return [];
	const hidden = new Set(columnLayout.hidden);
	const projected = columnLayout.order.filter((key) => !hidden.has(key));
	// A column a table rule keeps out is asked for still: the server leaves it
	// out, until the rule is lifted and it comes back to its place. One hidden,
	// or back in the order already, is not.
	for (const { key, hidden: was } of columnLayout.withheld || []) if (!was && !columnLayout.order.includes(key) && !projected.includes(key)) projected.push(key);
	const calculatedByKey = new Map(calculatedColumns.map((column) => [column.key, column]));
	const visited = new Set();
	const includeDependencies = (key) => {
		if (visited.has(key)) return;
		visited.add(key);
		for (const dependency of calculatedByKey.get(key)?.dependencies || []) {
			if (isCalculatedColumnKey(dependency)) includeDependencies(dependency);
			else if (!projected.includes(dependency)) projected.push(dependency);
		}
	};
	if (!supportsWarehouseFormulas) {
		for (const key of columnLayout.order) {
			if (!hidden.has(key) && isCalculatedColumnKey(key)) includeDependencies(key);
		}
	}
	return projected;
}

// shownColumnKeys lists the columns a file is written with: the visible ones
// in layout order, and nothing else. Never a hidden or restricted one, one only
// a calculated column reads (the server reads those itself), or one a table
// rule keeps out, which the dialogs do not list.
export function shownColumnKeys(layout) {
	if (!layout.layoutReady) return [];
	const { order, hidden = [], restricted = [] } = layout.columnLayout;
	const out = new Set([...hidden, ...restricted]);
	return order.filter((key) => !out.has(key));
}

// The page cache is an LRU over a Map: reading or writing moves a key to the end.
export function getCachedPage(cache, key) {
	const page = cache.get(key);
	if (!page) return null;
	cache.delete(key);
	cache.set(key, page);
	return page;
}

export function rememberPage(cache, key, page, limit) {
	cache.delete(key);
	cache.set(key, page);
	while (cache.size > limit) {
		cache.delete(cache.keys().next().value);
	}
}

// newCursorHistory maps a 1-based page index to the cursor that opens it.
export function newCursorHistory(cursor = "") {
	return new Map([[1, cursor]]);
}

// queryScopeHash is a short, stable hash of a query definition (ignoring the page
// size). Edits to rows identified only by position are scoped to it, so they
// cannot attach to a different row after the sort, filter, or search changes.
export function queryScopeHash(query) {
	const scope = { ...query };
	delete scope.pageSize;
	let hash = 2166136261;
	for (const character of JSON.stringify(scope)) {
		hash ^= character.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

// editScopeHash names the view a table without row keys counts its rows in:
// its source, sort, filters and search. Which columns are shown does not
// change which row is which (unique rows, which group by them, aside), so
// hiding, moving or adding a column keeps the edits where they are.
export function editScopeHash(snapshot) {
	const query = { ...snapshot };
	if (!query.unique) {
		const used = new Set([query.sort, ...(query.thenBy || []).map((entry) => entry.column), ...(query.filters || []).map((filter) => filter.column), ...(query.searchColumns || [])]);
		query.calculatedColumns = (query.calculatedColumns || []).filter((column) => used.has(column.key));
		delete query.columns;
	}
	return queryScopeHash(query);
}

// isPlaceId says whether a row's id is only its place in the result, as in a
// table without row keys, so it names a row under one view alone.
export const isPlaceId = (id) => /^(offset|position):/.test(id);

// pageReadAs names what a page was read as: its table, its view and, for its
// calculated columns, their definitions. Another worksheet's formula reads a
// page the grid holds only while the worksheet still shows that view.
export function pageReadAs(query, { connection = "", asOf = "" } = {}) {
	return { rows: JSON.stringify([connection, asOf, query.pageSize, editScopeHash(query)]), calculated: JSON.stringify(query.calculatedColumns || []) };
}

// rowNumberFor is the 1-based row number of a loaded row within the whole result.
export function rowNumberFor({ pageRowNumbers, pageIndex, pageSize }, row) {
	return pageRowNumbers[row] || ((pageIndex - 1) * pageSize) + row + 1;
}

// rowsFitWindow says whether the pages that hold the rows from and to (counted
// from 1) can all be loaded at once.
export function rowsFitWindow(from, to, pageSize, pageLimit) {
	return Math.floor((to - 1) / pageSize) - Math.floor((from - 1) / pageSize) < pageLimit;
}

// composeRollingPage joins the loaded page segments into one page for the grid.
// It returns the page and the 1-based result row number of every loaded row.
export function composeRollingPage({ segments, pageSize, latestPage, columns, availableColumns, cursorForPage }) {
	const rows = [];
	const rowIds = [];
	const rowNumbers = [];
	for (const segment of segments) {
		const offset = (segment.pageIndex - 1) * pageSize;
		rows.push(...segment.page.rows);
		rowIds.push(...(segment.page.rowIds || segment.page.rows.map((_, index) => `position:${offset + index + 1}`)));
		rowNumbers.push(...segment.page.rows.map((_, index) => offset + index + 1));
	}
	const first = segments[0];
	const last = segments.at(-1);
	const page = {
		...(latestPage || last.page),
		columns,
		availableColumns,
		rows,
		rowIds,
		nextCursor: last.page.nextCursor || "",
		previousCursor: first.pageIndex > 1 ? first.page.previousCursor || cursorForPage(first.pageIndex - 1) || "" : "",
	};
	return { page, rowNumbers };
}

// keptCell is where the active cell goes on a page read again after a sort
// or filter: the same column, found by its key, and the same row number while
// the page reaches it (rows count from 1), else the first row. Null when the
// column is no longer shown.
export function keptCell(place, page) {
	const column = (page?.columns || []).findIndex((each) => each.key === place?.column);
	if (column < 0 || !page.rows?.length) return null;
	const row = Number(place.row) - 1;
	return { row: row >= 0 && row < page.rows.length ? row : 0, column };
}

// keptRange is the cell range a sort or filter leaves selected: the same
// rows and columns, by row number and column key, when its far corner
// (`place.anchor`) is still on the page with the active cell. null otherwise.
export function keptRange(place, page) {
	const focus = keptCell(place, page);
	if (!focus || !place?.anchor) return null;
	const anchorColumn = (page.columns || []).findIndex((each) => each.key === place.anchor.column);
	const anchorRow = Number(place.anchor.row) - 1;
	if (anchorColumn < 0 || anchorRow < 0 || anchorRow >= page.rows.length || Number(place.row) - 1 !== focus.row) return null;
	return { mode: "cells", anchorRow, anchorColumn, focusRow: focus.row, focusColumn: focus.column };
}
