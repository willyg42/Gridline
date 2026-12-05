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
// loaded, empty caches and history, and the saved view (sort, filters, grouping,
// pivot, page size). `layoutReady` is true only if the table already has a
// column layout to apply.
export function freshRuntime({ view, columnLayout }) {
	return {
		page: null, cursor: "", pageIndex: 1, cursorHistory: newCursorHistory(), ...view,
		exactCount: null, countState: "idle", selection: defaultSelection(), pageCache: new Map(), prefetches: new Map(),
		prefetchGeneration: 0, availableColumns: [], layoutReady: columnLayout.order.length > 0,
		editUndo: [], editRedo: [], formulaEditing: false, querySession: null, gridScrollTop: 0,
		pageSegments: [], pageRowNumbers: [], locationBack: [], locationForward: [],
		groupResult: null, groupCollapsed: new Set(), pivotResult: null, pivotCollapsed: new Set(),
	};
}

// snapshotRuntime is what to remember about the live worksheet before leaving
// it. In-flight prefetches are not kept (they are aborted on the way out), and a
// query session is kept only once the server has given it an id.
export function snapshotRuntime(state, gridScrollTop) {
	return {
		page: state.page, cursor: state.cursor, pageIndex: state.pageIndex, cursorHistory: state.cursorHistory,
		sort: state.sort, direction: state.direction, search: state.search, filters: state.filters,
		pageSize: state.pageSize, exactCount: state.exactCount, countState: state.countState, selection: state.selection,
		pageCache: state.pageCache, prefetches: new Map(), prefetchGeneration: state.prefetchGeneration,
		availableColumns: state.availableColumns, layoutReady: state.layoutReady,
		formulas: state.formulas, values: state.values, formats: state.formats, editUndo: state.editUndo, editRedo: state.editRedo,
		calculatedColumns: state.calculatedColumns,
		querySession: state.querySession?.id ? state.querySession : null,
		gridScrollTop,
		pageSegments: state.pageSegments,
		pageRowNumbers: state.pageRowNumbers,
		locationBack: state.locationBack,
		locationForward: state.locationForward,
		grouping: state.grouping,
		groupResult: state.groupResult,
		groupCollapsed: state.groupCollapsed,
		pivot: state.pivot,
		pivotResult: state.pivotResult,
		pivotCollapsed: state.pivotCollapsed,
	};
}

// A worksheet is grouped (or pivoted) only when it has everything needed to run it.
export function isGroupingActive(grouping) {
	return Boolean(grouping?.dimensions?.length && grouping?.measures?.length);
}

export function isPivotActive(pivot) {
	return Boolean((pivot?.rows?.length || pivot?.columns?.length) && pivot?.measures?.length);
}
