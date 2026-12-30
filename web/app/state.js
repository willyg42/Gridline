// The coordinator's single mutable state object, the loaded workbook, and the
// tuning constants the paging and virtual-grid code share.
import { scopedFetch } from "./connection-scope.js";
import { observedFetch } from "./warehouse-questions.js";
import { normalizeValidations } from "./validation-model.js";
import { normalizeWorkbook, connectedTableForWorksheet, createQuerySessionClient, workbookStore } from "./globals.js";
import { normalizeNames } from "./defined-names.js";

export const workbookStorageKey = "snowflake-spreadsheet:workbook-v2";
const legacyWorkbookStorageKey = "snowflake-spreadsheet:workbook-v1";

async function loadWorkbook() {
	for (const key of [workbookStorageKey, legacyWorkbookStorageKey]) {
		try {
			const stored = JSON.parse((await workbookStore.getItem(key)) || "null");
			if (stored?.worksheets?.length) return normalizeWorkbook(stored);
		} catch { /* try the prior format, then start a fresh workbook */ }
	}
	return normalizeWorkbook(null);
}

export const workbook = await loadWorkbook();
const initialWorksheet = workbook.worksheets.find((sheet) => sheet.id === workbook.activeWorksheetId) || workbook.worksheets[0];
const initialConnectedTable = connectedTableForWorksheet(initialWorksheet);

export const state = {
  page: null,
  cursor: "",
	pageIndex: 1,
	cursorHistory: new Map([[1, ""]]),
	sort: initialConnectedTable.view.sort,
	direction: initialConnectedTable.view.direction,
	thenBy: initialConnectedTable.view.thenBy || [],
	search: initialConnectedTable.view.search,
	searchColumns: initialConnectedTable.view.searchColumns || [],
	filters: initialConnectedTable.view.filters,
	unique: initialConnectedTable.view.unique === true,
	pivot: initialConnectedTable.view.pivot || { rows: [], columns: [], measures: [] },
	pageSize: initialConnectedTable.view.pageSize,
	zoom: initialConnectedTable.view.zoom || 100,
	print: initialConnectedTable.view.print || null,
	exactCount: null,
	countState: "idle",
	// The count of rows the current search and filters select. Runtime only: it
	// belongs to one query definition and is discarded whenever that changes.
	matchingCount: null,
	sourceInfo: null,
	sourceInfoController: null,
	sourceSearchController: null,
	spend: null,
	// The warehouse time of the last pivot that ran, with its table: a guide to
	// what the next one will cost. Not saved with the workbook.
	lastPivot: null,
	matchingState: "idle",
	matchingController: null,
	worksheetName: initialWorksheet.name,
	source: initialConnectedTable.source,
	selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 },
	draggingSelection: false,
	draggingColumns: false,
	fillDrag: null,
  requestController: null,
	pageCache: new Map(),
	prefetches: new Map(),
	prefetchGeneration: 0,
	availableColumns: [],
	columnLayout: initialConnectedTable.columnLayout,
	layoutReady: initialConnectedTable.columnLayout.order.length > 0,
	draggedColumn: "",
	worksheets: workbook.worksheets,
	activeWorksheetId: initialWorksheet.id,
	activeConnectedTableId: initialConnectedTable.id,
	sources: [],
	databases: [],
	setupColumns: [],
	setupSamples: {},
	scanApproved: new Set(),
	// Sources whose whole-table read a formula asked about and was refused.
	scanDeclined: new Set(),
	setupSelectedColumns: new Set(),
	formulas: initialConnectedTable.formulas,
	values: initialConnectedTable.values || {},
	formats: initialConnectedTable.formats || {},
	notes: initialConnectedTable.notes || {},
	conditionalFormats: initialConnectedTable.conditionalFormats || [],
	validations: normalizeValidations(initialConnectedTable.validations),
	calculatedColumns: initialConnectedTable.calculatedColumns || [],
	names: normalizeNames(initialConnectedTable.names),
	calculatedColumnCache: new Map(),
	editingCalculatedColumnId: "",
	editUndo: [],
	editRedo: [],
	queryBaseline: null,
	formulaEditing: false,
	// The formula being typed while another worksheet's cells are pointed at:
	// { sheetId } of the worksheet it belongs to (see pointing.js). Never saved.
	heldFormula: null,
	// Ctrl+` shows each formula cell's formula instead of its value; a view setting, never saved.
	showFormulas: false,
	requestEpoch: 0,
	countController: null,
	countPollTimer: 0,
	setupColumnsController: null,
	prefetchControllers: new Set(),
	formulaValueCache: new Map(),
	connectedTableError: "",
	querySession: null,
	virtualWindow: { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 },
	virtualColumnWindow: { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" },
	virtualRenderFrame: 0,
	lastGridScrollTop: 0,
	edgeNavigationPending: false,
	pageSegments: [],
	pageRowNumbers: [],
	locationBack: [],
	locationForward: [],
	pivotResult: null,
	// The pivot still on screen while the one replacing it is built (pivot-steps.js).
	pivotHeld: null,
	pivotController: null,
	// While a pivot has no result: "building", "cancelled", or why it failed.
	pivotStatus: "",
	// What a pivot sheet says while its pivot waits to be read without a restricted column.
	pivotRestricted: null,
	// The pivot on screen was built over rows that have since changed: it stays
	// in view, marked out of date, until the new one arrives (or Update).
	pivotStale: false,
	// Chart was chosen before its pivot had figures: { sheet, building }, for
	// the chart to be added once it does (charts.js).
	chartAfterPivot: null,
	pivotDraft: null,
	// Pivot panel changes closed without Update: { sheetId, draft, pivot }, kept
	// for that worksheet until applied, discarded or the pivot changes.
	pivotPendingDraft: null,
	pivotCollapsed: new Set(initialConnectedTable.pivotCollapsed || []),
	// This session's runs per connected table (definitions only; not saved).
	runHistory: new Map(),
	pivotDraggedField: "",
	pivotDraggedFromList: false,
	editingFilterIndex: -1,
	distinctValueController: null,
	distinctValueWanted: null,
	distinctValueTimer: 0,
	pendingPaste: null,
	editingChartId: "",
	selectedChartId: "",
};

export const pageCacheLimit = 10;
export const prefetchDepth = 2;
// Changes with the row density setting (see row-density.js); importers see the live value.
export let virtualRowHeight = 28;
export function setVirtualRowHeight(height) { virtualRowHeight = height; }
export let virtualHeaderHeight = 36;
export function setVirtualHeaderHeight(height) { virtualHeaderHeight = height; }
export const virtualOverscan = 8;
export const virtualColumnOverscan = 320;
export const gridReservedWidth = 202;
export const rollingPageLimit = 5;
export const maximumPinnedColumns = 12;
export const querySessionClient = createQuerySessionClient({
	fetchImpl: (url, init) => observedFetch(scopedFetch, url, init),
	getSession: () => state.querySession,
	setSession: (session) => { state.querySession = session; },
	isCurrent: (epoch) => epoch === state.requestEpoch,
});
