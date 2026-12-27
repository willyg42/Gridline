// What each worksheet remembers while another is showing, in one place.
//
// The grid shows one worksheet at a time, so switching worksheets saves the
// live state into the worksheet ("snapshot") and later loads it back, or starts
// from a clean slate ("fresh") the first time. Both used to be written out by
// hand in several places, which is how they could drift apart: a field added to
// one list and forgotten in another. Keeping them side by side lets a unit test
// check they agree.
import { newCursorHistory } from "./paging.js";

export function defaultSelection() {
	return { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
}

// freshRuntime is the state of a worksheet that has not been shown yet: nothing
// loaded, empty caches and history, and the saved view (sort, filters,
// pivot, page size). `layoutReady` is true only if the table already has a
// column layout to apply.
export function freshRuntime({ view, columnLayout, pivotCollapsed = [] }) {
	return {
		page: null, cursor: "", pageIndex: 1, cursorHistory: newCursorHistory(), ...view, unique: view.unique === true,
		exactCount: null, countState: "idle", selection: defaultSelection(), pageCache: new Map(), prefetches: new Map(),
		prefetchGeneration: 0, availableColumns: [], layoutReady: columnLayout.order.length > 0,
		editUndo: [], editRedo: [], queryBaseline: null, formulaEditing: false, querySession: null, gridScrollTop: 0, gridScrollLeft: 0,
		pageSegments: [], pageRowNumbers: [], locationBack: [], locationForward: [],
		pivotResult: null, pivotCollapsed: new Set(pivotCollapsed), pivotStale: false,
	};
}

// snapshotRuntime is what to remember about the live worksheet before leaving
// it. In-flight prefetches are not kept (they are aborted on the way out), and a
// query session is kept only once the server has given it an id. The scroll
// position, down and across, brings the sheet back as it was left.
export function snapshotRuntime(state, gridScrollTop, gridScrollLeft = 0) {
	return {
		page: state.page, cursor: state.cursor, pageIndex: state.pageIndex, cursorHistory: state.cursorHistory,
		sort: state.sort, direction: state.direction, thenBy: state.thenBy, search: state.search, searchColumns: state.searchColumns, filters: state.filters, unique: state.unique,
		pageSize: state.pageSize, exactCount: state.exactCount, countState: state.countState, selection: state.selection,
		pageCache: state.pageCache, prefetches: new Map(), prefetchGeneration: state.prefetchGeneration,
		availableColumns: state.availableColumns, layoutReady: state.layoutReady,
		formulas: state.formulas, values: state.values, formats: state.formats, notes: state.notes, editUndo: state.editUndo, editRedo: state.editRedo, queryBaseline: state.queryBaseline,
		calculatedColumns: state.calculatedColumns,
		querySession: state.querySession?.id ? state.querySession : null,
		gridScrollTop,
		gridScrollLeft,
		pageSegments: state.pageSegments,
		pageRowNumbers: state.pageRowNumbers,
		locationBack: state.locationBack,
		locationForward: state.locationForward,
		pivot: state.pivot,
		pivotResult: state.pivotResult,
		pivotCollapsed: state.pivotCollapsed,
		pivotStale: state.pivotStale,
	};
}

// savedCollapsed is the closed pivot groups to save with the workbook: their
// keys hold the groups' values, so none are kept of a restricted column.
export function savedCollapsed({ pivot, pivotCollapsed, columnLayout }) {
	const restricted = new Set(columnLayout?.restricted || []);
	if (!isPivotActive(pivot) || (pivot.rows || []).some((field) => restricted.has(String(field).split("@")[0]))) return [];
	return [...(pivotCollapsed || [])];
}

// A worksheet is pivoted only when it has everything needed to run it.
export function isPivotActive(pivot) {
	return Boolean((pivot?.rows?.length || pivot?.columns?.length) && pivot?.measures?.length);
}
