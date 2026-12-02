const { evaluateFormulaExpression, parseCellReference, tokenizeFormula } = window.GridlineFormula;
const {
	calculatedColumnMetadata,
	compileCalculatedExpression,
	createCalculatedColumn,
	evaluateCalculatedExpression,
} = window.GridlineCalculatedColumns;
const {
	WORKBOOK_VERSION,
	connectedTableForWorksheet,
	createDetailWorksheet,
	createWorksheet,
	defaultWorksheetView,
	emptyColumnLayout,
	normalizeWorkbook,
	serializeWorkbook,
} = window.GridlineWorkbook;
const { calculateVirtualWindow, calculateColumnWindow, edgeNavigation, updateRollingWindow } = window.GridlineVirtualGrid;
const { columnIndexToLetters, parseGoToReference } = window.GridlineNavigation;
const { buildGroupedNodes } = window.GridlineGrouping;
const { buildPivotMatrix } = window.GridlinePivot;
const { buildChartData, normalizeChartObject } = window.GridlineCharts;
const { createQuerySessionClient } = window.GridlineQuerySessions;
const { applyOverlayChanges, calculateFillTarget, inferSeries, parseTabularText, projectSeries, translateFormula, validateMatrix } = window.GridlineRangeEditing;
const { applyFormatChanges, commonFormatValue, mergeCellFormat, normalizeCellFormat } = window.GridlineCellFormatting;
const { formulaDiagnostic, formulaFunctions, formulaSuggestions, helpForMode, insertFormulaSuggestion } = window.GridlineFormulaAuthoring;
const workbookStorageKey = "snowflake-spreadsheet:workbook-v2";
const legacyWorkbookStorageKey = "snowflake-spreadsheet:workbook-v1";

function loadWorkbook() {
	for (const key of [workbookStorageKey, legacyWorkbookStorageKey]) {
		try {
			const stored = JSON.parse(localStorage.getItem(key) || "null");
			if (stored?.worksheets?.length) return normalizeWorkbook(stored);
		} catch { /* try the prior format, then start a fresh workbook */ }
	}
	return normalizeWorkbook(null);
}

const workbook = loadWorkbook();
const initialWorksheet = workbook.worksheets.find((sheet) => sheet.id === workbook.activeWorksheetId) || workbook.worksheets[0];
const initialConnectedTable = connectedTableForWorksheet(initialWorksheet);

const state = {
  page: null,
  cursor: "",
	pageIndex: 1,
	cursorHistory: new Map([[1, ""]]),
	sort: initialConnectedTable.view.sort,
	direction: initialConnectedTable.view.direction,
	search: initialConnectedTable.view.search,
	filters: initialConnectedTable.view.filters,
	grouping: initialConnectedTable.view.grouping || { dimensions: [], measures: [] },
	pivot: initialConnectedTable.view.pivot || { rows: [], columns: [], measures: [] },
	pageSize: initialConnectedTable.view.pageSize,
	exactCount: null,
	countState: "idle",
	worksheetName: initialWorksheet.name,
	source: initialConnectedTable.source,
	selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 },
	draggingSelection: false,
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
	setupSelectedColumns: new Set(),
	formulas: initialConnectedTable.formulas,
	values: initialConnectedTable.values || {},
	formats: initialConnectedTable.formats || {},
	calculatedColumns: initialConnectedTable.calculatedColumns || [],
	calculatedColumnCache: new Map(),
	editingCalculatedColumnId: "",
	editUndo: [],
	editRedo: [],
	formulaEditing: false,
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
	groupResult: null,
	groupController: null,
	groupDraft: null,
	groupCollapsed: new Set(),
	pivotResult: null,
	pivotController: null,
	pivotDraft: null,
	pivotCollapsed: new Set(),
	pivotDraggedField: "",
	editingFilterIndex: -1,
	distinctValueController: null,
	distinctValueTimer: 0,
	pendingPaste: null,
	editingChartId: "",
	selectedChartId: "",
};

const pageCacheLimit = 10;
const prefetchDepth = 2;
const virtualRowHeight = 43;
const virtualHeaderHeight = 38;
const virtualOverscan = 8;
const virtualColumnOverscan = 320;
const gridReservedWidth = 202;
const rollingPageLimit = 5;
const maximumPinnedColumns = 12;
const querySessionClient = createQuerySessionClient({
	fetchImpl: (...args) => fetch(...args),
	getSession: () => state.querySession,
	setSession: (session) => { state.querySession = session; },
	isCurrent: (epoch) => epoch === state.requestEpoch,
});

const elements = {
  head: document.querySelector("#gridHead"),
  body: document.querySelector("#gridBody"),
  loading: document.querySelector("#loadingState"),
	loadingLabel: document.querySelector("#loadingLabel"),
  rowCount: document.querySelector("#rowCount"),
  queryTime: document.querySelector("#queryTime"),
  queryId: document.querySelector("#queryId"),
  warehouse: document.querySelector("#warehouse"),
  visibleRows: document.querySelector("#visibleRows"),
  previous: document.querySelector("#previousButton"),
  next: document.querySelector("#nextButton"),
	pageSize: document.querySelector("#pageSize"),
  search: document.querySelector("#searchInput"),
  refresh: document.querySelector("#refreshButton"),
  formula: document.querySelector("#formulaValue"),
	cellFormulaAssistant: document.querySelector("#cellFormulaAssistant"),
  reference: document.querySelector("#cellReference"),
	numberFormat: document.querySelector("#cellNumberFormat"),
	decreaseDecimals: document.querySelector("#decreaseDecimalsButton"),
	increaseDecimals: document.querySelector("#increaseDecimalsButton"),
	alignmentButtons: [...document.querySelectorAll(".alignment-button")],
	clearFormatting: document.querySelector("#clearFormattingButton"),
	formattingStatus: document.querySelector("#formattingStatus"),
	locationBack: document.querySelector("#locationBackButton"),
	locationForward: document.querySelector("#locationForwardButton"),
	goToDialog: document.querySelector("#goToDialog"),
	goToForm: document.querySelector("#goToForm"),
	goToInput: document.querySelector("#goToInput"),
	goToHint: document.querySelector("#goToHint"),
	cancelGoTo: document.querySelector("#cancelGoToButton"),
  grid: document.querySelector("#gridWrap"),
	dataGrid: document.querySelector("#dataGrid"),
  export: document.querySelector("#exportButton"),
  toast: document.querySelector("#toast"),
	sheetTabs: document.querySelector("#sheetTabs"),
	sheetNameInput: document.querySelector("#sheetNameInput"),
	renameSheet: document.querySelector("#renameSheetButton"),
	deleteSheet: document.querySelector("#deleteSheetButton"),
	deleteWorksheetDialog: document.querySelector("#deleteWorksheetDialog"),
	deleteWorksheetName: document.querySelector("#deleteWorksheetName"),
	cancelDeleteWorksheet: document.querySelector("#cancelDeleteWorksheetButton"),
	confirmDeleteWorksheet: document.querySelector("#confirmDeleteWorksheetButton"),
	pastePreviewDialog: document.querySelector("#pastePreviewDialog"),
	pastePreviewSummary: document.querySelector("#pastePreviewSummary"),
	pastePreviewRange: document.querySelector("#pastePreviewRange"),
	pastePreviewTable: document.querySelector("#pastePreviewTable"),
	cancelPastePreview: document.querySelector("#cancelPastePreviewButton"),
	confirmPastePreview: document.querySelector("#confirmPastePreviewButton"),
	activeViewName: document.querySelector("#activeViewName"),
	filterButton: document.querySelector("#filterButton"),
	filterPanel: document.querySelector("#filterPanel"),
	closeFilter: document.querySelector("#closeFilterButton"),
	filterForm: document.querySelector("#filterForm"),
	filterGroup: document.querySelector("#filterGroup"),
	filterGroupLogic: document.querySelector("#filterGroupLogic"),
	filterColumn: document.querySelector("#filterColumn"),
	filterOperator: document.querySelector("#filterOperator"),
	filterValue: document.querySelector("#filterValue"),
	filterValueLabel: document.querySelector("#filterValueLabel"),
	filterValueTo: document.querySelector("#filterValueTo"),
	filterValueToLabel: document.querySelector("#filterValueToLabel"),
	filterHint: document.querySelector("#filterHint"),
	filterValueSuggestions: document.querySelector("#filterValueSuggestions"),
	filterValueStatus: document.querySelector("#filterValueStatus"),
	applyFilter: document.querySelector("#applyFilterButton"),
	cancelFilterEdit: document.querySelector("#cancelFilterEditButton"),
	clearAllFilters: document.querySelector("#clearAllFiltersButton"),
	filterChips: document.querySelector("#filterChips"),
	groupButton: document.querySelector("#groupButton"),
	groupPanel: document.querySelector("#groupPanel"),
	closeGroup: document.querySelector("#closeGroupButton"),
	groupDimensions: document.querySelector("#groupDimensionsList"),
	groupMeasures: document.querySelector("#groupMeasuresList"),
	addGroupMeasure: document.querySelector("#addGroupMeasureButton"),
	clearGrouping: document.querySelector("#clearGroupingButton"),
	applyGrouping: document.querySelector("#applyGroupingButton"),
	groupHint: document.querySelector("#groupHint"),
	groupBanner: document.querySelector("#groupBanner"),
	groupBannerText: document.querySelector("#groupBannerText"),
	exitGrouping: document.querySelector("#exitGroupingButton"),
	pivotButton: document.querySelector("#pivotButton"),
	pivotPanel: document.querySelector("#pivotPanel"),
	closePivot: document.querySelector("#closePivotButton"),
	pivotFieldSearch: document.querySelector("#pivotFieldSearch"),
	pivotFields: document.querySelector("#pivotFields"),
	pivotRows: document.querySelector("#pivotRows"),
	pivotColumns: document.querySelector("#pivotColumns"),
	pivotMeasures: document.querySelector("#pivotMeasures"),
	pivotSortMeasure: document.querySelector("#pivotSortMeasure"),
	pivotSortDirection: document.querySelector("#pivotSortDirection"),
	pivotRankLimit: document.querySelector("#pivotRankLimit"),
	pivotValueOperator: document.querySelector("#pivotValueOperator"),
	pivotValueThreshold: document.querySelector("#pivotValueThreshold"),
	addPivotMeasure: document.querySelector("#addPivotMeasureButton"),
	clearPivot: document.querySelector("#clearPivotButton"),
	applyPivot: document.querySelector("#applyPivotButton"),
	pivotHint: document.querySelector("#pivotHint"),
	pivotBanner: document.querySelector("#pivotBanner"),
	pivotBannerText: document.querySelector("#pivotBannerText"),
	exitPivot: document.querySelector("#exitPivotButton"),
	chartButton: document.querySelector("#chartButton"),
	chartLayer: document.querySelector("#chartLayer"),
	chartDialog: document.querySelector("#chartDialog"),
	chartForm: document.querySelector("#chartForm"),
	chartDialogTitle: document.querySelector("#chartDialogTitle"),
	chartTitle: document.querySelector("#chartTitle"),
	chartType: document.querySelector("#chartType"),
	chartMeasure: document.querySelector("#chartMeasure"),
	chartCategories: document.querySelector("#chartCategories"),
	chartSeries: document.querySelector("#chartSeries"),
	chartShowLegend: document.querySelector("#chartShowLegend"),
	chartShowLabels: document.querySelector("#chartShowLabels"),
	deleteChart: document.querySelector("#deleteChartButton"),
	cancelChart: document.querySelector("#cancelChartButton"),
	sourceLocation: document.querySelector("#sourceLocation"),
	sourceTable: document.querySelector("#sourceTable"),
	columnsButton: document.querySelector("#columnsButton"),
	columnsPanel: document.querySelector("#columnsPanel"),
	closeColumns: document.querySelector("#closeColumnsButton"),
	columnSearch: document.querySelector("#columnSearchInput"),
	columnList: document.querySelector("#columnList"),
	columnsPanelSummary: document.querySelector("#columnsPanelSummary"),
	resetColumns: document.querySelector("#resetColumnsButton"),
	freezeFirstColumn: document.querySelector("#freezeFirstColumnButton"),
	freezeToSelection: document.querySelector("#freezeToSelectionButton"),
	unfreezeColumns: document.querySelector("#unfreezeColumnsButton"),
	activeColumnCount: document.querySelector("#activeColumnCount"),
	selectionSummary: document.querySelector("#selectionSummary"),
	addSheet: document.querySelector("#addSheetButton"),
	sourceSetup: document.querySelector("#sourceSetup"),
	sourceDatabase: document.querySelector("#sourceDatabase"),
	sourceSchema: document.querySelector("#sourceSchema"),
	sourceTableSelect: document.querySelector("#sourceTableSelect"),
	sourceColumnList: document.querySelector("#sourceColumnList"),
	sourceColumnSearch: document.querySelector("#sourceColumnSearch"),
	sourceColumnsSummary: document.querySelector("#sourceColumnsSummary"),
	toggleSourceColumns: document.querySelector("#toggleSourceColumns"),
	openWorksheet: document.querySelector("#openWorksheetButton"),
	sourceSetupStatus: document.querySelector("#sourceSetupStatus"),
	connectedTableFrame: document.querySelector("#connectedTableFrame"),
	connectedTableName: document.querySelector("#connectedTableName"),
	connectedTableSource: document.querySelector("#connectedTableSource"),
	connectedTableRefreshState: document.querySelector("#connectedTableRefreshState"),
	configureConnectedTable: document.querySelector("#configureConnectedTableButton"),
	calculatedColumnDialog: document.querySelector("#calculatedColumnDialog"),
	calculatedColumnDialogTitle: document.querySelector("#calculatedColumnDialogTitle"),
	calculatedColumnForm: document.querySelector("#calculatedColumnForm"),
	calculatedColumnName: document.querySelector("#calculatedColumnName"),
	calculatedColumnFormula: document.querySelector("#calculatedColumnFormula"),
	calculatedFormulaAssistant: document.querySelector("#calculatedFormulaAssistant"),
	calculatedColumnType: document.querySelector("#calculatedColumnType"),
	calculatedColumnHint: document.querySelector("#calculatedColumnHint"),
	deleteCalculatedColumn: document.querySelector("#deleteCalculatedColumnButton"),
	cancelCalculatedColumn: document.querySelector("#cancelCalculatedColumnButton"),
};

const number = new Intl.NumberFormat("en-US");

function newCursorHistory(cursor = "") {
	return new Map([[1, cursor]]);
}

function cursorForPage(pageIndex) {
	return state.cursorHistory.get(pageIndex);
}

function rememberCursor(pageIndex, cursor) {
	state.cursorHistory.set(pageIndex, cursor);
}

async function loadPage(cursor = "", options = {}) {
	if (!state.source) {
		showSourceSetup();
		return;
	}
  if (state.requestController) state.requestController.abort();
	const controller = new AbortController();
	state.requestController = controller;
	const targetPage = options.pageIndex || state.pageIndex;
	const targetHistory = options.history instanceof Map ? options.history : options.history ? newCursorHistory(options.history[0] || "") : state.cursorHistory;
	const requestContext = createRequestContext();
	const cacheKey = pageCacheKey(cursor, requestContext.query);
	const cachedPage = options.force ? null : getCachedPage(requestContext.cache, cacheKey);
	state.connectedTableError = "";
	if (!cachedPage && options.edge) setEdgeLoading(options.edge, options.message || `Loading page ${number.format(targetPage)}…`);
	else setLoading(!cachedPage, options.message || `Loading page ${number.format(targetPage)}…`);

  try {
	const page = cachedPage || await getPageData(cursor, cacheKey, controller.signal, requestContext);
	if (controller.signal.aborted || requestContext.epoch !== state.requestEpoch) return;
	state.page = page;
	const sourceColumns = (page.availableColumns?.length ? page.availableColumns : page.columns).filter((column) => !column.calculated);
	state.availableColumns = [...sourceColumns, ...state.calculatedColumns.map(warehouseCalculatedColumnMetadata)];
	normalizeColumnLayout();
	applyColumnLayoutToPage();
	state.pageSegments = [{ cursor, pageIndex: targetPage, page: state.page }];
	state.pageRowNumbers = state.page.rows.map((_, rowIndex) => ((targetPage - 1) * state.pageSize) + rowIndex + 1);
	rememberPage(requestContext.cache, pageCacheKey(cursor, requestContext.query), page);
    state.cursor = cursor;
	state.pageIndex = targetPage;
	state.cursorHistory = targetHistory;
	state.selection = { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 };
	state.groupResult = null;
	state.pivotResult = null;
	if (!cachedPage) {
		const table = activeConnectedTable();
		table.lastRefreshedAt = new Date().toISOString();
		table.lastQueryId = page.queryId || "";
		table.lastElapsedMS = page.elapsedMs;
		persistWorkbook();
	}
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	render();
	if (options.scrollPosition === "end") {
		elements.grid.scrollTop = Math.max(0, elements.grid.scrollHeight - elements.grid.clientHeight - 2);
	} else {
		elements.grid.scrollTop = 1;
	}
	state.lastGridScrollTop = elements.grid.scrollTop;
	renderVirtualRows(true);
	updateVisiblePageFromViewport();
	if (Number.isInteger(options.focusColumn)) {
		const targetRow = options.focusRow === "end" ? Math.max(0, state.page.rows.length - 1) : 0;
		selectCell(targetRow, options.focusColumn, { scroll: false });
	}
	if (state.page.countMode === "exact" && state.exactCount === null) loadExactCount();
	else if (state.page.countMode === "async" && state.exactCount === null) loadAsyncExactCount(true);
	schedulePagePrefetch(state.page.nextCursor, state.prefetchGeneration, requestContext);
	if (groupingActive()) await loadGrouping();
	else if (pivotActive()) await loadPivot();
  } catch (error) {
	if (error.name !== "AbortError" && state.layoutReady && !options.projectionFallback && error.message.includes("unknown projected column")) {
		state.columnLayout = { order: [], hidden: [], pinned: [], widths: {} };
		state.layoutReady = false;
		persistWorkbook();
		loadPage("", { pageIndex: 1, history: newCursorHistory(), projectionFallback: true, message: "Refreshing the changed table schema…" });
		return;
	}
	if (error.name !== "AbortError") {
		state.connectedTableError = error.message;
		showToast(error.message);
	}
  } finally {
	if (state.requestController === controller) {
		clearEdgeLoading();
		setLoading(false);
		state.edgeNavigationPending = false;
	}
  }
}

function createQuerySnapshot() {
	return {
		source: state.source, pageSize: state.pageSize, sort: state.sort, direction: state.direction,
		search: state.search, filters: structuredClone(state.filters), columns: requestedColumnKeys(),
		calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
	};
}

function createRequestContext() {
	return { epoch: state.requestEpoch, cache: state.pageCache, prefetches: state.prefetches, query: createQuerySnapshot() };
}

function queryParams(cursor, query = createQuerySnapshot()) {
	const params = new URLSearchParams({ source: query.source, limit: String(query.pageSize), sort: query.sort, direction: query.direction });
	if (cursor) params.set("cursor", cursor);
	if (query.search) params.set("search", query.search);
	if (query.filters.length) params.set("filters", JSON.stringify(query.filters));
	if (query.columns.length) params.set("columns", JSON.stringify(query.columns));
	if (query.calculatedColumns.length) params.set("calculatedColumns", JSON.stringify(query.calculatedColumns));
	return params;
}

function requestedColumnKeys() {
	if (!state.layoutReady || state.columnLayout.order.length === 0) return [];
	const hidden = new Set(state.columnLayout.hidden);
	// Always request visible calculated projections. Until the first page reports
	// provider capabilities, also request source dependencies so the local demo
	// fallback can evaluate the same saved worksheet without a second round trip.
	const warehouseFormulas = state.page?.supportsWarehouseFormulas === true;
	const projected = state.columnLayout.order.filter((key) => !hidden.has(key));
	const calculatedByKey = new Map(state.calculatedColumns.map((column) => [column.key, column]));
	const visited = new Set();
	const includeDependencies = (key) => {
		if (visited.has(key)) return;
		visited.add(key);
		for (const dependency of calculatedByKey.get(key)?.dependencies || []) {
			if (isCalculatedColumnKey(dependency)) includeDependencies(dependency);
			else if (!projected.includes(dependency)) projected.push(dependency);
		}
	};
	if (!warehouseFormulas) {
		for (const key of state.columnLayout.order) {
			if (!hidden.has(key) && isCalculatedColumnKey(key)) includeDependencies(key);
		}
	}
	return projected;
}

function isCalculatedColumnKey(key) {
	return String(key || "").startsWith("__calculated__");
}

function warehouseCalculatedColumnMetadata(column) {
	return { ...calculatedColumnMetadata(column), sortable: Boolean(state.page?.supportsWarehouseFormulas) };
}

function pageCacheKey(cursor, query) {
	return queryParams(cursor, query).toString();
}

function getCachedPage(cache, key) {
	const page = cache.get(key);
	if (!page) return null;
	cache.delete(key);
	cache.set(key, page);
	return page;
}

function rememberPage(cache, key, page) {
	cache.delete(key);
	cache.set(key, page);
	while (cache.size > pageCacheLimit) {
	  cache.delete(cache.keys().next().value);
	}
}

async function getPageData(cursor, key, signal, context) {
	const existingPrefetch = context.prefetches.get(key);
	if (existingPrefetch) return existingPrefetch;
	const page = await querySessionClient.page(context.query, cursor, signal, context.epoch);
	if (context.epoch === state.requestEpoch && context.cache === state.pageCache) rememberPage(context.cache, key, page);
	return page;
}

async function getPageAtRow(row, signal, context) {
	return querySessionClient.pageAtRow(context.query, row, signal, context.epoch);
}

async function prefetchFollowingPages(cursor, generation, context) {
	let nextCursor = cursor;
	for (let index = 0; index < prefetchDepth && nextCursor && generation === state.prefetchGeneration && context.epoch === state.requestEpoch; index += 1) {
	  const key = pageCacheKey(nextCursor, context.query);
	  let page = getCachedPage(context.cache, key);
	  if (!page) {
		let request = context.prefetches.get(key);
		if (!request) {
		  const controller = new AbortController();
		  state.prefetchControllers.add(controller);
		  request = getPageData(nextCursor, key, controller.signal, context).finally(() => {
			context.prefetches.delete(key);
			state.prefetchControllers.delete(controller);
		  });
		  context.prefetches.set(key, request);
		}
		try {
		  page = await request;
		} catch {
		  return;
		}
	  }
	  nextCursor = page.nextCursor;
	}
}

function schedulePagePrefetch(cursor, generation, context) {
	if (!cursor) return;
	const run = () => {
		if (context.epoch === state.requestEpoch && generation === state.prefetchGeneration) {
			prefetchFollowingPages(cursor, generation, context);
		}
	};
	if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 1200 });
	else setTimeout(run, 350);
}

function composeRollingPage(latestPage) {
	const segments = state.pageSegments;
	const rows = [];
	const rowIds = [];
	const rowNumbers = [];
	for (const segment of segments) {
		rows.push(...segment.page.rows);
		rowIds.push(...(segment.page.rowIds || segment.page.rows.map((_, index) => `position:${((segment.pageIndex - 1) * state.pageSize) + index + 1}`)));
		rowNumbers.push(...segment.page.rows.map((_, index) => ((segment.pageIndex - 1) * state.pageSize) + index + 1));
	}
	state.pageRowNumbers = rowNumbers;
	return {
		...(latestPage || segments.at(-1).page),
		columns: state.page.columns,
		availableColumns: state.page.availableColumns,
		rows,
		rowIds,
		nextCursor: segments.at(-1).page.nextCursor || "",
		previousCursor: segments[0].pageIndex > 1 ? segments[0].page.previousCursor || cursorForPage(segments[0].pageIndex - 1) || "" : "",
	};
}

function shiftSelectionRows(delta, rowCount) {
	state.selection.anchorRow = Math.max(0, Math.min(rowCount - 1, state.selection.anchorRow + delta));
	state.selection.focusRow = Math.max(0, Math.min(rowCount - 1, state.selection.focusRow + delta));
}

async function loadRollingPage(direction) {
	if (!state.page || state.edgeNavigationPending || !state.pageSegments.length) return;
	const first = state.pageSegments[0];
	const last = state.pageSegments.at(-1);
	const cursor = direction === "next" ? last.page.nextCursor : first.page.previousCursor ?? cursorForPage(first.pageIndex - 1);
	if ((direction === "next" && !cursor) || (direction === "previous" && (first.pageIndex <= 1 || cursor === undefined))) return;
	state.edgeNavigationPending = true;
	const targetPage = direction === "next" ? last.pageIndex + 1 : first.pageIndex - 1;
	const context = createRequestContext();
	const key = pageCacheKey(cursor, context.query);
	const cachedPage = getCachedPage(context.cache, key);
	const controller = new AbortController();
	state.requestController = controller;
	let completed = false;
	if (!cachedPage) setEdgeLoading(direction, `Loading rows for page ${number.format(targetPage)}…`);
	try {
		const page = cachedPage || await getPageData(cursor, key, controller.signal, context);
		if (controller.signal.aborted || context.epoch !== state.requestEpoch) return;
		const oldScrollTop = elements.grid.scrollTop;
		const candidate = { cursor, pageIndex: targetPage, page };
		const update = updateRollingWindow(state.pageSegments, candidate, direction, rollingPageLimit, virtualRowHeight);
		if (direction === "next") {
			rememberCursor(targetPage, cursor);
		}
		state.pageSegments = update.segments;
		const nextRowCount = state.page.rows.length + page.rows.length - (update.evicted?.page.rows.length || 0);
		shiftSelectionRows(update.selectionShift, nextRowCount);
		state.page = composeRollingPage(page);
		const table = activeConnectedTable();
		if (table) {
			table.lastRefreshedAt = new Date().toISOString();
			table.lastQueryId = page.queryId || "";
			table.lastElapsedMS = page.elapsedMs;
			persistWorkbook();
		}
		state.formulaValueCache.clear();
		state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
		clearEdgeLoading();
		render();
		elements.grid.scrollTop = Math.max(1, oldScrollTop + update.scrollAdjustment);
		state.lastGridScrollTop = elements.grid.scrollTop;
		renderVirtualRows(true);
		updateVisiblePageFromViewport();
		schedulePagePrefetch(state.pageSegments.at(-1).page.nextCursor, state.prefetchGeneration, context);
		completed = true;
	} catch (error) {
		if (error.name !== "AbortError") showToast(error.message);
	} finally {
		clearEdgeLoading();
		elements.grid.setAttribute("aria-busy", "false");
		if (state.requestController === controller) state.requestController = null;
		state.edgeNavigationPending = false;
		renderConnectedTableHeader();
		if (completed) requestAnimationFrame(loadPageAtRestingEdge);
	}
	return completed;
}

function loadPageAtRestingEdge() {
	if (state.edgeNavigationPending || !state.pageSegments.length) return;
	const first = state.pageSegments[0];
	const last = state.pageSegments.at(-1);
	const remaining = Math.max(0, elements.grid.scrollHeight - elements.grid.scrollTop - elements.grid.clientHeight);
	if (elements.grid.scrollTop <= 96 && first.pageIndex > 1) loadRollingPage("previous");
	else if (remaining <= 96 && last.page.nextCursor) loadRollingPage("next");
}

function updateLocationHistoryControls() {
	elements.locationBack.disabled = state.locationBack.length === 0;
	elements.locationForward.disabled = state.locationForward.length === 0;
}

function currentSelectionReference() {
	if (!state.page?.rows.length || !state.page.columns.length) return "A1";
	const bounds = selectionBounds();
	const first = `${columnIndexToLetters(bounds.startColumn)}${globalRowNumber(bounds.startRow)}`;
	const last = `${columnIndexToLetters(bounds.endColumn)}${globalRowNumber(bounds.endRow)}`;
	return first === last ? first : `${first}:${last}`;
}

function showGoToDialog() {
	if (!state.page?.rows.length) {
		showToast("Open a worksheet before using Go To");
		return;
	}
	if (elements.goToDialog.open) {
		elements.goToInput.focus();
		elements.goToInput.select();
		return;
	}
	elements.goToHint.textContent = "Deep rows may take longer on large keyless sources.";
	elements.goToHint.classList.remove("error");
	elements.goToInput.value = currentSelectionReference();
	elements.goToDialog.showModal();
	elements.goToInput.focus();
	elements.goToInput.select();
}

async function goToReference(rawReference, options = {}) {
	if (!state.page || !state.source) return false;
	const destination = parseGoToReference(rawReference);
	const fallbackColumn = clampColumn(state.selection.focusColumn);
	const startColumn = destination.startColumn ?? fallbackColumn;
	const endColumn = destination.endColumn ?? fallbackColumn;
	if (endColumn >= state.page.columns.length) throw new Error(`This worksheet has ${number.format(state.page.columns.length)} visible columns`);
	if (state.exactCount !== null && destination.endRow > state.exactCount) throw new Error(`This table has ${number.format(state.exactCount)} rows`);
	if (destination.endRow - destination.startRow + 1 > rollingPageLimit * state.pageSize) throw new Error(`A Go To range can span at most ${number.format(rollingPageLimit * state.pageSize)} rows`);

	const origin = currentSelectionReference();
	let startIndex = state.pageRowNumbers.indexOf(destination.startRow);
	let endIndex = state.pageRowNumbers.indexOf(destination.endRow);
	if (startIndex < 0 || endIndex < 0) {
		invalidateAsyncRequests();
		const controller = new AbortController();
		state.requestController = controller;
		const context = createRequestContext();
		const deep = destination.startRow > 1_000_000;
		setLoading(true, deep ? `Locating row ${number.format(destination.startRow)} in Snowflake… Deep jumps may take longer.` : `Locating row ${number.format(destination.startRow)}…`);
		try {
			const page = await getPageAtRow(destination.startRow, controller.signal, context);
			if (controller.signal.aborted || context.epoch !== state.requestEpoch) return false;
			if (!page.rows.length) throw new Error(`Row ${number.format(destination.startRow)} is not available in this result`);
			state.page = page;
			const sourceColumns = (page.availableColumns?.length ? page.availableColumns : page.columns).filter((column) => !column.calculated);
			state.availableColumns = [...sourceColumns, ...state.calculatedColumns.map(warehouseCalculatedColumnMetadata)];
			normalizeColumnLayout();
			applyColumnLayoutToPage();
			const startRow = page.startRow || (Math.floor((destination.startRow - 1) / state.pageSize) * state.pageSize) + 1;
			const pageIndex = Math.floor((startRow - 1) / state.pageSize) + 1;
			const cursor = page.currentCursor || "";
			state.pageIndex = pageIndex;
			state.cursor = cursor;
			state.cursorHistory = new Map([[pageIndex, cursor]]);
			if (pageIndex > 1 && page.previousCursor !== undefined) rememberCursor(pageIndex - 1, page.previousCursor);
			state.pageSegments = [{ cursor, pageIndex, page: state.page }];
			state.pageRowNumbers = state.page.rows.map((_, index) => startRow + index);
			state.selection = { mode: "cells", anchorRow: 0, anchorColumn: startColumn, focusRow: 0, focusColumn: startColumn };
			state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
			const table = activeConnectedTable();
			if (table) {
				table.lastRefreshedAt = new Date().toISOString();
				table.lastQueryId = page.queryId || "";
				table.lastElapsedMS = page.elapsedMs;
				persistWorkbook();
			}
			render();
		} finally {
			if (state.requestController === controller) state.requestController = null;
			setLoading(false);
		}
		while (destination.endRow > state.pageRowNumbers.at(-1) && state.pageSegments.length < rollingPageLimit && state.pageSegments.at(-1).page.nextCursor) {
			if (!await loadRollingPage("next")) break;
		}
		startIndex = state.pageRowNumbers.indexOf(destination.startRow);
		endIndex = state.pageRowNumbers.indexOf(destination.endRow);
	}
	if (startIndex < 0 || endIndex < 0) throw new Error("The requested range is outside the available result");
	state.selection = { mode: "cells", anchorRow: startIndex, anchorColumn: startColumn, focusRow: endIndex, focusColumn: endColumn };
	elements.grid.scrollTop = Math.max(0, virtualHeaderHeight + (startIndex * virtualRowHeight) - (elements.grid.clientHeight / 3));
	state.lastGridScrollTop = elements.grid.scrollTop;
	renderVirtualRows(true);
	updateVisiblePageFromViewport();
	renderSelection(true);
	elements.grid.focus({ preventScroll: true });
	if (options.recordHistory !== false && origin !== currentSelectionReference()) {
		state.locationBack.push(origin);
		if (state.locationBack.length > 50) state.locationBack.shift();
		state.locationForward = [];
	}
	updateLocationHistoryControls();
	return true;
}

async function navigateLocationHistory(direction) {
	const source = direction === "back" ? state.locationBack : state.locationForward;
	const destination = source.pop();
	if (!destination) return;
	const opposite = direction === "back" ? state.locationForward : state.locationBack;
	opposite.push(currentSelectionReference());
	updateLocationHistoryControls();
	try {
		await goToReference(destination, { recordHistory: false });
	} catch (error) {
		opposite.pop();
		source.push(destination);
		updateLocationHistoryControls();
		showToast(error.message);
	}
}

function invalidateAsyncRequests() {
	state.requestEpoch += 1;
	state.requestController?.abort();
	state.countController?.abort();
	clearTimeout(state.countPollTimer);
	state.countPollTimer = 0;
	state.groupController?.abort();
	state.pivotController?.abort();
	state.distinctValueController?.abort();
	clearTimeout(state.distinctValueTimer);
	if (state.virtualRenderFrame) cancelAnimationFrame(state.virtualRenderFrame);
	state.virtualRenderFrame = 0;
	state.edgeNavigationPending = false;
	for (const controller of state.prefetchControllers) controller.abort();
	state.prefetchControllers.clear();
}

function setLoading(active, message = "Querying warehouse…") {
	elements.loadingLabel.textContent = message;
	elements.loading.classList.toggle("hidden", !active);
	elements.grid.setAttribute("aria-busy", String(active));
	if (active) {
		elements.connectedTableRefreshState.textContent = message;
		elements.connectedTableRefreshState.className = "querying";
	} else renderConnectedTableHeader();
}

function setEdgeLoading(edge, message) {
	clearEdgeLoading();
	const row = document.createElement("tr");
	row.className = `virtual-loading-row virtual-loading-${edge}`;
	const cell = document.createElement("td");
	cell.colSpan = Math.max(2, (state.page?.columns.length || 0) + 2);
	const spinner = document.createElement("span");
	spinner.className = "loading-spinner";
	const label = document.createElement("span");
	label.textContent = message;
	cell.append(spinner, label);
	row.append(cell);
	if (edge === "previous") elements.body.prepend(row);
	else elements.body.append(row);
	elements.grid.setAttribute("aria-busy", "true");
	elements.connectedTableRefreshState.textContent = message;
	elements.connectedTableRefreshState.className = "querying";
}

function clearEdgeLoading() {
	elements.body.querySelectorAll(".virtual-loading-row").forEach((row) => row.remove());
}

function resetPaging(message, options = {}) {
	invalidateAsyncRequests();
	state.groupResult = null;
	state.pivotResult = null;
	state.querySession = null;
	state.prefetchGeneration += 1;
	state.locationBack = [];
	state.locationForward = [];
	updateLocationHistoryControls();
	if (options.clearCache) {
		state.pageCache = new Map();
		state.prefetches = new Map();
	}
	persistWorkbook();
	loadPage("", { pageIndex: 1, history: newCursorHistory(), message });
}

function normalizeColumnLayout() {
	const availableKeys = state.availableColumns.map((column) => column.key);
	const availableSet = new Set(availableKeys);
	const existingOrder = state.columnLayout.order.filter((key, index, values) => availableSet.has(key) && values.indexOf(key) === index);
	state.columnLayout.order = [...existingOrder, ...availableKeys.filter((key) => !existingOrder.includes(key))];
	state.columnLayout.hidden = state.columnLayout.hidden.filter((key) => availableSet.has(key));
	if (state.columnLayout.hidden.length >= availableKeys.length) state.columnLayout.hidden = state.columnLayout.hidden.slice(0, -1);
	const hidden = new Set(state.columnLayout.hidden);
	state.columnLayout.pinned = state.columnLayout.pinned.filter((key, index, values) => availableSet.has(key) && !hidden.has(key) && values.indexOf(key) === index).slice(0, maximumPinnedColumns);
	for (const [key, width] of Object.entries(state.columnLayout.widths)) {
		if (!availableSet.has(key) || !Number.isFinite(Number(width))) delete state.columnLayout.widths[key];
		else state.columnLayout.widths[key] = Math.max(80, Math.min(600, Number(width)));
	}
	state.layoutReady = true;
	persistColumnLayout();
}

function persistColumnLayout() {
	persistWorkbook();
}

function activeWorksheet() {
	return state.worksheets.find((sheet) => sheet.id === state.activeWorksheetId);
}

function activeConnectedTable() {
	return connectedTableForWorksheet(activeWorksheet());
}

function activeCharts() {
	const table = activeConnectedTable();
	return (activeWorksheet()?.objects || []).filter((object) => object.type === "chart" && object.sourceObjectId === table?.id);
}

function persistWorkbook() {
	const active = activeWorksheet();
	const table = activeConnectedTable();
	if (active) {
		active.name = state.worksheetName;
	}
	if (table) {
		table.source = state.source;
		table.columnLayout = state.columnLayout;
		table.view = { sort: state.sort, direction: state.direction, search: state.search, filters: state.filters, pageSize: state.pageSize, grouping: state.grouping, pivot: state.pivot };
		table.formulas = state.formulas;
		table.values = state.values;
		table.formats = state.formats;
		table.calculatedColumns = state.calculatedColumns;
	}
	try {
		localStorage.setItem(workbookStorageKey, JSON.stringify(serializeWorkbook({
			version: WORKBOOK_VERSION,
			activeWorksheetId: state.activeWorksheetId,
			worksheets: state.worksheets,
		})));
	} catch (error) {
		console.warn("Workbook persistence failed", error);
		showToast("This workbook is too large for browser storage. Recent layout or formula changes may not persist.");
	}
}

function applyColumnLayoutToPage() {
	if (!state.page) return;
	const returned = new Set(state.page.columns.filter((column) => !column.calculated).map((column) => column.key));
	const metadata = new Map(state.availableColumns.map((column) => [column.key, column]));
	const hidden = new Set(state.columnLayout.hidden);
	const pinned = new Set(state.columnLayout.pinned);
	state.page.columns = state.columnLayout.order
		.filter((key) => !hidden.has(key) && (returned.has(key) || metadata.get(key)?.calculated))
		.map((key) => ({ ...metadata.get(key), width: state.columnLayout.widths[key] || metadata.get(key).width, pinned: pinned.has(key) }));
}

function visibleColumnCount() {
	return state.columnLayout.order.length - state.columnLayout.hidden.length;
}

function render() {
	const { rows } = state.page;
	state.formulaValueCache.clear();
	renderConnectedTableHeader();
	const source = state.page.source || {};
	elements.sourceLocation.textContent = [source.database, source.schema].filter(Boolean).join(" / ") || "DATABASE / SCHEMA";
	elements.sourceTable.textContent = source.table || "TABLE";
	elements.sourceTable.title = [source.database, source.schema, source.table].filter(Boolean).join(".");
	elements.groupBanner.hidden = !state.groupResult;
	elements.pivotBanner.hidden = !state.pivotResult;
	if (state.groupResult) {
		renderCharts();
		renderGroupedGrid();
		elements.queryTime.textContent = `${state.groupResult.elapsedMs} ms`;
		elements.queryId.textContent = `Query ${state.groupResult.queryId}`;
		elements.warehouse.textContent = state.groupResult.warehouse;
		elements.activeColumnCount.textContent = `${number.format(state.groupResult.rows.length)} grouped results`;
		elements.previous.disabled = true;
		elements.next.disabled = true;
		elements.visibleRows.textContent = `${number.format(state.groupResult.rows.length)} leaf groups${state.groupResult.truncated ? " · first 500 shown" : ""}`;
		elements.selectionSummary.textContent = "Grouped view · expand or collapse rows";
		setFormattingControlsDisabled(true);
		elements.formattingStatus.textContent = "Formatting is available in detail rows";
		renderFilterControls();
		return;
	}
	if (state.pivotResult) {
		renderPivotGrid();
		renderCharts();
		const results = [state.pivotResult.leaf, state.pivotResult.rowTotals, state.pivotResult.columnTotals, state.pivotResult.grandTotal];
		const elapsed = results.reduce((total, result) => total + Number(result?.elapsedMs || 0), 0);
		elements.queryTime.textContent = `${number.format(elapsed)} ms`;
		elements.queryId.textContent = `Query ${state.pivotResult.leaf.queryId}`;
		elements.warehouse.textContent = state.pivotResult.leaf.warehouse;
		elements.activeColumnCount.textContent = `${number.format(state.pivotResult.leaf.rows.length)} pivot cells`;
		elements.previous.disabled = true;
		elements.next.disabled = true;
		elements.visibleRows.textContent = `${number.format(state.pivotResult.leaf.rows.length)} leaf cells${state.pivotResult.leaf.truncated ? " · first 500 shown" : ""}`;
		elements.selectionSummary.textContent = "Pivot table · double-click a value for detail rows";
		setFormattingControlsDisabled(true);
		elements.formattingStatus.textContent = "Formatting is available in detail rows";
		renderFilterControls();
		return;
	}
	elements.dataGrid.setAttribute("aria-rowcount", String(rows.length + 1));
	elements.dataGrid.setAttribute("aria-colcount", String(state.page.columns.length + 1));
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualColumnWindow = { pinnedIndices: [], visibleIndices: [], renderedIndices: [], leftSpacer: 0, rightSpacer: 0, signature: "" };
	renderVirtualRows(true);

	if (state.exactCount !== null) {
	  elements.rowCount.textContent = number.format(state.exactCount);
	  elements.rowCount.title = `${number.format(state.exactCount)} exact rows`;
	} else if (state.page.countMode === "exact") {
	  elements.rowCount.textContent = "Counting…";
	} else if (state.page.countMode === "async") {
	  elements.rowCount.textContent = state.countState === "queued" ? "Queued…"
		: state.countState === "failed" ? "Unavailable"
		: "Counting…";
	  elements.rowCount.title = state.countState === "failed"
		? "The background exact count failed and can be retried shortly"
		: "The full source table is being counted in the background";
	} else {
	  elements.rowCount.textContent = state.page.approximateRows > 0
		? compactNumber(state.page.approximateRows)
		: "Unavailable";
	  elements.rowCount.title = state.page.approximateRows > 0
		? `${number.format(state.page.approximateRows)} estimated rows in the full source table`
		: "Full source table count is disabled; set SNOWFLAKE_COUNT_MODE=exact or SNOWFLAKE_APPROXIMATE_ROWS";
	}
  elements.queryTime.textContent = `${state.page.elapsedMs} ms`;
  elements.queryId.textContent = `Query ${state.page.queryId}`;
  elements.warehouse.textContent = state.page.warehouse;
	renderColumnStatus();
	renderPagination();
	renderFilterControls();
	if (!elements.columnsPanel.hidden) renderColumnPanel();
	renderSelection(false);
	renderCharts();
}

function renderVirtualRows(force = false) {
	if (!state.page || state.groupResult || state.pivotResult) return;
	const nextRowWindow = calculateVirtualWindow({
		rowCount: state.page.rows.length,
		rowHeight: virtualRowHeight,
		scrollTop: elements.grid.scrollTop,
		viewportHeight: elements.grid.clientHeight,
		overscan: virtualOverscan,
		headerHeight: virtualHeaderHeight,
	});
	const nextColumnWindow = calculateColumnWindow({
		columns: state.page.columns,
		scrollLeft: elements.grid.scrollLeft,
		viewportWidth: elements.grid.clientWidth,
		reservedWidth: gridReservedWidth,
		overscanPixels: virtualColumnOverscan,
	});
	const rowsChanged = nextRowWindow.start !== state.virtualWindow.start || nextRowWindow.end !== state.virtualWindow.end;
	const columnsChanged = nextColumnWindow.signature !== state.virtualColumnWindow.signature;
	if (!force && !rowsChanged && !columnsChanged) return;
	state.virtualWindow = nextRowWindow;
	state.virtualColumnWindow = nextColumnWindow;
	if (force || columnsChanged) elements.head.replaceChildren(buildHeader(nextColumnWindow));
	if (force || columnsChanged) renderColumnStatus();
	const fragment = document.createDocumentFragment();
	if (nextRowWindow.topSpacer > 0) fragment.append(buildVirtualSpacer(nextRowWindow.topSpacer));
	for (let rowIndex = nextRowWindow.start; rowIndex < nextRowWindow.end; rowIndex += 1) {
		fragment.append(buildRow(state.page.rows[rowIndex], rowIndex, nextColumnWindow));
	}
	if (nextRowWindow.bottomSpacer > 0) fragment.append(buildVirtualSpacer(nextRowWindow.bottomSpacer));
	elements.body.replaceChildren(fragment);
	renderSelection(false, { updateInspector: false });
}

function renderColumnStatus() {
	const renderedColumns = state.virtualColumnWindow.renderedIndices.length;
	const renderStatus = renderedColumns < state.page.columns.length ? `${number.format(renderedColumns)} rendered` : "live data";
	elements.activeColumnCount.textContent = `${number.format(state.page.columns.length)} of ${number.format(state.availableColumns.length)} columns · ${renderStatus}`;
}

function renderGroupedGrid() {
	const result = state.groupResult;
	const measureColumns = result.columns.slice(result.dimensions.length);
	elements.dataGrid.setAttribute("aria-rowcount", String(result.rows.length + 1));
	elements.dataGrid.setAttribute("aria-colcount", String(measureColumns.length + 2));
	const header = document.createElement("tr");
	const corner = document.createElement("th");
	corner.className = "row-number";
	corner.textContent = "#";
	const groupHeader = document.createElement("th");
	groupHeader.className = "group-label-cell";
	groupHeader.textContent = result.dimensions.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key).join(" / ");
	header.append(corner, groupHeader);
	measureColumns.forEach((column) => {
		const cell = document.createElement("th");
		cell.textContent = column.label;
		cell.style.width = `${column.width || 150}px`;
		header.append(cell);
	});
	elements.head.replaceChildren(header);
	const fragment = document.createDocumentFragment();
	const nodes = buildGroupedNodes(result.rows, result.dimensions, result.measures, { allowParentSummaries: !result.truncated });
	let visibleIndex = 0;
	const appendNodes = (items, level) => {
		for (const node of items) {
			const row = document.createElement("tr");
			row.className = `group-level-${Math.min(level, 2)}`;
			const numberCell = document.createElement("td");
			numberCell.className = "row-number";
			numberCell.textContent = number.format(++visibleIndex);
			const labelCell = document.createElement("td");
			labelCell.className = "group-label-cell";
			const label = document.createElement("div");
			label.className = "group-label";
			label.style.paddingLeft = `${level * 18}px`;
			if (node.children.length) {
				const toggle = document.createElement("button");
				toggle.type = "button";
				toggle.textContent = state.groupCollapsed.has(node.key) ? "▶" : "▼";
				toggle.setAttribute("aria-label", `${state.groupCollapsed.has(node.key) ? "Expand" : "Collapse"} ${node.label}`);
				toggle.addEventListener("click", () => {
					if (state.groupCollapsed.has(node.key)) state.groupCollapsed.delete(node.key);
					else state.groupCollapsed.add(node.key);
					renderGroupedGrid();
				});
				label.append(toggle);
			} else {
				const spacer = document.createElement("span");
				spacer.className = "leaf-spacer";
				label.append(spacer);
			}
			const text = document.createElement("span");
			text.textContent = node.label;
			label.append(text);
			const drill = document.createElement("button");
			drill.type = "button";
			drill.className = "group-drill-button";
			drill.textContent = "↗";
			drill.title = `Show underlying rows for ${node.label}`;
			drill.setAttribute("aria-label", `Show underlying rows for ${node.label}`);
			drill.addEventListener("click", (event) => {
				event.stopPropagation();
				drillThroughGroup(node);
			});
			label.append(drill);
			labelCell.append(label);
			labelCell.title = "Double-click to show underlying rows in a new worksheet";
			labelCell.addEventListener("dblclick", (event) => {
				if (!event.target.closest("button")) drillThroughGroup(node);
			});
			row.append(numberCell, labelCell);
			measureColumns.forEach((column, index) => {
				const cell = document.createElement("td");
				const value = node.values[column.key];
				if (value === undefined || value === null) {
					cell.textContent = "—";
					cell.className = "group-value-muted";
				} else setCellContent(cell, value, column.type, column.format);
				cell.dataset.measure = String(index);
				row.append(cell);
			});
			fragment.append(row);
			if (node.children.length && !state.groupCollapsed.has(node.key)) appendNodes(node.children, level + 1);
		}
	};
	appendNodes(nodes, 0);
	elements.body.replaceChildren(fragment);
	elements.groupBanner.hidden = false;
	const dimensionLabels = result.dimensions.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key);
	elements.groupBannerText.textContent = `Grouped by ${dimensionLabels.join(" → ")}${result.truncated ? " · limited to the first 500 leaf groups" : ""}`;
	elements.groupButton.classList.add("active");
}

function renderPivotGrid() {
	const matrix = buildPivotMatrix(state.pivotResult, state.pivot);
	const measureMetadata = new Map(state.pivotResult.leaf.columns.map((column) => [column.key, column]));
	const rowFieldLabel = matrix.rowFields.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key).join(" / ");
	const header = document.createElement("tr");
	const corner = document.createElement("th");
	corner.className = "row-number";
	corner.textContent = "#";
	const rowHeader = document.createElement("th");
	rowHeader.className = "pivot-row-label";
	rowHeader.textContent = rowFieldLabel;
	header.append(corner, rowHeader);
	for (const column of matrix.columns) {
		for (const measure of matrix.measures) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("th");
			cell.textContent = `${column.label} · ${measureMetadata.get(key)?.label || key}`;
			header.append(cell);
		}
	}
	for (const measure of matrix.measures) {
		const key = matrix.aggregateKey(measure);
		const cell = document.createElement("th");
		cell.className = "pivot-total-cell";
		cell.textContent = `Total · ${measureMetadata.get(key)?.label || key}`;
		header.append(cell);
	}
	elements.head.replaceChildren(header);
	const fragment = document.createDocumentFragment();
	let visibleIndex = 0;
	const appendRows = (nodes) => {
		for (const node of nodes) {
			const row = document.createElement("tr");
			if (node.children.length) row.className = "pivot-parent-row";
			const numberCell = document.createElement("td");
			numberCell.className = "row-number";
			numberCell.textContent = number.format(++visibleIndex);
			const labelCell = document.createElement("td");
			labelCell.className = "pivot-row-label";
			const label = document.createElement("div");
			label.className = "pivot-label";
			label.style.paddingLeft = `${node.level * 18}px`;
			if (node.children.length) {
				const toggle = document.createElement("button");
				toggle.type = "button";
				toggle.textContent = state.pivotCollapsed.has(node.key) ? "▶" : "▼";
				toggle.setAttribute("aria-label", `${state.pivotCollapsed.has(node.key) ? "Expand" : "Collapse"} ${node.label}`);
				toggle.addEventListener("click", () => {
					if (state.pivotCollapsed.has(node.key)) state.pivotCollapsed.delete(node.key);
					else state.pivotCollapsed.add(node.key);
					renderPivotGrid();
				});
				label.append(toggle);
			} else label.append(document.createElement("span"));
			const text = document.createElement("span");
			text.textContent = node.label;
			label.append(text);
			const drill = document.createElement("button");
			drill.type = "button";
			drill.className = "pivot-drill";
			drill.textContent = "↗";
			drill.setAttribute("aria-label", `Show underlying rows for ${node.label}`);
			drill.addEventListener("click", () => drillThroughPivot(node.path));
			label.append(drill);
			labelCell.append(label);
			row.append(numberCell, labelCell);
			for (const column of matrix.columns) {
				const source = node.leaf ? matrix.cells.get(`${node.key}\u001f${column.key}`) : null;
				for (const measure of matrix.measures) {
					const key = matrix.aggregateKey(measure);
					const cell = document.createElement("td");
					cell.className = "pivot-value";
					const value = source?.[key];
					if (value === undefined || value === null) cell.textContent = "—";
					else setCellContent(cell, value, measureMetadata.get(key)?.type || "number", "", pivotMeasureFormat(measure));
					if (source) {
						cell.title = "Double-click to show underlying rows";
						cell.addEventListener("dblclick", () => drillThroughPivot([...node.path, ...column.path]));
					}
					row.append(cell);
				}
			}
			const total = node.leaf ? matrix.rowTotals.get(node.key) : null;
			for (const measure of matrix.measures) {
				const key = matrix.aggregateKey(measure);
				const cell = document.createElement("td");
				cell.className = "pivot-value pivot-total-cell";
				const value = total?.[key];
				if (value === undefined || value === null) cell.textContent = "—";
				else setCellContent(cell, value, measureMetadata.get(key)?.type || "number", "", pivotMeasureFormat(measure));
				if (total) cell.addEventListener("dblclick", () => drillThroughPivot(node.path));
				row.append(cell);
			}
			fragment.append(row);
			if (node.children.length && !state.pivotCollapsed.has(node.key)) appendRows(node.children);
		}
	};
	appendRows(matrix.rows);
	const totalRow = document.createElement("tr");
	totalRow.className = "pivot-total-row";
	const totalNumber = document.createElement("td");
	totalNumber.className = "row-number";
	const totalLabel = document.createElement("td");
	totalLabel.className = "pivot-row-label";
	totalLabel.textContent = "Grand total";
	totalRow.append(totalNumber, totalLabel);
	for (const column of matrix.columns) {
		const total = matrix.columnTotals.get(column.key);
		for (const measure of matrix.measures) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("td");
			cell.className = "pivot-value";
			setCellContent(cell, total?.[key], measureMetadata.get(key)?.type || "number", "", pivotMeasureFormat(measure));
			cell.addEventListener("dblclick", () => drillThroughPivot(column.path));
			totalRow.append(cell);
		}
	}
	for (const measure of matrix.measures) {
		const key = matrix.aggregateKey(measure);
		const cell = document.createElement("td");
		cell.className = "pivot-value pivot-total-cell";
		setCellContent(cell, matrix.grandTotal[key], measureMetadata.get(key)?.type || "number", "", pivotMeasureFormat(measure));
		cell.addEventListener("dblclick", () => drillThroughPivot([]));
		totalRow.append(cell);
	}
	fragment.append(totalRow);
	elements.body.replaceChildren(fragment);
	elements.dataGrid.setAttribute("aria-rowcount", String(visibleIndex + 2));
	elements.dataGrid.setAttribute("aria-colcount", String(header.children.length));
	elements.pivotBanner.hidden = false;
	const rowLabels = matrix.rowFields.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key);
	const columnLabels = matrix.columnFields.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key);
	const ruleText = pivotRuleDescription(state.pivot);
	const emptyText = !matrix.rows.length ? " · no rows matched" : "";
	elements.pivotBannerText.textContent = `Pivot: ${rowLabels.join(" → ")} by ${columnLabels.join(" → ")}${ruleText ? ` · ${ruleText}` : ""}${state.pivotResult.leaf.truncated ? " · first 500 leaf cells" : ""}${emptyText} · totals cover the full filtered source`;
	elements.pivotButton.classList.add("active");
}

const chartPalette = ["#2563eb", "#7c3aed", "#0f9f7f", "#e67e22", "#db3f66", "#16a3c7", "#667085", "#9a6b32", "#4c7d3b", "#a44da8", "#3f6ba8", "#c4573d"];

function svgElement(name, attributes = {}) {
	const element = document.createElementNS("http://www.w3.org/2000/svg", name);
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
	return element;
}

function chartValueText(value, measure, compact = false) {
	if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
	const format = measure?.format || "automatic";
	const decimals = Number.isInteger(Number(measure?.decimals)) ? Number(measure.decimals) : compact ? 1 : 2;
	const options = { maximumFractionDigits: decimals, minimumFractionDigits: compact ? 0 : decimals };
	if (compact) options.notation = "compact";
	if (format === "currency") Object.assign(options, { style: "currency", currency: "USD" });
	if (format === "percent") Object.assign(options, { style: "percent" });
	return new Intl.NumberFormat("en-US", options).format(Number(value));
}

function chartTitle(chart, data) {
	return chart.title || `${pivotMeasureLabel(data.measure)} by ${state.pivot.rows.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key).join(" and ")}`;
}

function appendChartLegend(body, data) {
	if (!data.config.showLegend || data.config.type === "kpi" || data.series.length < 2) return;
	const legend = document.createElement("div");
	legend.className = "chart-legend";
	data.series.forEach((series, index) => {
		const item = document.createElement("span");
		const swatch = document.createElement("i");
		swatch.style.background = chartPalette[index % chartPalette.length];
		const label = document.createElement("b");
		label.textContent = series.label;
		item.append(swatch, label);
		legend.append(item);
	});
	body.append(legend);
}

function appendChartTruncation(body, data) {
	if (!data.truncatedCategories && !data.truncatedSeries) return;
	const notice = document.createElement("span");
	notice.className = "chart-truncation";
	notice.textContent = `Showing first ${data.categories.length} categories${data.truncatedSeries ? ` and ${data.series.length} series` : ""}`;
	body.append(notice);
}

function chartDrillPath(data, categoryIndex, seriesIndex) {
	return [...(data.categories[categoryIndex]?.path || []), ...(data.series[seriesIndex]?.path || [])];
}

function renderCartesianChart(body, chart, data) {
	const width = Math.max(280, chart.size.width - 24);
	const height = Math.max(155, chart.size.height - 62);
	const plot = { left: 48, top: data.config.showLegend ? 32 : 14, right: 12, bottom: 42 };
	const plotWidth = Math.max(1, width - plot.left - plot.right);
	const plotHeight = Math.max(1, height - plot.top - plot.bottom);
	const values = data.series.flatMap((series) => series.values).filter((value) => value !== null);
	const minimum = Math.min(0, ...values);
	const maximum = Math.max(0, ...values);
	const span = maximum - minimum || 1;
	const yFor = (value) => plot.top + (maximum - value) / span * plotHeight;
	const baseline = yFor(0);
	const svg = svgElement("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": chartTitle(chart, data) });
	for (let step = 0; step <= 4; step += 1) {
		const value = maximum - span * step / 4;
		const y = plot.top + plotHeight * step / 4;
		svg.append(svgElement("line", { x1: plot.left, y1: y, x2: width - plot.right, y2: y, class: "chart-grid-line" }));
		const label = svgElement("text", { x: plot.left - 6, y: y + 3, "text-anchor": "end", class: "chart-axis-label" });
		label.textContent = chartValueText(value, data.measure, true);
		svg.append(label);
	}
	const categoryWidth = plotWidth / Math.max(1, data.categories.length);
	if (data.config.type === "bar") {
		const groupWidth = Math.min(categoryWidth * .76, 60);
		const barWidth = Math.max(1, groupWidth / Math.max(1, data.series.length));
		data.categories.forEach((category, categoryIndex) => {
			data.series.forEach((series, seriesIndex) => {
				const value = series.values[categoryIndex];
				if (value === null) return;
				const x = plot.left + categoryWidth * categoryIndex + (categoryWidth - groupWidth) / 2 + barWidth * seriesIndex;
				const y = value >= 0 ? yFor(value) : baseline;
				const markHeight = Math.max(1, Math.abs(yFor(value) - baseline));
				const mark = svgElement("rect", { x, y, width: Math.max(1, barWidth - 1), height: markHeight, rx: 1, fill: chartPalette[seriesIndex % chartPalette.length], class: "chart-mark", tabindex: 0 });
				const title = svgElement("title");
				title.textContent = `${category.label} · ${series.label}: ${chartValueText(value, data.measure)}`;
				mark.append(title);
				mark.addEventListener("click", () => drillThroughPivot(chartDrillPath(data, categoryIndex, seriesIndex)));
				svg.append(mark);
				if (data.config.showLabels && categoryWidth >= 34) {
					const label = svgElement("text", { x: x + barWidth / 2, y: value >= 0 ? y - 4 : y + markHeight + 10, "text-anchor": "middle", class: "chart-data-label" });
					label.textContent = chartValueText(value, data.measure, true);
					svg.append(label);
				}
			});
		});
	} else {
		data.series.forEach((series, seriesIndex) => {
			let path = "";
			series.values.forEach((value, categoryIndex) => {
				if (value === null) return;
				const x = plot.left + categoryWidth * (categoryIndex + .5);
				const y = yFor(value);
				path += `${path ? " L" : "M"} ${x} ${y}`;
			});
			if (path) svg.append(svgElement("path", { d: path, fill: "none", stroke: chartPalette[seriesIndex % chartPalette.length], "stroke-width": 2 }));
			series.values.forEach((value, categoryIndex) => {
				if (value === null) return;
				const x = plot.left + categoryWidth * (categoryIndex + .5);
				const y = yFor(value);
				const mark = svgElement("circle", { cx: x, cy: y, r: 3.5, fill: chartPalette[seriesIndex % chartPalette.length], class: "chart-mark", tabindex: 0 });
				const title = svgElement("title");
				title.textContent = `${data.categories[categoryIndex].label} · ${series.label}: ${chartValueText(value, data.measure)}`;
				mark.append(title);
				mark.addEventListener("click", () => drillThroughPivot(chartDrillPath(data, categoryIndex, seriesIndex)));
				svg.append(mark);
				if (data.config.showLabels && categoryWidth >= 34) {
					const label = svgElement("text", { x, y: y - 7, "text-anchor": "middle", class: "chart-data-label" });
					label.textContent = chartValueText(value, data.measure, true);
					svg.append(label);
				}
			});
		});
	}
	const labelStep = Math.max(1, Math.ceil(data.categories.length / Math.max(1, Math.floor(plotWidth / 75))));
	data.categories.forEach((category, index) => {
		if (index % labelStep) return;
		const label = svgElement("text", { x: plot.left + categoryWidth * (index + .5), y: height - 19, "text-anchor": "middle", class: "chart-axis-label" });
		label.textContent = category.label.length > 16 ? `${category.label.slice(0, 15)}…` : category.label;
		svg.append(label);
	});
	body.append(svg);
	appendChartLegend(body, data);
	appendChartTruncation(body, data);
}

function renderChartBody(body, chart, matrix) {
	body.replaceChildren();
	if (!matrix) {
		const empty = document.createElement("div");
		empty.className = "chart-card-empty";
		empty.textContent = "The linked pivot is not available. Build or refresh the pivot to update this chart.";
		body.append(empty);
		return;
	}
	const data = buildChartData(matrix, chart.config, { maxCategories: 30, maxSeries: 12 });
	if (!data) {
		const empty = document.createElement("div");
		empty.className = "chart-card-empty";
		empty.textContent = "The selected pivot measure is no longer available. Edit this chart to choose another value.";
		body.append(empty);
		return;
	}
	if (data.config.type === "kpi") {
		const kpi = document.createElement("div");
		kpi.className = "chart-kpi";
		kpi.title = "Click to show underlying rows";
		const value = document.createElement("strong");
		value.textContent = chartValueText(data.total, data.measure);
		const label = document.createElement("span");
		label.textContent = pivotMeasureLabel(data.measure);
		kpi.append(value, label);
		kpi.addEventListener("click", () => drillThroughPivot([]));
		body.append(kpi);
		return;
	}
	if (!data.categories.length || !data.series.length) {
		const empty = document.createElement("div");
		empty.className = "chart-card-empty";
		empty.textContent = "No pivot values match the current filters.";
		body.append(empty);
		return;
	}
	renderCartesianChart(body, chart, data);
}

function startChartPointerInteraction(event, chart, card, mode) {
	if (event.button !== 0 || event.target.closest("button")) return;
	event.preventDefault();
	state.selectedChartId = chart.id;
	card.classList.add("selected");
	const cardBounds = card.getBoundingClientRect();
	const start = { x: event.clientX, y: event.clientY, anchor: { ...chart.anchor }, size: { width: cardBounds.width, height: cardBounds.height } };
	const move = (moveEvent) => {
		const dx = moveEvent.clientX - start.x;
		const dy = moveEvent.clientY - start.y;
		if (mode === "move") {
			const maxX = Math.max(0, elements.chartLayer.clientWidth - cardBounds.width);
			const maxY = Math.max(0, elements.chartLayer.clientHeight - cardBounds.height);
			chart.anchor.x = Math.round(Math.max(0, Math.min(maxX, start.anchor.x + dx)));
			chart.anchor.y = Math.round(Math.max(0, Math.min(maxY, start.anchor.y + dy)));
			card.style.left = `${chart.anchor.x}px`;
			card.style.top = `${chart.anchor.y}px`;
		} else {
			chart.size.width = Math.round(Math.max(320, Math.min(1600, start.size.width + dx)));
			chart.size.height = Math.round(Math.max(220, Math.min(1000, start.size.height + dy)));
			card.style.width = `${chart.size.width}px`;
			card.style.height = `${chart.size.height}px`;
		}
	};
	const finish = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", finish);
		persistWorkbook();
		if (mode === "resize") renderCharts();
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", finish, { once: true });
}

function renderCharts() {
	const charts = activeCharts();
	const matrix = state.pivotResult && pivotActive() ? buildPivotMatrix(state.pivotResult, state.pivot) : null;
	const fragment = document.createDocumentFragment();
	for (const chart of charts) {
		const availableWidth = elements.chartLayer.clientWidth || chart.size.width;
		const availableHeight = elements.chartLayer.clientHeight || chart.size.height;
		const displaySize = {
			width: Math.max(320, Math.min(chart.size.width, availableWidth - Math.min(chart.anchor.x, Math.max(0, availableWidth - 320)))),
			height: Math.max(220, Math.min(chart.size.height, availableHeight - Math.min(chart.anchor.y, Math.max(0, availableHeight - 220)))),
		};
		const card = document.createElement("article");
		card.className = `chart-card${state.selectedChartId === chart.id ? " selected" : ""}`;
		card.dataset.chartId = chart.id;
		card.style.left = `${chart.anchor.x}px`;
		card.style.top = `${chart.anchor.y}px`;
		card.style.width = `${displaySize.width}px`;
		card.style.height = `${displaySize.height}px`;
		const header = document.createElement("header");
		header.className = "chart-card-header";
		const title = document.createElement("strong");
		const data = matrix ? buildChartData(matrix, chart.config) : null;
		title.textContent = data ? chartTitle(chart, data) : chart.title || chart.name;
		const edit = document.createElement("button");
		edit.type = "button";
		edit.textContent = "✎";
		edit.title = "Edit chart";
		edit.setAttribute("aria-label", `Edit ${title.textContent}`);
		edit.addEventListener("click", () => openChartDialog(chart));
		header.append(title, edit);
		header.addEventListener("pointerdown", (event) => startChartPointerInteraction(event, chart, card, "move"));
		const body = document.createElement("div");
		body.className = "chart-card-body";
		renderChartBody(body, { ...chart, size: displaySize }, matrix);
		const resize = document.createElement("div");
		resize.className = "chart-resize-handle";
		resize.setAttribute("aria-label", "Resize chart");
		resize.addEventListener("pointerdown", (event) => startChartPointerInteraction(event, chart, card, "resize"));
		card.addEventListener("pointerdown", () => {
			state.selectedChartId = chart.id;
			for (const sibling of elements.chartLayer.querySelectorAll(".chart-card")) sibling.classList.toggle("selected", sibling === card);
		});
		card.append(header, body, resize);
		fragment.append(card);
	}
	elements.chartLayer.replaceChildren(fragment);
	elements.chartButton.classList.toggle("active", charts.length > 0);
}

function openChartDialog(chart = null) {
	if (!chart && (!state.pivotResult || !pivotActive())) {
		showToast("Build a pivot table before creating a chart.");
		return;
	}
	state.editingChartId = chart?.id || "";
	elements.chartDialogTitle.textContent = chart ? "Edit chart" : "Create chart";
	elements.chartTitle.value = chart?.title || "";
	elements.chartType.value = chart?.config?.type || "bar";
	elements.chartMeasure.replaceChildren();
	state.pivot.measures.forEach((measure, index) => elements.chartMeasure.append(new Option(pivotMeasureLabel(measure), String(index))));
	elements.chartMeasure.value = String(Math.min(chart?.config?.measureIndex || 0, Math.max(0, state.pivot.measures.length - 1)));
	elements.chartShowLegend.checked = chart?.config?.showLegend !== false;
	elements.chartShowLabels.checked = chart?.config?.showLabels === true;
	elements.chartCategories.textContent = state.pivot.rows.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key).join(" → ") || "Pivot rows";
	elements.chartSeries.textContent = state.pivot.columns.map((key) => state.availableColumns.find((column) => column.key === key)?.label || key).join(" → ") || "Pivot columns";
	elements.deleteChart.hidden = !chart;
	updateChartDialogOptions();
	elements.chartDialog.showModal();
	elements.chartTitle.focus();
}

function updateChartDialogOptions() {
	const isKPI = elements.chartType.value === "kpi";
	elements.chartShowLegend.disabled = isKPI;
	elements.chartShowLabels.disabled = isKPI;
}

function saveChart(event) {
	event.preventDefault();
	const sheet = activeWorksheet();
	const existing = activeCharts().find((chart) => chart.id === state.editingChartId);
	const chart = normalizeChartObject({
		...(existing || {}),
		id: existing?.id || crypto.randomUUID(),
		name: elements.chartTitle.value.trim() || "Pivot chart",
		title: elements.chartTitle.value.trim(),
		sourceObjectId: activeConnectedTable()?.id || "",
		anchor: existing?.anchor || { x: 24 + activeCharts().length * 26, y: 24 + activeCharts().length * 22 },
		size: existing?.size || { width: 640, height: 360 },
		config: {
			type: elements.chartType.value,
			measureIndex: Number(elements.chartMeasure.value),
			showLegend: elements.chartShowLegend.checked,
			showLabels: elements.chartShowLabels.checked,
		},
	});
	if (existing) Object.assign(existing, chart);
	else sheet.objects.push(chart);
	state.selectedChartId = chart.id;
	state.editingChartId = "";
	elements.chartDialog.close();
	persistWorkbook();
	renderCharts();
}

function deleteEditingChart() {
	const sheet = activeWorksheet();
	const index = sheet?.objects?.findIndex((object) => object.type === "chart" && object.id === state.editingChartId) ?? -1;
	if (index < 0) return;
	sheet.objects.splice(index, 1);
	state.selectedChartId = "";
	state.editingChartId = "";
	elements.chartDialog.close();
	persistWorkbook();
	renderCharts();
	showToast("Chart deleted");
}

function pivotMeasureFormat(measure) {
	const format = measure?.format;
	const decimals = Number(measure?.decimals);
	const result = {};
	if (format && format !== "automatic") result.numberFormat = format;
	if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 6) result.decimals = decimals;
	return Object.keys(result).length ? result : null;
}

function pivotMeasureLabel(measure) {
	const column = state.availableColumns.find((candidate) => candidate.key === measure.column)?.label || "Rows";
	return `${measure.function === "average" ? "Average" : measure.function[0].toUpperCase() + measure.function.slice(1)} of ${column}`;
}

function pivotRuleDescription(pivot) {
	const rule = pivot?.rowRule;
	if (!rule || !pivot.measures?.[rule.measureIndex]) return "";
	const parts = [`${rule.direction === "desc" ? "largest" : "smallest"} ${pivotMeasureLabel(pivot.measures[rule.measureIndex])}`];
	if (rule.limit) parts.unshift(`${rule.direction === "desc" ? "Top" : "Bottom"} ${rule.limit}`);
	if (rule.operator) parts.push(`${rule.operator.replaceAll("_", " ")} ${number.format(rule.value)}`);
	return parts.join(" · ");
}

function buildVirtualSpacer(height) {
	const row = document.createElement("tr");
	row.className = "virtual-spacer";
	row.setAttribute("aria-hidden", "true");
	const cell = document.createElement("td");
	cell.colSpan = Math.max(2, state.virtualColumnWindow.renderedIndices.length + 4);
	cell.style.height = `${height}px`;
	row.append(cell);
	return row;
}

function renderConnectedTableHeader() {
	const table = activeConnectedTable();
	if (!table) return;
	if (document.activeElement !== elements.connectedTableName) elements.connectedTableName.value = table.name;
	elements.connectedTableSource.textContent = table.source || "Choose a Snowflake source";
	elements.connectedTableSource.title = table.source || "";
	elements.connectedTableRefreshState.className = state.connectedTableError ? "error" : "";
	if (state.connectedTableError) {
		elements.connectedTableRefreshState.textContent = "Refresh failed";
		elements.connectedTableRefreshState.title = state.connectedTableError;
		return;
	}
	if (!table.lastRefreshedAt) {
		elements.connectedTableRefreshState.textContent = "Not queried yet";
		elements.connectedTableRefreshState.title = "";
		return;
	}
	const refreshed = new Date(table.lastRefreshedAt);
	const elapsed = Number.isFinite(table.lastElapsedMS) ? ` · ${number.format(table.lastElapsedMS)} ms` : "";
	elements.connectedTableRefreshState.textContent = `Refreshed ${refreshed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${elapsed}`;
	elements.connectedTableRefreshState.title = table.lastQueryId ? `Snowflake query ${table.lastQueryId}` : refreshed.toLocaleString();
}

const formulaEditorState = new Map();

function authoringColumns() {
	return state.availableColumns.map((column) => ({ key: column.key, label: column.label, type: column.type }));
}

function activeFunctionHelp(value, mode) {
	const beforeCaret = String(value || "");
	const matches = [...beforeCaret.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)];
	const name = matches.at(-1)?.[1]?.toUpperCase();
	return helpForMode(formulaFunctions(mode).find((item) => item.name === name) || null, mode);
}

function renderFormulaAssistant(input, panel, mode, selectedIndexOverride = null) {
	const columns = mode === "calculated" ? authoringColumns() : [];
	const diagnostic = formulaDiagnostic(input.value, mode, columns);
	const items = formulaSuggestions(input.value, input.selectionStart ?? input.value.length, mode, columns);
	const prior = formulaEditorState.get(input);
	const requestedIndex = Number.isInteger(selectedIndexOverride) ? selectedIndexOverride : (prior?.selectedIndex || 0);
	const selectedIndex = items.length ? Math.min(requestedIndex, items.length - 1) : -1;
	formulaEditorState.set(input, { input, panel, mode, items, selectedIndex });
	panel.replaceChildren();
	if (!input.value.startsWith("=") || document.activeElement !== input) {
		panel.hidden = true;
		return diagnostic;
	}
	if (items.length) {
		const list = document.createElement("div");
		list.className = "formula-assistant-list";
		items.forEach((item, index) => {
			const button = document.createElement("button");
			button.type = "button";
			button.className = `formula-suggestion${index === selectedIndex ? " active" : ""}`;
			button.innerHTML = `<strong></strong><span></span>`;
			button.querySelector("strong").textContent = item.label;
			button.querySelector("span").textContent = item.description;
			button.addEventListener("pointerdown", (event) => event.preventDefault());
			button.addEventListener("click", () => acceptFormulaSuggestion(input, index));
			list.append(button);
		});
		panel.append(list);
	}
	const helpItem = items[selectedIndex] || activeFunctionHelp(input.value.slice(0, input.selectionStart ?? input.value.length), mode);
	if (helpItem) {
		const help = document.createElement("div");
		help.className = "formula-assistant-help";
		for (const [tag, text] of [["strong", helpItem.signature], ["span", helpItem.description], ["code", helpItem.example]]) {
			const node = document.createElement(tag);
			node.textContent = text;
			help.append(node);
		}
		panel.append(help);
	}
	const message = document.createElement("div");
	message.className = `formula-diagnostic ${diagnostic.state}`;
	message.textContent = diagnostic.message;
	panel.append(message);
	panel.hidden = false;
	return diagnostic;
}

function acceptFormulaSuggestion(input, index) {
	const editor = formulaEditorState.get(input);
	const suggestion = editor?.items[index];
	if (!suggestion) return false;
	const inserted = insertFormulaSuggestion(input.value, suggestion);
	input.value = inserted.value;
	input.setSelectionRange(inserted.caret, inserted.caret);
	input.focus();
	if (editor.mode === "cell") state.formulaEditing = true;
	renderFormulaAssistant(input, editor.panel, editor.mode);
	if (editor.mode === "calculated") validateCalculatedFormulaDraft();
	return true;
}

function handleFormulaAssistantKey(event, input) {
	const editor = formulaEditorState.get(input);
	if (!editor || editor.panel.hidden) return false;
	if (["ArrowDown", "ArrowUp"].includes(event.key) && editor.items.length) {
		event.preventDefault();
		editor.selectedIndex = (editor.selectedIndex + (event.key === "ArrowDown" ? 1 : -1) + editor.items.length) % editor.items.length;
		formulaEditorState.set(input, editor);
		renderFormulaAssistant(input, editor.panel, editor.mode, editor.selectedIndex);
		return true;
	}
	if (["Tab", "Enter"].includes(event.key) && editor.items.length) {
		event.preventDefault();
		return acceptFormulaSuggestion(input, editor.selectedIndex);
	}
	if (event.key === "Escape") {
		event.preventDefault();
		editor.panel.hidden = true;
		return true;
	}
	return false;
}

function validateCalculatedFormulaDraft() {
	const diagnostic = renderFormulaAssistant(elements.calculatedColumnFormula, elements.calculatedFormulaAssistant, "calculated");
	elements.calculatedColumnHint.className = `calculated-column-hint${diagnostic.state === "error" ? " error" : ""}`;
	if (diagnostic.state !== "ready") {
		elements.calculatedColumnHint.textContent = diagnostic.message;
		return false;
	}
	try {
		compileCalculatedExpression(elements.calculatedColumnFormula.value, authoringColumns());
		elements.calculatedColumnHint.textContent = "Valid full-dataset formula · structured references will execute in Snowflake.";
		return true;
	} catch (error) {
		elements.calculatedColumnHint.className = "calculated-column-hint error";
		elements.calculatedColumnHint.textContent = error.message;
		return false;
	}
}

function openCalculatedColumnDialog(column = null) {
	state.editingCalculatedColumnId = column?.id || column?.calculatedColumnId || "";
	elements.calculatedColumnDialogTitle.textContent = column ? "Edit calculated column" : "Add calculated column";
	elements.calculatedColumnName.value = column?.name || column?.label || "";
	elements.calculatedColumnFormula.value = column?.expression || "";
	elements.calculatedColumnType.value = column?.type || "number";
	elements.deleteCalculatedColumn.hidden = !column;
	elements.calculatedColumnHint.className = "calculated-column-hint";
	elements.calculatedColumnHint.textContent = column
		? "Changes apply to the full calculated column in Snowflake."
		: "Supported formulas run in Snowflake across the full dataset.";
	elements.calculatedColumnDialog.showModal();
	elements.calculatedColumnName.focus();
}

function calculatedColumnDraft() {
	const existing = state.calculatedColumns.find((column) => column.id === state.editingCalculatedColumnId);
	const id = existing?.id || crypto.randomUUID();
	const candidate = createCalculatedColumn({
		id,
		name: elements.calculatedColumnName.value,
		expression: elements.calculatedColumnFormula.value,
		type: elements.calculatedColumnType.value,
	});
	if (state.calculatedColumns.some((column) => column.id !== id && column.name.toLocaleLowerCase() === candidate.name.toLocaleLowerCase())) {
		throw new Error(`A calculated column named “${candidate.name}” already exists`);
	}
	const formulaColumns = [
		...state.availableColumns.filter((column) => !column.calculated),
		...state.calculatedColumns.filter((column) => column.id !== id).map(calculatedColumnMetadata),
		calculatedColumnMetadata(candidate),
	];
	const compiled = compileCalculatedExpression(candidate.expression, formulaColumns);
	const dependencies = [...new Set(Object.values(compiled.references).map((binding) => binding.columnKey))];
	if (dependencies.includes(candidate.key)) throw new Error("A calculated column cannot reference itself");
	return {
		...candidate,
		dependencies,
		compiledExpression: compiled.transformed,
		references: compiled.references,
	};
}

function refreshCalculatedColumnMetadata() {
	const sourceColumns = state.page?.availableColumns?.length
		? state.page.availableColumns.filter((column) => !column.calculated)
		: state.availableColumns.filter((column) => !column.calculated);
	state.availableColumns = [...sourceColumns, ...state.calculatedColumns.map(warehouseCalculatedColumnMetadata)];
	state.calculatedColumnCache.clear();
	normalizeColumnLayout();
}

function saveCalculatedColumn(event) {
	event.preventDefault();
	try {
		if (!validateCalculatedFormulaDraft()) throw new Error(elements.calculatedColumnHint.textContent);
		const column = calculatedColumnDraft();
		const index = state.calculatedColumns.findIndex((candidate) => candidate.id === column.id);
		if (index >= 0) state.calculatedColumns[index] = column;
		else state.calculatedColumns.push(column);
		refreshCalculatedColumnMetadata();
		persistWorkbook();
		elements.calculatedColumnDialog.close();
		state.editingCalculatedColumnId = "";
		resetPaging(index >= 0 ? `Updating ${column.name}…` : `Adding ${column.name}…`);
	} catch (error) {
		elements.calculatedColumnHint.className = "calculated-column-hint error";
		elements.calculatedColumnHint.textContent = error.message;
	}
}

function deleteCalculatedColumn() {
	const index = state.calculatedColumns.findIndex((column) => column.id === state.editingCalculatedColumnId);
	if (index < 0) return;
	const [column] = state.calculatedColumns.splice(index, 1);
	state.columnLayout.order = state.columnLayout.order.filter((key) => key !== column.key);
	state.columnLayout.hidden = state.columnLayout.hidden.filter((key) => key !== column.key);
	state.columnLayout.pinned = state.columnLayout.pinned.filter((key) => key !== column.key);
	delete state.columnLayout.widths[column.key];
	for (const key of Object.keys(state.formulas)) {
		if (key.endsWith(`\u001f${column.key}`)) delete state.formulas[key];
	}
	for (const overlays of [state.values, state.formats]) {
		for (const key of Object.keys(overlays)) {
			if (key.endsWith(`\u001f${column.key}`)) delete overlays[key];
		}
	}
	refreshCalculatedColumnMetadata();
	persistWorkbook();
	elements.calculatedColumnDialog.close();
	state.editingCalculatedColumnId = "";
	resetPaging(`Removing ${column.name}…`);
}

async function loadExactCount() {
	state.countController?.abort();
	const controller = new AbortController();
	const worksheetId = state.activeWorksheetId;
	const source = state.source;
	const epoch = state.requestEpoch;
	state.countController = controller;
	try {
	  const response = await fetch(`/api/v1/count?${new URLSearchParams({ source })}`, { signal: controller.signal });
	  if (!response.ok) throw new Error((await response.json()).error || "Count failed");
	  const result = await response.json();
	  if (controller.signal.aborted || epoch !== state.requestEpoch || worksheetId !== state.activeWorksheetId || source !== state.source) return;
	  state.exactCount = result.rows;
	  elements.rowCount.textContent = number.format(result.rows);
	  elements.rowCount.title = `${number.format(result.rows)} exact rows · counted in ${number.format(result.elapsedMs)} ms`;
	  renderPagination();
	} catch (error) {
	  if (error.name !== "AbortError" && epoch === state.requestEpoch && worksheetId === state.activeWorksheetId) {
		elements.rowCount.textContent = "Count unavailable";
		showToast(error.message);
	  }
	} finally {
	  if (state.countController === controller) state.countController = null;
	}
}

async function loadAsyncExactCount(request = false) {
	state.countController?.abort();
	clearTimeout(state.countPollTimer);
	state.countPollTimer = 0;
	const controller = new AbortController();
	const worksheetId = state.activeWorksheetId;
	const source = state.source;
	const epoch = state.requestEpoch;
	state.countController = controller;
	try {
	  const response = await fetch(`/api/v1/counts?${new URLSearchParams({ source })}`, {
		method: request ? "POST" : "GET",
		signal: controller.signal,
	  });
	  if (!response.ok && response.status !== 202) throw new Error((await response.json()).error || "Count status failed");
	  const result = await response.json();
	  if (controller.signal.aborted || epoch !== state.requestEpoch || worksheetId !== state.activeWorksheetId || source !== state.source) return;
	  state.countState = result.state || "idle";
	  if (result.state === "ready" && Number.isFinite(Number(result.rows))) {
		state.exactCount = Number(result.rows);
		elements.rowCount.textContent = number.format(state.exactCount);
		elements.rowCount.title = `${number.format(state.exactCount)} exact rows${result.completedAt ? ` · updated ${new Date(result.completedAt).toLocaleString()}` : ""}`;
		renderPagination();
		return;
	  }
	  if (result.state === "failed") {
		elements.rowCount.textContent = "Count unavailable";
		elements.rowCount.title = result.message || "The background exact count failed";
		return;
	  }
	  if (result.state === "idle") {
		state.countPollTimer = window.setTimeout(() => loadAsyncExactCount(true), 1000);
		return;
	  }
	  elements.rowCount.textContent = result.state === "queued" ? "Queued…" : "Counting…";
	  elements.rowCount.title = "The full source table is being counted in the background";
	  const retryAfter = Math.max(1000, Math.min(10000, Number(result.retryAfterMs) || 2000));
	  state.countPollTimer = window.setTimeout(() => loadAsyncExactCount(false), retryAfter);
	} catch (error) {
	  if (error.name !== "AbortError" && epoch === state.requestEpoch && worksheetId === state.activeWorksheetId) {
		state.countState = "failed";
		elements.rowCount.textContent = "Count unavailable";
		elements.rowCount.title = error.message;
		showToast(error.message);
	  }
	} finally {
	  if (state.countController === controller) state.countController = null;
	}
}

function renderPagination() {
	if (!state.page) return;
	const firstVisible = visibleRowIndex();
	const visibleCapacity = Math.max(1, Math.ceil((elements.grid.clientHeight - virtualHeaderHeight) / virtualRowHeight));
	const lastVisible = Math.min(state.page.rows.length - 1, firstVisible + visibleCapacity - 1);
	const rowStart = state.page.rows.length ? globalRowNumber(firstVisible) : 0;
	const rowEnd = rowStart ? globalRowNumber(lastVisible) : 0;
	let pageStatus = `Page ${number.format(state.pageIndex)}`;
	const isUnfiltered = !state.search && state.filters.length === 0;
	if (state.exactCount !== null && isUnfiltered) {
	  pageStatus += ` of ${number.format(Math.max(1, Math.ceil(state.exactCount / state.pageSize)))}`;
	} else if (state.page.approximateRows > 0 && isUnfiltered) {
	  pageStatus += ` of ~${number.format(Math.max(1, Math.ceil(state.page.approximateRows / state.pageSize)))}`;
	}
	elements.visibleRows.textContent = rowStart
	  ? `Rows ${number.format(rowStart)}–${number.format(rowEnd)} · ${pageStatus}`
	  : `No rows · ${pageStatus}`;
	const lastSegment = state.pageSegments.at(-1);
	elements.previous.disabled = state.pageIndex <= 1;
	elements.next.disabled = !lastSegment || (state.pageIndex >= lastSegment.pageIndex && !lastSegment.page.nextCursor);
}

function visibleRowIndex() {
	if (!state.page?.rows.length) return 0;
	return Math.max(0, Math.min(state.page.rows.length - 1, Math.floor(Math.max(0, elements.grid.scrollTop - virtualHeaderHeight) / virtualRowHeight)));
}

function globalRowNumber(row) {
	return state.pageRowNumbers[row] || ((state.pageIndex - 1) * state.pageSize) + row + 1;
}

function updateVisiblePageFromViewport() {
	if (!state.page?.rows.length) return;
	const globalRow = globalRowNumber(visibleRowIndex());
	state.pageIndex = Math.max(1, Math.ceil(globalRow / state.pageSize));
	const segment = state.pageSegments.find((candidate) => candidate.pageIndex === state.pageIndex);
	if (segment) state.cursor = segment.cursor;
	renderPagination();
}

function buildVirtualColumnSpacer(tagName, width) {
	const cell = document.createElement(tagName);
	cell.className = "virtual-column-spacer";
	cell.setAttribute("aria-hidden", "true");
	cell.style.width = `${width}px`;
	cell.style.minWidth = `${width}px`;
	cell.style.maxWidth = `${width}px`;
	return cell;
}

function appendVirtualizedColumns(row, window, tagName, createCell) {
	window.pinnedIndices.forEach((columnIndex) => row.append(createCell(columnIndex)));
	if (window.leftSpacer > 0) row.append(buildVirtualColumnSpacer(tagName, window.leftSpacer));
	window.visibleIndices.forEach((columnIndex) => row.append(createCell(columnIndex)));
	if (window.rightSpacer > 0) row.append(buildVirtualColumnSpacer(tagName, window.rightSpacer));
}

function buildHeader(window) {
	const columns = state.page.columns;
  const row = document.createElement("tr");
	row.setAttribute("aria-rowindex", "1");
  const corner = document.createElement("th");
  corner.className = "row-number";
	corner.setAttribute("aria-colindex", "1");
  corner.textContent = "#";
	corner.title = "Select all cells on this page";
	corner.addEventListener("mousedown", (event) => {
		event.preventDefault();
		selectAllCells();
	});
  row.append(corner);
  const pinnedOffsets = columnPinnedOffsets(columns);
  const createCell = (columnIndex) => {
	const column = columns[columnIndex];
    const cell = document.createElement("th");
    cell.style.width = `${column.width}px`;
	cell.style.minWidth = `${column.width}px`;
	cell.style.maxWidth = `${column.width}px`;
	cell.dataset.columnKey = column.key;
	cell.dataset.column = columnIndex;
	cell.setAttribute("aria-colindex", String(columnIndex + 2));
    cell.className = column.sortable ? "sortable" : "";
	if (column.calculated) cell.classList.add("calculated-column");
	applyPinnedCellStyle(cell, column, pinnedOffsets);
	const heading = document.createElement("div");
	heading.className = "column-heading";
	const selector = document.createElement("button");
	selector.type = "button";
	selector.className = "column-select-handle";
	selector.textContent = columnName(columnIndex);
	selector.title = `Select ${column.label} column`;
	selector.setAttribute("aria-label", `Select ${column.label} column`);
	selector.addEventListener("mousedown", (event) => {
		event.preventDefault();
		event.stopPropagation();
		selectColumn(columnIndex, event.shiftKey);
	});
	const label = document.createElement("span");
	label.className = "column-label";
    const arrow = state.sort === column.key ? (state.direction === "asc" ? " ↑" : " ↓") : "";
	label.textContent = column.label + arrow;
	label.title = column.calculated ? column.expression : column.sortable ? `Sort by ${column.label}` : column.label;
	label.addEventListener("click", (event) => {
		event.stopPropagation();
		if (!column.sortable) return;
		state.direction = state.sort === column.key && state.direction === "asc" ? "desc" : "asc";
		state.sort = column.key;
		const directionLabel = state.direction === "asc" ? "ascending" : "descending";
		resetPaging(`Sorting by ${column.label} (${directionLabel})…`);
	});
	const filterButton = document.createElement("button");
	filterButton.type = "button";
	filterButton.className = "column-filter-button";
	if (column.calculated) {
		filterButton.classList.add("calculated-edit-button");
		filterButton.textContent = "fx";
		filterButton.title = `Edit ${column.label}`;
		filterButton.setAttribute("aria-label", `Edit calculated column ${column.label}`);
		filterButton.dataset.calculatedColumnKey = column.key;
		filterButton.addEventListener("click", (event) => {
			event.stopPropagation();
			const definition = calculatedColumnDefinition(event.currentTarget.dataset.calculatedColumnKey);
			if (!definition) {
				showToast(`Could not find calculated column ${column.label}`);
				return;
			}
			openCalculatedColumnDialog(definition);
		});
	} else {
		if (state.filters.some((filter) => filter.column === column.key)) filterButton.classList.add("active");
		filterButton.textContent = "⌁";
		filterButton.title = `Filter ${column.label}`;
		filterButton.setAttribute("aria-label", `Filter ${column.label}`);
		filterButton.addEventListener("click", (event) => {
		  event.stopPropagation();
		  openFilterPanel(column.key);
		});
	}
	heading.append(selector, label, filterButton);
	cell.append(heading);
	const resizer = document.createElement("span");
	resizer.className = "column-resizer";
	resizer.title = `Resize ${column.label}`;
	resizer.addEventListener("mousedown", (event) => startColumnResize(event, column));
	cell.append(resizer);
	return cell;
	};
	appendVirtualizedColumns(row, window, "th", createCell);
	const addColumn = document.createElement("th");
	addColumn.className = "calculated-add-header";
	const addButton = document.createElement("button");
	addButton.type = "button";
	addButton.textContent = "+ Add calculated column";
	addButton.addEventListener("click", () => {
		if (!elements.calculatedColumnDialog.open) openCalculatedColumnDialog();
	});
	addColumn.append(addButton);
	row.append(addColumn);
  return row;
}

function columnPinnedOffsets(columns) {
	const offsets = new Map();
	let left = 52;
	columns.forEach((column) => {
		if (!column.pinned) return;
		offsets.set(column.key, left);
		left += column.width;
	});
	return offsets;
}

function applyPinnedCellStyle(cell, column, offsets) {
	if (!column.pinned) return;
	cell.classList.add("pinned-column");
	cell.style.left = `${offsets.get(column.key)}px`;
}

function startColumnResize(event, column) {
	event.preventDefault();
	event.stopPropagation();
	const startX = event.clientX;
	const startWidth = column.width;
	document.body.classList.add("resizing-column");
	const onMove = (moveEvent) => {
		const width = Math.max(80, Math.min(600, startWidth + moveEvent.clientX - startX));
		state.columnLayout.widths[column.key] = width;
		column.width = width;
		document.querySelectorAll("#dataGrid [data-column-key]").forEach((cell) => {
			if (cell.dataset.columnKey !== column.key) return;
			cell.style.width = `${width}px`;
			cell.style.minWidth = `${width}px`;
			cell.style.maxWidth = `${width}px`;
		});
		const offsets = columnPinnedOffsets(state.page.columns);
		state.page.columns.forEach((item) => {
			if (!item.pinned) return;
			document.querySelectorAll("#dataGrid [data-column-key]").forEach((cell) => {
				if (cell.dataset.columnKey === item.key) cell.style.left = `${offsets.get(item.key)}px`;
			});
		});
	};
	const onUp = () => {
		document.body.classList.remove("resizing-column");
		document.removeEventListener("mousemove", onMove);
		document.removeEventListener("mouseup", onUp);
		persistColumnLayout();
		applyColumnLayoutToPage();
		render();
	};
	document.addEventListener("mousemove", onMove);
	document.addEventListener("mouseup", onUp);
}

const filterOperators = {
	text: [["equals", "Equals"], ["not_equals", "Does not equal"], ["contains", "Contains"], ["not_contains", "Does not contain"], ["starts_with", "Starts with"], ["ends_with", "Ends with"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	status: [["equals", "Equals"], ["not_equals", "Does not equal"], ["contains", "Contains"], ["not_contains", "Does not contain"], ["starts_with", "Starts with"], ["ends_with", "Ends with"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	number: [["equals", "Equals"], ["not_equals", "Does not equal"], ["greater_than", "Greater than"], ["greater_than_or_equal", "Greater than or equal"], ["less_than", "Less than"], ["less_than_or_equal", "Less than or equal"], ["between", "Between"], ["not_between", "Not between"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	currency: [["equals", "Equals"], ["not_equals", "Does not equal"], ["greater_than", "Greater than"], ["greater_than_or_equal", "Greater than or equal"], ["less_than", "Less than"], ["less_than_or_equal", "Less than or equal"], ["between", "Between"], ["not_between", "Not between"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	percent: [["equals", "Equals"], ["not_equals", "Does not equal"], ["greater_than", "Greater than"], ["greater_than_or_equal", "Greater than or equal"], ["less_than", "Less than"], ["less_than_or_equal", "Less than or equal"], ["between", "Between"], ["not_between", "Not between"], ["in_list", "Is one of"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
	date: [["equals", "On"], ["not_equals", "Not on"], ["after", "After"], ["on_or_after", "On or after"], ["before", "Before"], ["on_or_before", "On or before"], ["between", "Between"], ["not_between", "Not between"], ["today", "Today"], ["this_week", "This week"], ["last_n_days", "Last N days"], ["is_blank", "Is blank"], ["is_not_blank", "Is not blank"]],
};

function normalizedClientFilter(filter) {
	return { ...filter, group: filter.group || "group-1", groupLogic: filter.groupLogic === "or" ? "or" : "and" };
}

function filterNeedsValue(operator) {
	return !["is_blank", "is_not_blank", "today", "this_week"].includes(operator);
}

function filterUsesRangeInput(operator) {
	return ["between", "not_between"].includes(operator);
}

function nextFilterGroup() {
	const numbers = state.filters.map((filter) => Number(String(filter.group || "").match(/^group-(\d+)$/)?.[1] || 0));
	return `group-${Math.max(0, ...numbers) + 1}`;
}

function renderFilterControls() {
	state.filters = state.filters.map(normalizedClientFilter);
	const selectedColumn = elements.filterColumn.value;
	elements.filterColumn.replaceChildren();
	state.availableColumns.filter((column) => !column.calculated || state.page?.supportsWarehouseFormulas).forEach((column) => {
	  const option = document.createElement("option");
	  option.value = column.key;
	  option.textContent = column.label;
	  elements.filterColumn.append(option);
	});
	if (state.availableColumns.some((column) => (!column.calculated || state.page?.supportsWarehouseFormulas) && column.key === selectedColumn)) elements.filterColumn.value = selectedColumn;
	renderFilterGroupOptions(elements.filterGroup.value || state.filters[0]?.group || "group-1");
	updateFilterOperators();
	renderFilterChips();
}

function renderFilterGroupOptions(selected = "group-1") {
	const groups = [...new Set(["group-1", ...state.filters.map((filter) => normalizedClientFilter(filter).group)])];
	if (!groups.includes(selected)) groups.push(selected);
	elements.filterGroup.replaceChildren();
	groups.forEach((group, index) => elements.filterGroup.append(new Option(`Group ${index + 1}`, group)));
	elements.filterGroup.append(new Option("＋ New group", "__new__"));
	elements.filterGroup.value = selected;
	const existing = state.filters.find((filter) => normalizedClientFilter(filter).group === selected);
	elements.filterGroupLogic.value = existing?.groupLogic === "or" ? "or" : "and";
}

function openFilterPanel(columnKey = "", filterIndex = -1) {
	if (!state.page) return;
	closeGroupPanel();
	closePivotPanel();
	closeColumnsPanel();
	elements.filterPanel.hidden = false;
	elements.filterButton.classList.add("active");
	state.editingFilterIndex = filterIndex;
	const editing = filterIndex >= 0 ? normalizedClientFilter(state.filters[filterIndex]) : null;
	if (editing) {
		elements.filterColumn.value = editing.column;
		renderFilterGroupOptions(editing.group);
	} else {
		renderFilterGroupOptions(state.filters.at(-1)?.group || "group-1");
	}
	if (columnKey) elements.filterColumn.value = columnKey;
	updateFilterOperators();
	if (editing) {
		elements.filterOperator.value = editing.operator;
		updateSecondFilterValue();
		elements.filterValue.value = editing.value || "";
		elements.filterValueTo.value = editing.valueTo || "";
	}
	elements.applyFilter.textContent = editing ? "Update filter" : "Apply filter";
	elements.cancelFilterEdit.hidden = !editing;
	loadDistinctFilterValues();
	elements.filterValue.focus();
}

function closeFilterPanel() {
	state.distinctValueController?.abort();
	elements.filterPanel.hidden = true;
	elements.filterButton.classList.remove("active");
	state.editingFilterIndex = -1;
}

function updateFilterOperators() {
	if (!state.page || !elements.filterColumn.value) return;
	const column = state.availableColumns.find((item) => item.key === elements.filterColumn.value) || state.availableColumns[0];
	const previousOperator = elements.filterOperator.value;
	elements.filterOperator.replaceChildren();
	(filterOperators[column.type] || filterOperators.text).forEach(([value, label]) => {
	  const option = document.createElement("option");
	  option.value = value;
	  option.textContent = label;
	  elements.filterOperator.append(option);
	});
	if ([...elements.filterOperator.options].some((option) => option.value === previousOperator)) {
	  elements.filterOperator.value = previousOperator;
	}
	const listOperator = elements.filterOperator.value === "in_list";
	const relativeDays = elements.filterOperator.value === "last_n_days";
	const inputType = relativeDays || (["number", "currency", "percent"].includes(column.type) && !listOperator) ? "number" : column.type === "date" && !listOperator ? "date" : "text";
	elements.filterValue.type = inputType;
	elements.filterValueTo.type = inputType;
	elements.filterValue.step = inputType === "number" ? "any" : "";
	elements.filterValueTo.step = inputType === "number" ? "any" : "";
	updateSecondFilterValue();
	elements.filterHint.textContent = column.type === "percent"
	  ? "Use the stored decimal value, such as 0.205 for 20.5%."
	  : listOperator ? "Separate up to 50 values with commas." : "Filters run against the full dataset in Snowflake.";
	scheduleDistinctFilterValues();
}

function updateSecondFilterValue() {
	const between = filterUsesRangeInput(elements.filterOperator.value);
	const valueRequired = filterNeedsValue(elements.filterOperator.value);
	elements.filterValueLabel.hidden = !valueRequired;
	elements.filterValue.required = valueRequired;
	if (!valueRequired) elements.filterValue.value = "";
	elements.filterValueToLabel.hidden = !between;
	elements.filterValueTo.required = between;
	if (!between) elements.filterValueTo.value = "";
	if (elements.filterOperator.value === "last_n_days") elements.filterValueLabel.firstChild.textContent = "Days";
	else elements.filterValueLabel.firstChild.textContent = "Value";
	scheduleDistinctFilterValues();
}

function renderFilterChips() {
	elements.filterChips.replaceChildren();
	elements.filterChips.hidden = state.filters.length === 0;
	const groups = new Map();
	state.filters.forEach((rawFilter, index) => {
	  const filter = normalizedClientFilter(rawFilter);
	  if (!groups.has(filter.group)) groups.set(filter.group, []);
	  groups.get(filter.group).push({ filter, index });
	});
	let groupIndex = 0;
	for (const entries of groups.values()) {
	  groupIndex += 1;
	  const wrapper = document.createElement("span");
	  wrapper.className = "filter-group-chip";
	  const groupLabel = document.createElement("strong");
	  groupLabel.textContent = `Group ${groupIndex} · ${entries[0].filter.groupLogic === "or" ? "Any" : "All"}`;
	  wrapper.append(groupLabel);
	  entries.forEach(({ filter, index }) => {
	  const column = state.availableColumns.find((item) => item.key === filter.column);
	  const operatorLabel = (filterOperators[column?.type] || filterOperators.text)
		.find(([value]) => value === filter.operator)?.[1] || filter.operator;
	  const chip = document.createElement("span");
	  chip.className = "filter-chip";
	  const value = filterUsesRangeInput(filter.operator) ? `${filter.value} and ${filter.valueTo}` : filterNeedsValue(filter.operator) ? filter.value : "";
	  const edit = document.createElement("button");
	  edit.type = "button";
	  edit.className = "filter-edit";
	  edit.textContent = `${column?.label || filter.column} ${operatorLabel}${value ? ` ${value}` : ""}`;
	  edit.title = "Edit filter";
	  edit.addEventListener("click", () => openFilterPanel("", index));
	  chip.append(edit);
	  const remove = document.createElement("button");
	  remove.type = "button";
	  remove.textContent = "×";
	  remove.title = "Remove filter";
	  remove.setAttribute("aria-label", `Remove ${column?.label || filter.column} filter`);
	  remove.addEventListener("click", () => {
		state.filters.splice(index, 1);
		resetPaging("Updating filters…");
	  });
	  chip.append(remove);
	  wrapper.append(chip);
	  });
	  const clearGroup = document.createElement("button");
	  clearGroup.type = "button";
	  clearGroup.className = "filter-group-clear";
	  clearGroup.textContent = "×";
	  clearGroup.title = `Clear group ${groupIndex}`;
	  clearGroup.setAttribute("aria-label", `Clear filter group ${groupIndex}`);
	  const groupKey = entries[0].filter.group;
	  clearGroup.addEventListener("click", () => {
		state.filters = state.filters.filter((filter) => normalizedClientFilter(filter).group !== groupKey);
		resetPaging("Clearing filter group…");
	  });
	  wrapper.append(clearGroup);
	  elements.filterChips.append(wrapper);
	}
}

function scheduleDistinctFilterValues() {
	clearTimeout(state.distinctValueTimer);
	state.distinctValueTimer = setTimeout(loadDistinctFilterValues, 180);
}

async function loadDistinctFilterValues() {
	if (elements.filterPanel.hidden || !elements.filterColumn.value || !filterNeedsValue(elements.filterOperator.value)) return;
	state.distinctValueController?.abort();
	const controller = new AbortController();
	state.distinctValueController = controller;
	elements.filterValueStatus.textContent = "Loading values from Snowflake…";
	try {
		const filters = state.filters.filter((_, index) => index !== state.editingFilterIndex);
		const response = await fetch("/api/v1/distinct-values", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				source: state.source, column: elements.filterColumn.value, search: elements.filterValue.value.trim(), filters, limit: 50,
				calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
			}),
			signal: controller.signal,
		});
		if (!response.ok) throw new Error((await response.json()).error || "Could not load values");
		const result = await response.json();
		if (controller.signal.aborted) return;
		elements.filterValueSuggestions.replaceChildren();
		for (const item of result.values || []) {
			const option = document.createElement("option");
			option.value = item.value ?? "";
			option.label = `${number.format(item.count)} rows`;
			elements.filterValueSuggestions.append(option);
		}
		elements.filterValueStatus.textContent = `${number.format(result.values?.length || 0)} values${result.truncated ? " · refine your search" : ""}`;
	} catch (error) {
		if (error.name !== "AbortError") elements.filterValueStatus.textContent = error.message;
	} finally {
		if (state.distinctValueController === controller) state.distinctValueController = null;
	}
}

const aggregateFunctions = [["count", "Count"], ["sum", "Sum"], ["average", "Average"], ["min", "Minimum"], ["max", "Maximum"]];

function groupingActive() {
	return Boolean(state.grouping?.dimensions?.length && state.grouping?.measures?.length);
}

function pivotActive() {
	return Boolean(state.pivot?.rows?.length && state.pivot?.columns?.length && state.pivot?.measures?.length);
}

function openGroupPanel() {
	if (!state.page) return;
	closeFilterPanel();
	closeColumnsPanel();
	closePivotPanel();
	state.groupDraft = structuredClone(groupingActive() ? state.grouping : { dimensions: [], measures: [{ function: "count", column: "" }] });
	elements.groupPanel.hidden = false;
	elements.groupButton.classList.add("active");
	renderGroupPanel();
}

function closeGroupPanel() {
	elements.groupPanel.hidden = true;
	elements.groupButton.classList.toggle("active", groupingActive());
}

function renderGroupPanel() {
	const draft = state.groupDraft || { dimensions: [], measures: [] };
	elements.groupDimensions.replaceChildren();
	state.availableColumns.filter((column) => !column.calculated).forEach((column) => {
		const label = document.createElement("label");
		label.className = "group-dimension";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.checked = draft.dimensions.includes(column.key);
		checkbox.disabled = !checkbox.checked && draft.dimensions.length >= 3;
		checkbox.addEventListener("change", () => {
			if (checkbox.checked) draft.dimensions.push(column.key);
			else draft.dimensions = draft.dimensions.filter((key) => key !== column.key);
			renderGroupPanel();
		});
		label.append(checkbox, document.createTextNode(column.label));
		elements.groupDimensions.append(label);
	});
	elements.groupMeasures.replaceChildren();
	draft.measures.forEach((measure, index) => elements.groupMeasures.append(buildGroupMeasureControl(measure, index)));
	elements.addGroupMeasure.disabled = draft.measures.length >= 5;
	elements.groupHint.textContent = !draft.dimensions.length
		? "Choose at least one group column."
		: !draft.measures.length ? "Add at least one summary." : "Results are limited to 500 leaf groups.";
}

function buildGroupMeasureControl(measure, index) {
	const row = document.createElement("div");
	row.className = "group-measure";
	const functionSelect = document.createElement("select");
	aggregateFunctions.forEach(([value, label]) => functionSelect.append(new Option(label, value)));
	functionSelect.value = measure.function;
	const columnSelect = document.createElement("select");
	const numericColumns = state.availableColumns.filter((column) => ["number", "currency", "percent"].includes(column.type) && !column.calculated);
	columnSelect.append(new Option("Rows", ""));
	numericColumns.forEach((column) => columnSelect.append(new Option(column.label, column.key)));
	columnSelect.value = measure.column || "";
	const sync = () => {
		measure.function = functionSelect.value;
		measure.column = columnSelect.value;
		columnSelect.options[0].disabled = measure.function !== "count";
		if (measure.function !== "count" && !measure.column) {
			columnSelect.value = numericColumns[0]?.key || "";
			measure.column = columnSelect.value;
		}
	};
	functionSelect.addEventListener("change", sync);
	columnSelect.addEventListener("change", sync);
	sync();
	const remove = document.createElement("button");
	remove.type = "button";
	remove.textContent = "×";
	remove.title = "Remove summary";
	remove.addEventListener("click", () => {
		state.groupDraft.measures.splice(index, 1);
		renderGroupPanel();
	});
	row.append(functionSelect, columnSelect, remove);
	return row;
}

async function loadGrouping() {
	if (!groupingActive() || !state.source) {
		state.groupResult = null;
		if (state.page) render();
		return;
	}
	state.groupController?.abort();
	const controller = new AbortController();
	state.groupController = controller;
	const epoch = state.requestEpoch;
	setLoading(true, "Grouping rows in Snowflake…");
	try {
		const response = await fetch("/api/v1/aggregate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				source: state.source, search: state.search, filters: state.filters,
				calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
				dimensions: state.grouping.dimensions, measures: state.grouping.measures, limit: 500,
			}),
			signal: controller.signal,
		});
		if (!response.ok) throw new Error((await response.json()).error || "Grouping failed");
		const result = await response.json();
		if (controller.signal.aborted || epoch !== state.requestEpoch) return;
		state.groupResult = result;
		state.groupCollapsed = new Set();
		render();
	} catch (error) {
		if (error.name !== "AbortError") showToast(error.message);
	} finally {
		if (state.groupController === controller) {
			state.groupController = null;
			setLoading(false);
		}
	}
}

function applyGrouping() {
	const draft = state.groupDraft;
	if (!draft?.dimensions.length || !draft.measures.length) {
		elements.groupHint.textContent = "Choose at least one group column and one summary.";
		return;
	}
	if (draft.measures.some((measure) => measure.function !== "count" && !measure.column)) {
		elements.groupHint.textContent = "Numeric summaries require a column.";
		return;
	}
	state.grouping = structuredClone(draft);
	state.groupResult = null;
	state.pivotController?.abort();
	state.pivot = { rows: [], columns: [], measures: [] };
	state.pivotResult = null;
	elements.pivotButton.classList.remove("active");
	persistWorkbook();
	closeGroupPanel();
	loadGrouping();
}

function clearGrouping() {
	state.groupController?.abort();
	state.grouping = { dimensions: [], measures: [] };
	state.groupResult = null;
	elements.groupButton.classList.remove("active");
	state.groupDraft = null;
	state.groupCollapsed = new Set();
	persistWorkbook();
	closeGroupPanel();
	render();
}

function openPivotPanel() {
	if (!state.page) return;
	closeFilterPanel();
	closeColumnsPanel();
	closeGroupPanel();
	state.pivotDraft = structuredClone(pivotActive() ? state.pivot : { rows: [], columns: [], measures: [{ function: "count", column: "" }] });
	elements.pivotPanel.hidden = false;
	elements.pivotButton.classList.add("active");
	renderPivotPanel();
	elements.pivotFieldSearch.focus();
}

function closePivotPanel() {
	elements.pivotPanel.hidden = true;
	elements.pivotButton.classList.toggle("active", pivotActive());
}

function addPivotField(axis, key, targetIndex = null) {
	const draft = state.pivotDraft;
	if (!draft || !["rows", "columns"].includes(axis)) return;
	const nextRows = draft.rows.filter((field) => field !== key);
	const nextColumns = draft.columns.filter((field) => field !== key);
	const target = axis === "rows" ? nextRows : nextColumns;
	const maximum = axis === "rows" ? 3 : 2;
	if (target.length >= maximum || nextRows.length + nextColumns.length >= 4) {
		elements.pivotHint.textContent = "Use at most three row fields, two column fields, and four fields combined.";
		return;
	}
	const index = targetIndex === null ? target.length : Math.max(0, Math.min(target.length, targetIndex));
	target.splice(index, 0, key);
	draft.rows = nextRows;
	draft.columns = nextColumns;
	renderPivotPanel();
}

function renderPivotPanel() {
	const draft = state.pivotDraft || { rows: [], columns: [], measures: [] };
	const query = elements.pivotFieldSearch.value.trim().toLowerCase();
	elements.pivotFields.replaceChildren();
	for (const column of state.availableColumns.filter((field) => !field.calculated && (!query || field.label.toLowerCase().includes(query)))) {
		const field = document.createElement("div");
		field.className = "pivot-field";
		field.draggable = true;
		field.addEventListener("dragstart", () => { state.pivotDraggedField = column.key; });
		const name = document.createElement("span");
		name.textContent = column.label;
		const rowButton = document.createElement("button");
		rowButton.type = "button";
		rowButton.textContent = "Row";
		rowButton.title = `Add ${column.label} to rows`;
		rowButton.addEventListener("click", () => addPivotField("rows", column.key));
		const columnButton = document.createElement("button");
		columnButton.type = "button";
		columnButton.textContent = "Column";
		columnButton.title = `Add ${column.label} to columns`;
		columnButton.addEventListener("click", () => addPivotField("columns", column.key));
		field.append(name, rowButton, columnButton);
		elements.pivotFields.append(field);
	}
	for (const [axis, container] of [["rows", elements.pivotRows], ["columns", elements.pivotColumns]]) {
		container.replaceChildren();
		draft[axis].forEach((key, index) => {
			const item = document.createElement("div");
			item.className = "pivot-axis-field";
			item.draggable = true;
			item.addEventListener("dragstart", () => { state.pivotDraggedField = key; });
			item.addEventListener("dragover", (event) => event.preventDefault());
			item.addEventListener("drop", (event) => {
				event.preventDefault();
				addPivotField(axis, state.pivotDraggedField, index);
			});
			const label = document.createElement("span");
			label.textContent = state.availableColumns.find((column) => column.key === key)?.label || key;
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "×";
			remove.title = `Remove ${label.textContent}`;
			remove.addEventListener("click", () => {
				draft[axis].splice(index, 1);
				renderPivotPanel();
			});
			item.append(label, remove);
			container.append(item);
		});
	}
	elements.pivotMeasures.replaceChildren();
	draft.measures.forEach((measure, index) => elements.pivotMeasures.append(buildPivotMeasureControl(measure, index)));
	renderPivotRowRule(draft);
	elements.addPivotMeasure.disabled = draft.measures.length >= 5;
	elements.pivotHint.textContent = !draft.rows.length ? "Add at least one row field."
		: !draft.columns.length ? "Add at least one column field."
			: !draft.measures.length ? "Add at least one value." : "Snowflake returns at most 500 leaf cells plus accurate totals.";
}

function buildPivotMeasureControl(measure, index) {
	if (!measure.format) measure.format = "automatic";
	if (!Number.isInteger(Number(measure.decimals))) measure.decimals = null;
	const row = buildGroupMeasureControl(measure, index);
	row.className = "pivot-measure";
	const remove = row.lastElementChild;
	const format = document.createElement("select");
	for (const [value, label] of [["automatic", "Auto format"], ["number", "Number"], ["currency", "Currency"], ["percent", "Percentage"]]) format.append(new Option(label, value));
	format.value = measure.format;
	format.addEventListener("change", () => { measure.format = format.value; });
	const decimals = document.createElement("input");
	decimals.type = "number";
	decimals.min = "0";
	decimals.max = "6";
	decimals.placeholder = "Decimals";
	decimals.value = measure.decimals ?? "";
	decimals.addEventListener("change", () => { measure.decimals = decimals.value === "" ? null : Math.max(0, Math.min(6, Number(decimals.value))); });
	row.insertBefore(format, remove);
	row.insertBefore(decimals, remove);
	remove.replaceWith(remove.cloneNode(true));
	row.lastElementChild.addEventListener("click", () => {
		state.pivotDraft.measures.splice(index, 1);
		if (state.pivotDraft.rowRule?.measureIndex === index) state.pivotDraft.rowRule = null;
		else if (state.pivotDraft.rowRule?.measureIndex > index) state.pivotDraft.rowRule.measureIndex -= 1;
		renderPivotPanel();
	});
	return row;
}

function renderPivotRowRule(draft) {
	const rule = draft.rowRule && draft.measures[draft.rowRule.measureIndex] ? draft.rowRule : null;
	elements.pivotSortMeasure.replaceChildren(new Option("Default row order", "-1"));
	draft.measures.forEach((measure, index) => elements.pivotSortMeasure.append(new Option(pivotMeasureLabel(measure), String(index))));
	elements.pivotSortMeasure.value = rule ? String(rule.measureIndex) : "-1";
	elements.pivotSortDirection.value = rule?.direction || "desc";
	elements.pivotRankLimit.value = String(rule?.limit || 0);
	elements.pivotValueOperator.value = rule?.operator || "";
	elements.pivotValueThreshold.value = String(rule?.value || 0);
	for (const control of [elements.pivotSortDirection, elements.pivotRankLimit, elements.pivotValueOperator, elements.pivotValueThreshold]) control.disabled = !rule;
}

function updatePivotRowRule() {
	const draft = state.pivotDraft;
	if (!draft) return;
	const measureIndex = Number(elements.pivotSortMeasure.value);
	if (!Number.isInteger(measureIndex) || measureIndex < 0 || measureIndex >= draft.measures.length) draft.rowRule = null;
	else draft.rowRule = {
		measureIndex,
		direction: elements.pivotSortDirection.value === "asc" ? "asc" : "desc",
		limit: Number(elements.pivotRankLimit.value) || 0,
		operator: elements.pivotValueOperator.value,
		value: Number(elements.pivotValueThreshold.value) || 0,
	};
	renderPivotPanel();
}

async function loadPivot() {
	if (!pivotActive() || !state.source) {
		state.pivotResult = null;
		if (state.page) render();
		return;
	}
	state.pivotController?.abort();
	const controller = new AbortController();
	state.pivotController = controller;
	const epoch = state.requestEpoch;
	setLoading(true, "Building pivot table in Snowflake…");
	try {
		const response = await fetch("/api/v1/pivot", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				source: state.source, search: state.search, filters: state.filters,
				calculatedColumns: state.calculatedColumns.map(({ key, name, expression, type }) => ({ key, name, expression, type })),
				rows: state.pivot.rows, columns: state.pivot.columns, measures: state.pivot.measures, rowRule: state.pivot.rowRule || undefined, limit: 500,
			}),
			signal: controller.signal,
		});
		if (!response.ok) throw new Error((await response.json()).error || "Pivot table failed");
		const result = await response.json();
		if (controller.signal.aborted || epoch !== state.requestEpoch) return;
		state.pivotResult = result;
		state.pivotCollapsed = new Set();
		render();
	} catch (error) {
		if (error.name !== "AbortError") showToast(error.message);
	} finally {
		if (state.pivotController === controller) {
			state.pivotController = null;
			setLoading(false);
		}
	}
}

function applyPivot() {
	const draft = state.pivotDraft;
	if (!draft?.rows.length || !draft.columns.length || !draft.measures.length) {
		elements.pivotHint.textContent = "Choose at least one row field, column field, and value.";
		return;
	}
	if (draft.measures.some((measure) => measure.function !== "count" && !measure.column)) {
		elements.pivotHint.textContent = "Numeric values require a column.";
		return;
	}
	state.groupController?.abort();
	state.grouping = { dimensions: [], measures: [] };
	state.groupResult = null;
	elements.groupButton.classList.remove("active");
	state.pivot = structuredClone(draft);
	state.pivotResult = null;
	persistWorkbook();
	closePivotPanel();
	loadPivot();
}

function clearPivot() {
	state.pivotController?.abort();
	state.pivot = { rows: [], columns: [], measures: [] };
	state.pivotResult = null;
	state.pivotDraft = null;
	state.pivotCollapsed = new Set();
	persistWorkbook();
	closePivotPanel();
	render();
}

function drillThroughGroup(node) {
	if (!node?.path?.length) return;
	drillThroughPath(node.path, { truncated: state.groupResult?.truncated });
}

function drillThroughPivot(path) {
	drillThroughPath(path || [], { truncated: state.pivotResult?.leaf?.truncated });
}

function drillThroughPath(path, options = {}) {
	const detailFilters = path.map(({ dimension, value }) => value === null || value === undefined || value === ""
		? { column: dimension, operator: "is_blank", value: "" }
		: { column: dimension, operator: "equals", value: String(value) });
	const worksheetNumbers = state.worksheets.map((sheet) => Number(sheet.name.match(/^Worksheet (\d+)$/)?.[1] || 0));
	const baseName = path.map(({ value }) => value === null || value === undefined || value === "" ? "Blank" : String(value)).join(" · ").slice(0, 60) || "All detail";
	const existingNames = new Set(state.worksheets.map((worksheet) => worksheet.name.toLowerCase()));
	let name = baseName;
	for (let suffix = 2; existingNames.has(name.toLowerCase()); suffix += 1) {
		const addition = ` (${suffix})`;
		name = `${baseName.slice(0, 60 - addition.length)}${addition}`;
	}
	const sheet = createDetailWorksheet({
		index: Math.max(0, ...worksheetNumbers) + 1,
		name,
		tableName: `${activeConnectedTable()?.name || "Connected table"} detail`,
		source: state.source,
		columnLayout: state.columnLayout,
		view: {
			...defaultWorksheetView(),
			sort: state.sort,
			direction: state.direction,
			search: state.search,
			filters: [...structuredClone(state.filters), ...detailFilters],
			pageSize: state.pageSize,
		},
		calculatedColumns: state.calculatedColumns,
	});
	state.worksheets.push(sheet);
	if (options.truncated) showToast("The summary is truncated; opening the selected cell’s complete detail rows");
	switchWorksheet(sheet.id);
}

function openColumnsPanel() {
	if (!state.page) return;
	closeFilterPanel();
	closeGroupPanel();
	closePivotPanel();
	elements.columnsPanel.hidden = false;
	elements.columnsButton.classList.add("active");
	renderColumnPanel();
	elements.columnSearch.focus();
}

function closeColumnsPanel() {
	elements.columnsPanel.hidden = true;
	elements.columnsButton.classList.remove("active");
}

function renderColumnPanel() {
	if (!state.availableColumns.length) return;
	const query = elements.columnSearch.value.trim().toLowerCase();
	const metadata = new Map(state.availableColumns.map((column) => [column.key, column]));
	const hidden = new Set(state.columnLayout.hidden);
	const pinned = new Set(state.columnLayout.pinned);
	elements.columnList.replaceChildren();
	state.columnLayout.order.forEach((key) => {
		const column = metadata.get(key);
		if (!column || (query && !`${column.label} ${column.key} ${column.type}`.toLowerCase().includes(query))) return;
		const item = document.createElement("div");
		item.className = "column-list-item";
		item.draggable = true;
		item.dataset.columnKey = key;
		if (state.draggedColumn === key) item.classList.add("dragging");
		item.addEventListener("dragstart", (event) => {
			state.draggedColumn = key;
			event.dataTransfer?.setData("text/plain", key);
			if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
			item.classList.add("dragging");
		});
		item.addEventListener("dragend", () => {
			state.draggedColumn = "";
			item.classList.remove("dragging");
		});
		item.addEventListener("dragover", (event) => event.preventDefault());
		item.addEventListener("drop", (event) => {
			event.preventDefault();
			moveColumn(state.draggedColumn, key);
		});

		const handle = document.createElement("span");
		handle.className = "column-drag-handle";
		handle.textContent = "⠿";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.checked = !hidden.has(key);
		checkbox.setAttribute("aria-label", `Show ${column.label}`);
		checkbox.addEventListener("click", (event) => event.stopPropagation());
		checkbox.addEventListener("change", () => toggleColumnVisibility(key, checkbox.checked));
		const details = document.createElement("div");
		details.className = "column-list-details";
		const label = document.createElement("strong");
		label.textContent = column.label;
		const type = document.createElement("span");
		type.textContent = column.calculated ? `calculated · ${column.type}` : column.type;
		details.append(label, type);
		const pin = document.createElement("button");
		pin.type = "button";
		pin.className = "column-pin-button";
		if (pinned.has(key)) pin.classList.add("active");
		pin.textContent = pinned.has(key) ? "●" : "○";
		pin.title = pinned.has(key) ? `Unpin ${column.label}` : `Pin ${column.label}`;
		pin.setAttribute("aria-label", pin.title);
		pin.disabled = hidden.has(key);
		pin.addEventListener("click", (event) => {
			event.stopPropagation();
			toggleColumnPin(key);
		});
		item.append(handle, checkbox, details, pin);
		elements.columnList.append(item);
	});
	const visible = visibleColumnCount();
	elements.columnsPanelSummary.textContent = `${number.format(visible)} of ${number.format(state.availableColumns.length)} visible`;
	elements.freezeToSelection.textContent = `Freeze through ${columnName(clampColumn(state.selection.focusColumn))}`;
	elements.unfreezeColumns.disabled = state.columnLayout.pinned.length === 0;
	if (!elements.columnList.children.length) {
		const empty = document.createElement("div");
		empty.className = "column-list-empty";
		empty.textContent = "No matching columns";
		elements.columnList.append(empty);
	}
}

function moveColumn(sourceKey, targetKey) {
	if (!sourceKey || sourceKey === targetKey) return;
	const order = [...state.columnLayout.order];
	const sourceIndex = order.indexOf(sourceKey);
	const targetIndex = order.indexOf(targetKey);
	if (sourceIndex < 0 || targetIndex < 0) return;
	order.splice(sourceIndex, 1);
	order.splice(targetIndex, 0, sourceKey);
	state.columnLayout.order = order;
	applyLocalColumnLayout();
}

function toggleColumnVisibility(key, visible) {
	const hidden = new Set(state.columnLayout.hidden);
	if (!visible && visibleColumnCount() <= 1) {
		showToast("At least one column must remain visible");
		renderColumnPanel();
		return;
	}
	if (visible) hidden.delete(key);
	else {
		hidden.add(key);
		state.columnLayout.pinned = state.columnLayout.pinned.filter((pinnedKey) => pinnedKey !== key);
	}
	state.columnLayout.hidden = [...hidden];
	persistColumnLayout();
	renderColumnPanel();
	if (isCalculatedColumnKey(key)) {
		if (state.page?.supportsWarehouseFormulas) {
			resetPaging(visible ? "Calculating column in Snowflake…" : "Updating Snowflake projection…");
			return;
		}
		applyColumnLayoutToPage();
		render();
		return;
	}
	resetPaging(visible ? "Adding column from Snowflake…" : "Updating Snowflake projection…");
}

function toggleColumnPin(key) {
	const pinned = new Set(state.columnLayout.pinned);
	if (pinned.has(key)) pinned.delete(key);
	else {
		if (pinned.size >= maximumPinnedColumns) {
			showToast(`Freeze supports up to ${maximumPinnedColumns} columns`);
			return;
		}
		pinned.add(key);
	}
	state.columnLayout.pinned = state.columnLayout.order.filter((columnKey) => pinned.has(columnKey));
	const pinnedOrder = state.columnLayout.order.filter((columnKey) => pinned.has(columnKey));
	const unpinnedOrder = state.columnLayout.order.filter((columnKey) => !pinned.has(columnKey));
	state.columnLayout.order = [...pinnedOrder, ...unpinnedOrder];
	applyLocalColumnLayout();
}

function freezeColumns(keys) {
	const visible = new Set(state.page.columns.map((column) => column.key));
	const frozen = [...new Set(keys)].filter((key) => visible.has(key));
	if (frozen.length > maximumPinnedColumns) {
		showToast(`Freeze through selection supports up to ${maximumPinnedColumns} columns`);
		return;
	}
	const frozenSet = new Set(frozen);
	state.columnLayout.pinned = state.columnLayout.order.filter((key) => frozenSet.has(key));
	state.columnLayout.order = [
		...state.columnLayout.order.filter((key) => frozenSet.has(key)),
		...state.columnLayout.order.filter((key) => !frozenSet.has(key)),
	];
	applyLocalColumnLayout();
}

function freezeFirstColumn() {
	if (!state.page?.columns.length) return;
	freezeColumns([state.page.columns[0].key]);
}

function freezeThroughSelection() {
	if (!state.page?.columns.length) return;
	const end = clampColumn(state.selection.focusColumn);
	freezeColumns(state.page.columns.slice(0, end + 1).map((column) => column.key));
}

function unfreezeColumns() {
	state.columnLayout.pinned = [];
	applyLocalColumnLayout();
}

function applyLocalColumnLayout() {
	persistColumnLayout();
	applyColumnLayoutToPage();
	render();
	renderColumnPanel();
}

function restoreDefaultColumns() {
	state.columnLayout = {
		order: state.availableColumns.map((column) => column.key),
		hidden: [],
		pinned: [],
		widths: {},
	};
	persistColumnLayout();
	renderColumnPanel();
	resetPaging("Restoring the default column layout…");
}

async function showSourceSetup() {
	closeColumnsPanel();
	closeFilterPanel();
	elements.chartLayer.replaceChildren();
	elements.sourceSetup.hidden = false;
	renderWorksheetName();
	if (state.sources.length || state.databases.length) {
		renderSourceSelectors();
		return;
	}
	elements.sourceSetupStatus.textContent = "Loading accessible Snowflake sources…";
	try {
		const databaseResponse = await fetch("/api/v1/databases");
		if (databaseResponse.ok) {
			state.databases = (await databaseResponse.json()).databases || [];
			await loadDatabaseSources(state.databases[0]);
		} else {
			const response = await fetch("/api/v1/sources");
			if (!response.ok) throw new Error((await response.json()).error || "Could not load sources");
			state.sources = (await response.json()).sources || [];
		}
		renderSourceSelectors();
	} catch (error) {
		elements.sourceSetupStatus.textContent = error.message;
		showToast(error.message);
	}
}

async function loadDatabaseSources(database) {
	if (!database || state.sources.some((source) => source.database === database)) return;
	elements.sourceSetupStatus.textContent = `Loading tables in ${database}…`;
	const response = await fetch(`/api/v1/sources?${new URLSearchParams({ database })}`);
	if (!response.ok) throw new Error((await response.json()).error || "Could not load sources");
	state.sources = state.sources.concat((await response.json()).sources || []);
}

function renderSourceSelectors() {
	const databases = state.databases.length ? state.databases : [...new Set(state.sources.map((source) => source.database))];
	fillSourceSelect(elements.sourceDatabase, databases);
	renderSourceSchemas();
}

function renderSourceSchemas() {
	const schemas = [...new Set(state.sources.filter((source) => source.database === elements.sourceDatabase.value).map((source) => source.schema))];
	fillSourceSelect(elements.sourceSchema, schemas);
	renderSourceTables();
}

function renderSourceTables() {
	const sources = state.sources.filter((source) => source.database === elements.sourceDatabase.value && source.schema === elements.sourceSchema.value);
	elements.sourceTableSelect.replaceChildren();
	sources.forEach((source) => {
		const option = document.createElement("option");
		option.value = source.identifier;
		option.textContent = `${source.table} · ${source.type || "TABLE"}`;
		elements.sourceTableSelect.append(option);
	});
	loadSetupColumns();
}

function fillSourceSelect(select, values) {
	const previous = select.value;
	select.replaceChildren();
	values.forEach((value) => {
		const option = document.createElement("option");
		option.value = value;
		option.textContent = value;
		select.append(option);
	});
	if (values.includes(previous)) select.value = previous;
}

async function loadSetupColumns() {
	const source = elements.sourceTableSelect.value;
	state.setupColumnsController?.abort();
	const controller = new AbortController();
	state.setupColumnsController = controller;
	state.setupColumns = [];
	state.setupSelectedColumns = new Set();
	elements.openWorksheet.disabled = true;
	elements.sourceColumnList.innerHTML = '<div class="source-column-empty">Discovering columns…</div>';
	if (!source) {
		elements.sourceSetupStatus.textContent = "No accessible tables or views found";
		return;
	}
	try {
		const response = await fetch(`/api/v1/source-columns?${new URLSearchParams({ source })}`, { signal: controller.signal });
		if (!response.ok) throw new Error((await response.json()).error || "Could not discover columns");
		if (controller.signal.aborted || source !== elements.sourceTableSelect.value) return;
		state.setupColumns = (await response.json()).columns || [];
		state.setupSelectedColumns = new Set(state.setupColumns.map((column) => column.key));
		renderSetupColumns();
		elements.sourceSetupStatus.textContent = "Ready to query Snowflake";
	} catch (error) {
		if (error.name !== "AbortError" && source === elements.sourceTableSelect.value) {
			elements.sourceSetupStatus.textContent = error.message;
			renderSetupColumns();
		}
	} finally {
		if (state.setupColumnsController === controller) state.setupColumnsController = null;
	}
}

function renderSetupColumns() {
	const query = elements.sourceColumnSearch.value.trim().toLowerCase();
	elements.sourceColumnList.replaceChildren();
	state.setupColumns.forEach((column) => {
		if (query && !`${column.label} ${column.key} ${column.type}`.toLowerCase().includes(query)) return;
		const label = document.createElement("label");
		label.className = "source-column-option";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.checked = state.setupSelectedColumns.has(column.key);
		checkbox.addEventListener("change", () => {
			if (checkbox.checked) state.setupSelectedColumns.add(column.key);
			else state.setupSelectedColumns.delete(column.key);
			renderSetupColumnSummary();
		});
		const name = document.createElement("strong");
		name.textContent = column.label;
		const type = document.createElement("span");
		type.textContent = column.type;
		label.append(checkbox, name, type);
		elements.sourceColumnList.append(label);
	});
	if (!elements.sourceColumnList.children.length) {
		const empty = document.createElement("div");
		empty.className = "source-column-empty";
		empty.textContent = state.setupColumns.length ? "No matching columns" : "No columns available";
		elements.sourceColumnList.append(empty);
	}
	renderSetupColumnSummary();
}

function renderSetupColumnSummary() {
	const selected = state.setupSelectedColumns.size;
	elements.sourceColumnsSummary.textContent = `${number.format(selected)} of ${number.format(state.setupColumns.length)} selected`;
	elements.openWorksheet.disabled = selected === 0;
	elements.toggleSourceColumns.textContent = selected ? "Clear all" : "Select all";
}

function openSelectedSource() {
	if (!elements.sourceTableSelect.value || state.setupSelectedColumns.size === 0) return;
	invalidateAsyncRequests();
	state.source = elements.sourceTableSelect.value;
	state.columnLayout = {
		order: state.setupColumns.map((column) => column.key),
		hidden: state.setupColumns.filter((column) => !state.setupSelectedColumns.has(column.key)).map((column) => column.key),
		pinned: [], widths: {},
	};
	state.layoutReady = true;
	state.sort = "";
	state.exactCount = null;
	state.countState = "idle";
	state.pageCache = new Map();
	state.pageSegments = [];
	state.pageRowNumbers = [];
	state.querySession = null;
	state.grouping = { dimensions: [], measures: [] };
	state.groupResult = null;
	state.groupCollapsed = new Set();
	state.pivot = { rows: [], columns: [], measures: [] };
	state.pivotResult = null;
	state.pivotCollapsed = new Set();
	state.formulas = {};
	state.values = {};
	state.formats = {};
	state.calculatedColumns = [];
	state.calculatedColumnCache.clear();
	state.editUndo = [];
	state.editRedo = [];
	state.formulaEditing = false;
	const table = activeConnectedTable();
	const selectedSource = state.sources.find((candidate) => candidate.identifier === state.source);
	if (!table.source || /^Connected table \d+$/.test(table.name)) table.name = selectedSource?.table || state.source.split(".").at(-1) || table.name;
	table.source = state.source;
	table.columnLayout = state.columnLayout;
	table.formulas = state.formulas;
	table.values = state.values;
	table.formats = state.formats;
	table.calculatedColumns = state.calculatedColumns;
	persistWorkbook();
	elements.sourceSetup.hidden = true;
	loadPage("", { pageIndex: 1, history: newCursorHistory(), message: "Opening worksheet in Snowflake…" });
}

function buildRow(rowData, rowIndex, window) {
	const columns = state.page.columns;
  const row = document.createElement("tr");
	row.setAttribute("aria-rowindex", String(rowIndex + 2));
  const numberCell = document.createElement("td");
  numberCell.className = "row-number";
	numberCell.setAttribute("aria-colindex", "1");
	numberCell.dataset.rowHeader = rowIndex;
	numberCell.textContent = number.format(globalRowNumber(rowIndex));
	numberCell.title = `Select row ${numberCell.textContent}`;
  row.append(numberCell);
  const pinnedOffsets = columnPinnedOffsets(columns);
  const createCell = (columnIndex) => {
	const column = columns[columnIndex];
    const cell = document.createElement("td");
    cell.dataset.row = rowIndex;
    cell.dataset.column = columnIndex;
	cell.setAttribute("aria-colindex", String(columnIndex + 2));
    cell.classList.add(column.type);
    cell.style.width = `${column.width}px`;
	cell.style.minWidth = `${column.width}px`;
	cell.style.maxWidth = `${column.width}px`;
	cell.dataset.columnKey = column.key;
	applyPinnedCellStyle(cell, column, pinnedOffsets);
	const formula = formulaForCell(rowIndex, columnIndex);
	const overlay = valueForCell(rowIndex, columnIndex);
	if (formula) {
		cell.classList.add("formula-cell");
		cell.title = formula.expression;
	} else if (overlay.found) {
		cell.classList.add("overlay-cell");
		cell.title = "Worksheet value overlay · Snowflake source unchanged";
	}
	const cellFormat = formatForCell(rowIndex, columnIndex);
	setCellContent(cell, getCellValue(rowIndex, columnIndex), column.type, column.format, cellFormat);
	return cell;
	};
	appendVirtualizedColumns(row, window, "td", createCell);
	const addColumnSpacer = document.createElement("td");
	addColumnSpacer.className = "calculated-add-cell";
	row.append(addColumnSpacer);
  return row;
}

function setCellContent(cell, value, type, format = "", cellFormat = null) {
	if (cellFormat?.alignment) cell.classList.add(`cell-align-${cellFormat.alignment}`);
	const numberFormat = cellFormat?.numberFormat || (format === "plain" ? "text" : type);
	if (value === null || value === undefined || value === "") cell.textContent = "";
	else if (typeof value === "string" && value.startsWith("#")) cell.textContent = value;
	else if (numberFormat === "text") cell.textContent = String(value);
	else if (cellFormat?.numberFormat === "date") cell.textContent = formatDateValue(value) || String(value);
	else if (["currency", "number", "percent"].includes(numberFormat) && Number.isFinite(Number(value))) cell.textContent = formatNumericValue(Number(value), numberFormat, cellFormat?.decimals);
  else if (!cellFormat?.numberFormat && type === "status") {
    const badge = document.createElement("span");
    badge.className = `status-value ${String(value).toLowerCase().replace(" ", "-")}`;
    badge.textContent = value;
    cell.append(badge);
  } else cell.textContent = value;
}

function formatNumericValue(value, kind, decimals) {
	const options = {};
	if (kind === "currency") Object.assign(options, { style: "currency", currency: "USD" });
	if (kind === "percent") options.style = "percent";
	if (Number.isInteger(decimals)) Object.assign(options, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
	else if (kind === "percent") options.minimumFractionDigits = 1;
	return new Intl.NumberFormat("en-US", options).format(value);
}

function formatDateValue(value) {
	const text = String(value).trim();
	let date;
	if (/^\d{8}$/.test(text)) date = new Date(Date.UTC(Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8))));
	else if (/^\d{4}-\d{2}-\d{2}/.test(text)) date = new Date(`${text.slice(0, 10)}T00:00:00Z`);
	else date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "";
	return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(date);
}

function formulaCellKey(row, column) {
	return `${rowIdentity(row)}\u001f${state.page.columns[column].key}`;
}

function formulaForCell(row, column) {
	const key = formulaCellKey(row, column);
	let formula = state.formulas[key];
	if (!formula) {
		const priorOffsetKey = `${rawRowIdentity(row)}\u001f${state.page.columns[column].key}`;
		const globalRow = globalRowNumber(row);
		const legacyKey = `${globalRow}\u001f${state.page.columns[column].key}`;
		formula = state.formulas[priorOffsetKey] || state.formulas[legacyKey];
		if (formula) {
			delete state.formulas[priorOffsetKey];
			delete state.formulas[legacyKey];
			state.formulas[key] = formula;
		}
	}
	if (typeof formula === "string") {
		formula = createFormulaRecord(formula);
		state.formulas[key] = formula;
	}
	return formula || null;
}

function valueForCell(row, column) {
	const key = formulaCellKey(row, column);
	if (Object.prototype.hasOwnProperty.call(state.values, key)) return { found: true, value: state.values[key] };
	const priorOffsetKey = `${rawRowIdentity(row)}\u001f${state.page.columns[column].key}`;
	const globalRow = globalRowNumber(row);
	const legacyKey = `${globalRow}\u001f${state.page.columns[column].key}`;
	const priorKey = Object.prototype.hasOwnProperty.call(state.values, priorOffsetKey) ? priorOffsetKey : legacyKey;
	if (Object.prototype.hasOwnProperty.call(state.values, priorKey)) {
		const value = state.values[priorKey];
		delete state.values[priorOffsetKey];
		delete state.values[legacyKey];
		state.values[key] = value;
		return { found: true, value };
	}
	return { found: false, value: undefined };
}

function formatForCell(row, column) {
	const key = formulaCellKey(row, column);
	if (Object.prototype.hasOwnProperty.call(state.formats, key)) return normalizeCellFormat(state.formats[key]);
	const priorOffsetKey = `${rawRowIdentity(row)}\u001f${state.page.columns[column].key}`;
	const legacyKey = `${globalRowNumber(row)}\u001f${state.page.columns[column].key}`;
	const priorKey = Object.prototype.hasOwnProperty.call(state.formats, priorOffsetKey) ? priorOffsetKey : legacyKey;
	if (!Object.prototype.hasOwnProperty.call(state.formats, priorKey)) return null;
	const format = normalizeCellFormat(state.formats[priorKey]);
	delete state.formats[priorOffsetKey];
	delete state.formats[legacyKey];
	if (format) state.formats[key] = format;
	return format;
}

function overlayForCell(row, column) {
	const formula = formulaForCell(row, column);
	if (formula) return { kind: "formula", value: formula };
	const overlay = valueForCell(row, column);
	return overlay.found ? { kind: "value", value: overlay.value } : null;
}

function getCellValue(row, column, stack = new Set()) {
	const key = formulaCellKey(row, column);
	const formula = formulaForCell(row, column);
	const overlay = valueForCell(row, column);
	if (!formula && overlay.found) return overlay.value;
	if (!formula && state.page.columns[column].calculated) {
		const columnKey = state.page.columns[column].key;
		if (Object.prototype.hasOwnProperty.call(state.page.rows[row] || {}, columnKey)) return state.page.rows[row][columnKey];
		return getCalculatedColumnValue(row, columnKey, stack);
	}
	if (!formula) return state.page.rows[row][state.page.columns[column].key];
	if (stack.size === 0 && state.formulaValueCache.has(key)) return state.formulaValueCache.get(key);
	if (stack.has(key)) return "#CYCLE!";
	stack.add(key);
	const result = evaluateFormula(formula, stack);
	stack.delete(key);
	if (stack.size === 0) state.formulaValueCache.set(key, result);
	return result;
}

function calculatedColumnDefinition(identifier) {
	return state.calculatedColumns.find((column) => column.key === identifier || column.id === identifier);
}

function compiledCalculatedColumn(column) {
	const cacheKey = `${column.id}\u001f${column.name}\u001f${column.expression}`;
	let compiled = state.calculatedColumnCache.get(cacheKey);
	if (!compiled) {
		compiled = column.compiledExpression && column.references
			? { expression: column.expression, transformed: column.compiledExpression, references: column.references }
			: compileCalculatedExpression(column.expression, state.availableColumns);
		state.calculatedColumnCache.set(cacheKey, compiled);
	}
	return compiled;
}

function getCalculatedColumnValue(row, columnKey, stack = new Set()) {
	const definition = calculatedColumnDefinition(columnKey);
	if (!definition) return "#REF!";
	const key = `${rowIdentity(row)}\u001f${columnKey}`;
	if (stack.size === 0 && state.formulaValueCache.has(key)) return state.formulaValueCache.get(key);
	if (stack.has(key)) return "#CYCLE!";
	stack.add(key);
	let result;
	try {
		result = evaluateCalculatedExpression(compiledCalculatedColumn(definition), (dependencyKey) => {
			let value;
			if (isCalculatedColumnKey(dependencyKey)) value = getCalculatedColumnValue(row, dependencyKey, stack);
			else value = state.page.rows[row]?.[dependencyKey];
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			return value;
		});
	} catch (error) {
		result = error.message?.startsWith("#") ? error.message : "#FORMULA!";
	}
	stack.delete(key);
	if (stack.size === 0) state.formulaValueCache.set(key, result);
	return result;
}

function rowIdentity(row) {
	const identity = rawRowIdentity(row);
	if (!identity.startsWith("offset:") && !identity.startsWith("position:")) return identity;
	return `view:${editScopeHash()}\u001e${identity}`;
}

function rawRowIdentity(row) {
	return state.page.rowIds?.[row] || `position:${globalRowNumber(row)}`;
}

function editScopeHash() {
	const query = createQuerySnapshot();
	delete query.pageSize;
	let hash = 2166136261;
	for (const character of JSON.stringify(query)) {
		hash ^= character.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

function normalizeReference(reference) {
	return reference.replaceAll("$", "").toUpperCase();
}

function createFormulaRecord(expression) {
	const bindings = {};
	const ranges = {};
	let tokens;
	try {
		tokens = tokenizeFormula(expression.startsWith("=") ? expression.slice(1) : expression);
	} catch {
		return { expression, bindings, ranges };
	}
	for (let index = 0; index < tokens.length; index += 1) {
		if (tokens[index].type !== "cell") continue;
		const reference = normalizeReference(tokens[index].value);
		try {
			const coordinates = localFormulaCoordinates(reference);
			bindings[reference] = { rowId: rowIdentity(coordinates.row), columnKey: state.page.columns[coordinates.column].key };
		} catch { /* evaluator will return #REF! */ }
		if (tokens[index + 1]?.value !== ":" || tokens[index + 2]?.type !== "cell") continue;
		const endReference = normalizeReference(tokens[index + 2].value);
		try {
			const start = localFormulaCoordinates(reference);
			const end = localFormulaCoordinates(endReference);
			const cells = [];
			for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row += 1) {
				for (let column = Math.min(start.column, end.column); column <= Math.max(start.column, end.column); column += 1) {
					cells.push({ rowId: rowIdentity(row), columnKey: state.page.columns[column].key });
				}
			}
			ranges[`${reference}:${endReference}`] = cells;
		} catch { /* evaluator will return #REF! */ }
	}
	return { expression, bindings, ranges };
}

function evaluateFormula(formula, stack = new Set()) {
	return evaluateFormulaExpression(formula.expression, {
		reference: (reference) => resolveFormulaReference(reference, stack, formula),
		range: (start, end) => resolveFormulaRange(start, end, stack, formula),
	});
}

function localFormulaCoordinates(reference) {
	const parsed = parseCellReference(reference);
	const row = state.pageRowNumbers.indexOf(parsed.globalRow);
	if (row < 0 || parsed.column < 0 || parsed.column >= state.page.columns.length) throw new Error("#REF!");
	return { row, column: parsed.column };
}

function coordinatesForBinding(binding) {
	const row = state.page.rows.findIndex((_, index) => rowIdentity(index) === binding.rowId);
	const column = state.page.columns.findIndex((candidate) => candidate.key === binding.columnKey);
	if (row < 0 || column < 0) throw new Error("#REF!");
	return { row, column };
}

function resolveFormulaReference(reference, stack, formula) {
	const normalized = normalizeReference(reference);
	const coordinates = formula.bindings?.[normalized] ? coordinatesForBinding(formula.bindings[normalized]) : localFormulaCoordinates(reference);
	const value = getCellValue(coordinates.row, coordinates.column, stack);
	if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
	return value;
}

function resolveFormulaRange(startReference, endReference, stack, formula) {
	const rangeKey = `${normalizeReference(startReference)}:${normalizeReference(endReference)}`;
	const boundCells = formula.ranges?.[rangeKey];
	const values = [];
	if (boundCells) {
		for (const binding of boundCells) {
			const { row, column } = coordinatesForBinding(binding);
			const value = getCellValue(row, column, stack);
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			values.push(value);
		}
		return values;
	}
	const start = localFormulaCoordinates(startReference);
	const end = localFormulaCoordinates(endReference);
	for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row += 1) {
		for (let column = Math.min(start.column, end.column); column <= Math.max(start.column, end.column); column += 1) {
			const value = getCellValue(row, column, stack);
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			values.push(value);
		}
	}
	return values;
}

function activeFormulaTarget() {
	return { row: clampRow(state.selection.focusRow), column: clampColumn(state.selection.focusColumn) };
}

function commitFormulaInput() {
	if (!state.page?.rows.length) return;
	const { row, column } = activeFormulaTarget();
	const key = formulaCellKey(row, column);
	const next = elements.formula.value.trim();
	const previous = overlayForCell(row, column);
	state.formulaEditing = false;
	let nextOverlay = null;
	try {
		nextOverlay = overlayFromInput(next, state.page.columns[column], true);
	} catch (error) {
		showToast(error.message);
		renderSelection(false);
		return;
	}
	if (sameOverlay(previous, nextOverlay)) return;
	commitEditAction("Cell edit", [{ key, previous, next: nextOverlay }]);
	persistWorkbook();
	render();
}

function overlayFromInput(input, column, blankAsValue = true) {
	const text = String(input ?? "");
	if (text.startsWith("=")) {
		const diagnostic = formulaDiagnostic(text, "cell");
		if (diagnostic.state !== "ready") throw new Error(diagnostic.message);
		tokenizeFormula(text.slice(1));
		const validation = evaluateFormulaExpression(text, { reference: () => 0, range: () => [0] });
		if (validation === "#FORMULA!" || validation === "#NAME?") throw new Error(`Invalid or unsupported formula: ${validation}`);
		return { kind: "formula", value: createFormulaRecord(text) };
	}
	if (!blankAsValue && text === "") return null;
	if (text === "") return { kind: "value", value: "" };
	if (["number", "currency"].includes(column.type)) {
		const numeric = Number(text.replaceAll(",", "").replace(/^\$/, "").trim());
		if (!Number.isFinite(numeric)) throw new Error(`${column.label} requires a numeric value`);
		return { kind: "value", value: numeric };
	}
	if (column.type === "percent") {
		const percentText = text.replaceAll(",", "").trim();
		const numeric = Number(percentText.replace(/%$/, ""));
		if (!Number.isFinite(numeric)) throw new Error(`${column.label} requires a percentage value`);
		return { kind: "value", value: percentText.endsWith("%") ? numeric / 100 : numeric };
	}
	return { kind: "value", value: text };
}

function applyOverlay(key, overlay) {
	delete state.formulas[key];
	delete state.values[key];
	if (overlay?.kind === "formula") state.formulas[key] = overlay.value;
	if (overlay?.kind === "value") state.values[key] = overlay.value;
}

function sameOverlay(left, right) {
	return JSON.stringify(left) === JSON.stringify(right);
}

function commitEditAction(label, changes, domain = "content") {
	const effective = changes.filter((change) => !sameOverlay(change.previous, change.next));
	if (!effective.length) return false;
	if (domain === "format") applyFormatChanges(state.formats, effective, "next");
	else for (const change of effective) applyOverlay(change.key, change.next);
	state.editUndo.push({ label, domain, changes: effective });
	if (state.editUndo.length > 100) state.editUndo.shift();
	state.editRedo = [];
	state.formulaValueCache.clear();
	return true;
}

function applyEditAction(action, property) {
	if (action.domain === "format") applyFormatChanges(state.formats, action.changes, property);
	else applyOverlayChanges(state.formulas, state.values, action.changes, property);
	state.formulaValueCache.clear();
}

function undoEdit() {
	const action = state.editUndo.pop();
	if (!action) {
		showToast("Nothing to undo");
		return;
	}
	applyEditAction(action, "previous");
	state.editRedo.push(action);
	persistWorkbook();
	render();
	showToast(`${action.label} undone`);
}

function redoEdit() {
	const action = state.editRedo.pop();
	if (!action) {
		showToast("Nothing to redo");
		return;
	}
	applyEditAction(action, "next");
	state.editUndo.push(action);
	persistWorkbook();
	render();
	showToast(`${action.label} restored`);
}

function clearSelectionOverlays(label = "Clear range") {
	if (!state.page?.rows.length) return;
	const bounds = selectionBounds();
	const cellCount = (bounds.endRow - bounds.startRow + 1) * (bounds.endColumn - bounds.startColumn + 1);
	if (cellCount > 10000) {
		showToast("Range edits are limited to 10,000 cells at a time");
		return false;
	}
	const changes = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const previous = overlayForCell(row, column);
			changes.push({ key: formulaCellKey(row, column), previous, next: { kind: "value", value: "" } });
		}
	}
	if (!commitEditAction(label, changes)) {
		showToast("The selected cells are already blank");
		return false;
	}
	persistWorkbook();
	render();
	showToast(`${number.format(changes.length)} cells cleared`);
	return true;
}

function focusFormulaBar(startWithEquals = false) {
	if (!state.page?.rows.length) return;
	if (startWithEquals) elements.formula.value = "=";
	state.formulaEditing = true;
	elements.formula.focus();
	if (!startWithEquals) elements.formula.select();
	else elements.formula.setSelectionRange(1, 1);
}

function selectCell(row, column, options = {}) {
	if (!state.page?.rows.length) return;
	row = clampRow(row);
	column = clampColumn(column);
	if (options.extend) {
		state.selection.mode = "cells";
		state.selection.focusRow = row;
		state.selection.focusColumn = column;
	} else {
		state.selection = { mode: "cells", anchorRow: row, anchorColumn: column, focusRow: row, focusColumn: column };
	}
	renderSelection(options.scroll !== false);
	if (options.focus !== false) elements.grid.focus({ preventScroll: true });
}

function extendCellSelection(row, column, scroll = true) {
	state.selection.mode = "cells";
	state.selection.focusRow = clampRow(row);
	state.selection.focusColumn = clampColumn(column);
	renderSelection(scroll);
}

function selectRow(row, extend = false) {
	row = clampRow(row);
	const anchorRow = extend ? state.selection.anchorRow : row;
	state.selection = { mode: "rows", anchorRow, anchorColumn: 0, focusRow: row, focusColumn: Math.max(0, state.page.columns.length - 1) };
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

function selectColumn(column, extend = false) {
	column = clampColumn(column);
	const anchorColumn = extend ? state.selection.anchorColumn : column;
	state.selection = { mode: "columns", anchorRow: 0, anchorColumn, focusRow: Math.max(0, state.page.rows.length - 1), focusColumn: column };
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

function selectAllCells() {
	if (!state.page?.rows.length || !state.page.columns.length) return;
	state.selection = {
		mode: "all", anchorRow: 0, anchorColumn: 0,
		focusRow: state.page.rows.length - 1, focusColumn: state.page.columns.length - 1,
	};
	renderSelection(false);
	elements.grid.focus({ preventScroll: true });
}

function clampRow(row) {
	return Math.max(0, Math.min(row, Math.max(0, state.page.rows.length - 1)));
}

function clampColumn(column) {
	return Math.max(0, Math.min(column, Math.max(0, state.page.columns.length - 1)));
}

function selectionBounds() {
	const selection = state.selection;
	let startRow = Math.min(selection.anchorRow, selection.focusRow);
	let endRow = Math.max(selection.anchorRow, selection.focusRow);
	let startColumn = Math.min(selection.anchorColumn, selection.focusColumn);
	let endColumn = Math.max(selection.anchorColumn, selection.focusColumn);
	if (selection.mode === "rows" || selection.mode === "all") {
		startColumn = 0;
		endColumn = state.page.columns.length - 1;
	}
	if (selection.mode === "columns" || selection.mode === "all") {
		startRow = 0;
		endRow = state.page.rows.length - 1;
	}
	return { startRow: clampRow(startRow), endRow: clampRow(endRow), startColumn: clampColumn(startColumn), endColumn: clampColumn(endColumn) };
}

function scrollColumnIntoView(columnIndex) {
	const column = state.page.columns[columnIndex];
	if (!column || column.pinned) return false;
	const pinnedWidth = state.page.columns.filter((candidate) => candidate.pinned).reduce((total, candidate) => total + candidate.width, 0);
	const availableWidth = Math.max(1, elements.grid.clientWidth - gridReservedWidth - pinnedWidth);
	let offset = 0;
	for (let index = 0; index < columnIndex; index += 1) {
		if (!state.page.columns[index].pinned) offset += state.page.columns[index].width;
	}
	const columnEnd = offset + column.width;
	let nextScrollLeft = elements.grid.scrollLeft;
	if (offset < nextScrollLeft) nextScrollLeft = offset;
	else if (columnEnd > nextScrollLeft + availableWidth) nextScrollLeft = columnEnd - availableWidth;
	if (Math.abs(nextScrollLeft - elements.grid.scrollLeft) < 1) return false;
	elements.grid.scrollLeft = Math.max(0, nextScrollLeft);
	renderVirtualRows(true);
	return true;
}

function renderSelection(scroll = false, options = {}) {
	if (!state.page?.rows.length || !state.page.columns.length) {
		elements.selectionSummary.textContent = "No cells selected";
		return;
	}
	state.selection.anchorRow = clampRow(state.selection.anchorRow);
	state.selection.focusRow = clampRow(state.selection.focusRow);
	state.selection.anchorColumn = clampColumn(state.selection.anchorColumn);
	state.selection.focusColumn = clampColumn(state.selection.focusColumn);
	if (scroll && (state.selection.focusRow < state.virtualWindow.start || state.selection.focusRow >= state.virtualWindow.end)) {
		elements.grid.scrollTop = Math.max(0, virtualHeaderHeight + (state.selection.focusRow * virtualRowHeight) - (elements.grid.clientHeight / 2));
		state.lastGridScrollTop = elements.grid.scrollTop;
		renderVirtualRows(true);
	}
	if (scroll && !state.virtualColumnWindow.renderedIndices.includes(state.selection.focusColumn)) scrollColumnIntoView(state.selection.focusColumn);
	document.querySelectorAll("#dataGrid .fill-handle").forEach((element) => element.remove());
	document.querySelectorAll("#dataGrid .range-selected, #dataGrid .active-cell, #dataGrid .range-top, #dataGrid .range-bottom, #dataGrid .range-left, #dataGrid .range-right, #dataGrid .range-fill-corner, #dataGrid .fill-preview, #dataGrid .header-selected")
		.forEach((element) => element.classList.remove("range-selected", "active-cell", "range-top", "range-bottom", "range-left", "range-right", "range-fill-corner", "fill-preview", "header-selected"));
	const bounds = selectionBounds();
	const renderedStart = Math.max(bounds.startRow, state.virtualWindow.start);
	const renderedEnd = Math.min(bounds.endRow, Math.max(state.virtualWindow.start - 1, state.virtualWindow.end - 1));
	const renderedColumns = state.virtualColumnWindow.renderedIndices.filter((column) => column >= bounds.startColumn && column <= bounds.endColumn);
	for (let row = renderedStart; row <= renderedEnd; row += 1) {
		for (const column of renderedColumns) {
			const cell = elements.body.querySelector(`td[data-row="${row}"][data-column="${column}"]`);
			if (!cell) continue;
			cell.classList.add("range-selected");
			if (row === bounds.startRow) cell.classList.add("range-top");
			if (row === bounds.endRow) cell.classList.add("range-bottom");
			if (column === bounds.startColumn) cell.classList.add("range-left");
			if (column === bounds.endColumn) cell.classList.add("range-right");
		}
	}
	for (let row = renderedStart; row <= renderedEnd; row += 1) {
		elements.body.querySelector(`[data-row-header="${row}"]`)?.classList.add("header-selected");
	}
	for (const column of renderedColumns) {
		elements.head.querySelector(`th[data-column="${column}"]`)?.classList.add("header-selected");
	}
	const activeRow = clampRow(state.selection.focusRow);
	const activeColumn = clampColumn(state.selection.focusColumn);
	const activeCell = elements.body.querySelector(`td[data-row="${activeRow}"][data-column="${activeColumn}"]`);
	activeCell?.classList.add("active-cell");
	if (state.selection.mode === "cells") {
		const cornerCell = elements.body.querySelector(`td[data-row="${bounds.endRow}"][data-column="${bounds.endColumn}"]`);
		if (cornerCell) {
			cornerCell.classList.add("range-fill-corner");
			const handle = document.createElement("span");
			handle.className = "fill-handle";
			handle.title = "Drag to fill selection";
			handle.setAttribute("role", "button");
			handle.setAttribute("aria-label", "Drag to fill selection");
			cornerCell.append(handle);
		}
	}
	if (scroll) activeCell?.scrollIntoView({ block: "nearest", inline: "nearest" });
	renderFormattingToolbar(bounds);
	if (options.updateInspector === false) return;
	const formula = formulaForCell(activeRow, activeColumn);
	const value = getCellValue(activeRow, activeColumn);
	elements.reference.value = currentSelectionReference();
	elements.formula.value = formula?.expression || (value === null || value === undefined ? "" : String(value));
	elements.formula.classList.toggle("has-formula", Boolean(formula));
	state.formulaEditing = false;
	renderSelectionSummary(bounds);
}

function renderSelectionSummary(bounds = selectionBounds()) {
	let count = 0;
	const numericValues = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const value = getCellValue(row, column);
			if (value !== null && value !== undefined && value !== "") count += 1;
			const type = state.page.columns[column].type;
			if (value !== null && value !== undefined && value !== "" && ["number", "currency", "percent"].includes(type)) {
				const numeric = typeof value === "number" ? value : Number(value);
				if (Number.isFinite(numeric)) numericValues.push(numeric);
			}
		}
	}
	const parts = [`Count ${number.format(count)}`];
	if (numericValues.length) {
		const sum = numericValues.reduce((total, value) => total + value, 0);
		parts.push(`Sum ${formatSummaryNumber(sum)}`);
		parts.push(`Average ${formatSummaryNumber(sum / numericValues.length)}`);
		parts.push(`Min ${formatSummaryNumber(Math.min(...numericValues))}`);
		parts.push(`Max ${formatSummaryNumber(Math.max(...numericValues))}`);
	}
	elements.selectionSummary.textContent = parts.join("  ·  ");
}

function selectedCellCount(bounds = selectionBounds()) {
	return (bounds.endRow - bounds.startRow + 1) * (bounds.endColumn - bounds.startColumn + 1);
}

function setFormattingControlsDisabled(disabled) {
	elements.numberFormat.disabled = disabled;
	elements.decreaseDecimals.disabled = disabled;
	elements.increaseDecimals.disabled = disabled;
	elements.clearFormatting.disabled = disabled;
	for (const button of elements.alignmentButtons) button.disabled = disabled;
}

function renderFormattingToolbar(bounds = selectionBounds()) {
	const cells = selectedCellCount(bounds);
	if (cells > 10000) {
		setFormattingControlsDisabled(true);
		elements.numberFormat.value = "mixed";
		elements.formattingStatus.textContent = "Selection exceeds the 10,000-cell format limit";
		for (const button of elements.alignmentButtons) button.classList.remove("active");
		return;
	}
	setFormattingControlsDisabled(false);
	const formats = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) formats.push(formatForCell(row, column));
	}
	const numberFormat = commonFormatValue(formats, "numberFormat", "automatic");
	const alignment = commonFormatValue(formats, "alignment", "default");
	const decimals = commonFormatValue(formats, "decimals", "default");
	elements.numberFormat.value = numberFormat;
	for (const button of elements.alignmentButtons) button.classList.toggle("active", button.dataset.alignment === alignment);
	const explicitlyFormatted = formats.filter(Boolean).length;
	if (!explicitlyFormatted) elements.formattingStatus.textContent = "Source defaults";
	else if ([numberFormat, alignment, decimals].includes("mixed")) elements.formattingStatus.textContent = "Mixed formatting";
	else {
		const parts = [numberFormat === "automatic" ? "Automatic" : numberFormat[0].toUpperCase() + numberFormat.slice(1)];
		if (decimals !== "default") parts.push(`${decimals} decimal${decimals === 1 ? "" : "s"}`);
		if (alignment !== "default") parts.push(`${alignment} aligned`);
		elements.formattingStatus.textContent = parts.join(" · ");
	}
}

function applySelectionFormat(patch, label = "Format range") {
	if (state.groupResult || state.pivotResult || !state.page?.rows.length) return false;
	const bounds = selectionBounds();
	const cells = selectedCellCount(bounds);
	if (cells > 10000) {
		showToast("Formatting is limited to 10,000 cells at a time");
		return false;
	}
	const changes = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const previous = formatForCell(row, column);
			changes.push({ key: formulaCellKey(row, column), previous, next: mergeCellFormat(previous, patch) });
		}
	}
	if (!commitEditAction(label, changes, "format")) {
		showToast("Formatting is already applied");
		return false;
	}
	persistWorkbook();
	render();
	showToast(`${number.format(changes.length)} cells formatted`);
	return true;
}

function clearSelectionFormatting() {
	if (state.groupResult || state.pivotResult || !state.page?.rows.length) return;
	const bounds = selectionBounds();
	if (selectedCellCount(bounds) > 10000) {
		showToast("Formatting is limited to 10,000 cells at a time");
		return;
	}
	const changes = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const previous = formatForCell(row, column);
			changes.push({ key: formulaCellKey(row, column), previous, next: null });
		}
	}
	if (!commitEditAction("Clear formatting", changes, "format")) {
		showToast("The selection already uses source defaults");
		return;
	}
	persistWorkbook();
	render();
	showToast(`${number.format(changes.length)} cells restored to source defaults`);
}

function defaultDecimalsForActiveCell() {
	const { row, column } = activeFormulaTarget();
	const format = formatForCell(row, column);
	if (Number.isInteger(format?.decimals)) return format.decimals;
	const kind = format?.numberFormat || state.page.columns[column]?.type;
	if (kind === "currency") return 2;
	if (kind === "percent") return 1;
	return 0;
}

function adjustSelectionDecimals(delta) {
	const next = Math.max(0, Math.min(6, defaultDecimalsForActiveCell() + delta));
	applySelectionFormat({ decimals: next }, delta > 0 ? "Increase decimals" : "Decrease decimals");
}

function formatSummaryNumber(value) {
	return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
}

async function copySelection() {
	if (!state.page?.rows.length) return;
	const { text, cells } = selectionTSV();
	try {
		await navigator.clipboard.writeText(text);
		showToast(`${number.format(cells)} cells copied`);
	} catch {
		showToast("Clipboard access was unavailable");
	}
}

function selectionTSV() {
	const bounds = selectionBounds();
	const lines = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		const values = [];
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			values.push(formatTSVValue(getCellValue(row, column)));
		}
		lines.push(values.join("\t"));
	}
	return {
		text: lines.join("\r\n"),
		cells: (bounds.endRow - bounds.startRow + 1) * (bounds.endColumn - bounds.startColumn + 1),
	};
}

const gridRangeClipboardType = "application/x-gridline-range+json";

function selectionClipboardPayload() {
	const bounds = selectionBounds();
	const matrix = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		const values = [];
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const overlay = overlayForCell(row, column);
			if (overlay?.kind === "formula") values.push({ formula: overlay.value.expression });
			else values.push({ value: getCellValue(row, column) });
		}
		matrix.push(values);
	}
	return { version: 1, startGlobalRow: globalRowNumber(bounds.startRow), startColumn: bounds.startColumn, matrix };
}

function preparePaste(text, encodedPayload = "") {
	const target = activeFormulaTarget();
	let payload = null;
	if (encodedPayload) {
		try {
			const parsed = JSON.parse(encodedPayload);
			if (parsed?.version === 1 && Array.isArray(parsed.matrix)) payload = parsed;
		} catch { /* fall back to plain text */ }
	}
	const matrix = payload?.matrix || parseTabularText(text).map((row) => row.map((value) => ({ value })));
	const dimensions = validateMatrix(matrix, target.row, target.column, state.page.rows.length, state.page.columns.length);
	const changes = [];
	const preview = [];
	for (let rowOffset = 0; rowOffset < matrix.length; rowOffset += 1) {
		const previewRow = [];
		for (let columnOffset = 0; columnOffset < matrix[rowOffset].length; columnOffset += 1) {
			const row = target.row + rowOffset;
			const column = target.column + columnOffset;
			const source = matrix[rowOffset][columnOffset] || { value: "" };
			let input;
			if (typeof source.formula === "string") {
				const sourceGlobalRow = Number(payload.startGlobalRow) + rowOffset;
				const targetGlobalRow = globalRowNumber(row);
				input = translateFormula(source.formula, targetGlobalRow - sourceGlobalRow, column - (Number(payload.startColumn) + columnOffset));
			} else input = source.value ?? "";
			const next = typeof input === "string" && input.startsWith("=")
				? overlayFromInput(input, state.page.columns[column], true)
				: (typeof input === "number" ? { kind: "value", value: input } : overlayFromInput(String(input), state.page.columns[column], true));
			changes.push({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next });
			previewRow.push(next.kind === "formula" ? next.value.expression : String(next.value ?? ""));
		}
		preview.push(previewRow);
	}
	return { target, dimensions, changes, preview };
}

function requestPaste(text, encodedPayload = "") {
	let prepared;
	try {
		prepared = preparePaste(text, encodedPayload);
	} catch (error) {
		showToast(error.message || "The pasted range is invalid");
		return;
	}
	if (prepared.dimensions.cells === 1) {
		applyPreparedPaste(prepared);
		return;
	}
	state.pendingPaste = prepared;
	elements.pastePreviewSummary.textContent = `${number.format(prepared.dimensions.rows)} rows × ${number.format(prepared.dimensions.columns)} columns · ${number.format(prepared.dimensions.cells)} cells`;
	const start = prepared.target;
	const endRow = start.row + prepared.dimensions.rows - 1;
	const endColumn = start.column + prepared.dimensions.columns - 1;
	elements.pastePreviewRange.textContent = `${columnName(start.column)}${globalRowNumber(start.row)}:${columnName(endColumn)}${globalRowNumber(endRow)}`;
	elements.pastePreviewTable.replaceChildren();
	for (const previewRow of prepared.preview.slice(0, 8)) {
		const row = document.createElement("tr");
		for (const value of previewRow.slice(0, 6)) {
			const cell = document.createElement("td");
			cell.textContent = value;
			row.append(cell);
		}
		elements.pastePreviewTable.append(row);
	}
	elements.pastePreviewDialog.showModal();
	elements.confirmPastePreview.focus();
}

function applyPreparedPaste(prepared) {
	if (!prepared || !commitEditAction("Paste", prepared.changes)) {
		showToast("Paste made no changes");
		return;
	}
	const endRow = prepared.target.row + prepared.dimensions.rows - 1;
	const endColumn = prepared.target.column + prepared.dimensions.columns - 1;
	state.selection = { mode: "cells", anchorRow: prepared.target.row, anchorColumn: prepared.target.column, focusRow: endRow, focusColumn: endColumn };
	persistWorkbook();
	render();
	showToast(`${number.format(prepared.dimensions.cells)} cells pasted`);
}

function positiveModulo(value, divisor) {
	return ((value % divisor) + divisor) % divisor;
}

function sourceCoordinateForFill(sourceBounds, direction, row, column) {
	const height = sourceBounds.endRow - sourceBounds.startRow + 1;
	const width = sourceBounds.endColumn - sourceBounds.startColumn + 1;
	return {
		row: direction === "up" || direction === "down"
			? sourceBounds.startRow + positiveModulo(row - sourceBounds.startRow, height)
			: row,
		column: direction === "left" || direction === "right"
			? sourceBounds.startColumn + positiveModulo(column - sourceBounds.startColumn, width)
			: column,
	};
}

function seriesForFill(sourceBounds, direction, row, column, cache) {
	const cacheKey = direction === "up" || direction === "down" ? `column:${column}` : `row:${row}`;
	let descriptor = cache.get(cacheKey);
	if (descriptor === undefined) {
		const coordinates = [];
		if (direction === "up" || direction === "down") {
			for (let sourceRow = sourceBounds.startRow; sourceRow <= sourceBounds.endRow; sourceRow += 1) coordinates.push({ row: sourceRow, column });
		} else {
			for (let sourceColumn = sourceBounds.startColumn; sourceColumn <= sourceBounds.endColumn; sourceColumn += 1) coordinates.push({ row, column: sourceColumn });
		}
		descriptor = coordinates.some((coordinate) => overlayForCell(coordinate.row, coordinate.column)?.kind === "formula")
			? null
			: inferSeries(coordinates.map((coordinate) => getCellValue(coordinate.row, coordinate.column)));
		cache.set(cacheKey, descriptor || false);
	}
	const targetIndex = direction === "up" || direction === "down" ? row - sourceBounds.startRow : column - sourceBounds.startColumn;
	return projectSeries(descriptor || null, targetIndex);
}

function prepareFillChanges(plan) {
	const { sourceBounds, fillBounds, direction } = plan;
	const cellCount = (fillBounds.endRow - fillBounds.startRow + 1) * (fillBounds.endColumn - fillBounds.startColumn + 1);
	if (cellCount > 10000) throw new Error("Range edits are limited to 10,000 cells at a time");
	const changes = [];
	const seriesCache = new Map();
	for (let row = fillBounds.startRow; row <= fillBounds.endRow; row += 1) {
		for (let column = fillBounds.startColumn; column <= fillBounds.endColumn; column += 1) {
			const source = sourceCoordinateForFill(sourceBounds, direction, row, column);
			const sourceOverlay = overlayForCell(source.row, source.column);
			let next;
			if (sourceOverlay?.kind === "formula") {
				const expression = translateFormula(
					sourceOverlay.value.expression,
					globalRowNumber(row) - globalRowNumber(source.row),
					column - source.column,
				);
				next = overlayFromInput(expression, state.page.columns[column], true);
			} else {
				const series = seriesForFill(sourceBounds, direction, row, column, seriesCache);
				const value = series === null ? getCellValue(source.row, source.column) : series;
				next = overlayFromInput(value, state.page.columns[column], true);
			}
			changes.push({ key: formulaCellKey(row, column), previous: overlayForCell(row, column), next });
		}
	}
	return changes;
}

function applyFillPlan(plan, label = "Fill range") {
	let changes;
	try {
		changes = prepareFillChanges(plan);
	} catch (error) {
		showToast(error.message || "The selected range cannot be filled");
		renderSelection(false);
		return false;
	}
	if (!commitEditAction(label, changes)) {
		showToast("Fill made no changes");
		renderSelection(false);
		return false;
	}
	const bounds = plan.selectionBounds;
	state.selection = { mode: "cells", anchorRow: bounds.startRow, anchorColumn: bounds.startColumn, focusRow: bounds.endRow, focusColumn: bounds.endColumn };
	persistWorkbook();
	render();
	showToast(`${number.format(changes.length)} cells filled`);
	return true;
}

function fillSelection(direction) {
	const bounds = selectionBounds();
	let sourceBounds;
	let fillBounds;
	if (direction === "down" && bounds.endRow > bounds.startRow) {
		sourceBounds = { ...bounds, endRow: bounds.startRow };
		fillBounds = { ...bounds, startRow: bounds.startRow + 1 };
	} else if (direction === "right" && bounds.endColumn > bounds.startColumn) {
		sourceBounds = { ...bounds, endColumn: bounds.startColumn };
		fillBounds = { ...bounds, startColumn: bounds.startColumn + 1 };
	} else {
		showToast(direction === "down" ? "Select at least two rows to fill down" : "Select at least two columns to fill right");
		return;
	}
	applyFillPlan({ direction, sourceBounds, fillBounds, selectionBounds: bounds }, direction === "down" ? "Fill down" : "Fill right");
}

function renderFillPreview(plan) {
	document.querySelectorAll("#dataGrid .fill-preview").forEach((element) => element.classList.remove("fill-preview"));
	if (!plan) {
		renderSelectionSummary();
		return;
	}
	elements.body.querySelectorAll("td[data-row][data-column]").forEach((cell) => {
		const row = Number(cell.dataset.row);
		const column = Number(cell.dataset.column);
		if (row >= plan.fillBounds.startRow && row <= plan.fillBounds.endRow && column >= plan.fillBounds.startColumn && column <= plan.fillBounds.endColumn) cell.classList.add("fill-preview");
	});
	const cells = (plan.fillBounds.endRow - plan.fillBounds.startRow + 1) * (plan.fillBounds.endColumn - plan.fillBounds.startColumn + 1);
	elements.selectionSummary.textContent = `Fill ${currentRangeReference(plan.selectionBounds)}  ·  ${number.format(cells)} new cells`;
}

function currentRangeReference(bounds) {
	const start = `${columnName(bounds.startColumn)}${globalRowNumber(bounds.startRow)}`;
	const end = `${columnName(bounds.endColumn)}${globalRowNumber(bounds.endRow)}`;
	return start === end ? start : `${start}:${end}`;
}

function formatTSVValue(value) {
	if (value === null || value === undefined) return "";
	const text = String(value);
	return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function columnName(index) {
  let name = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  }
  return name;
}

function compactNumber(value) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => elements.toast.classList.remove("show"), 2400);
}

function exportCSV() {
  if (!state.page) return;
  const escape = (value) => `"${String(value).replaceAll('"', '""')}"`;
	let headers;
	let csvRows;
	let exportedRows;
	if (state.groupResult) {
		headers = state.groupResult.columns.map((column) => column.label);
		csvRows = state.groupResult.rows.map((row) => state.groupResult.columns.map((column) => escape(row[column.key] ?? "")).join(","));
		exportedRows = state.groupResult.rows.length;
	} else if (state.pivotResult) {
		headers = [...elements.head.querySelectorAll("th")].slice(1).map((cell) => cell.textContent);
		csvRows = [...elements.body.querySelectorAll("tr")].map((row) => [...row.querySelectorAll("td")].slice(1).map((cell) => escape(cell.textContent ?? "")).join(","));
		exportedRows = csvRows.length;
	} else {
		headers = state.page.columns.map((column) => column.calculated ? column.label : column.key);
		csvRows = state.page.rows.map((_, rowIndex) => state.page.columns.map((__, columnIndex) => escape(getCellValue(rowIndex, columnIndex) ?? "")).join(","));
		exportedRows = state.page.rows.length;
	}
	const csv = [headers.map(escape).join(","), ...csvRows].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
	const safeName = state.worksheetName.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || "page-1";
	link.download = `${safeName}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
	const qualifier = state.groupResult?.truncated ? " (first 500 groups)" : state.pivotResult?.leaf?.truncated ? " (first 500 pivot cells)" : "";
	showToast(`${number.format(exportedRows)} current-view rows exported${qualifier}`);
}

function renderWorksheetName() {
	elements.activeViewName.textContent = state.worksheetName;
	elements.deleteSheet.disabled = state.worksheets.length === 1;
	elements.deleteSheet.title = state.worksheets.length === 1 ? "A workbook must contain at least one worksheet" : `Delete ${state.worksheetName}`;
	elements.sheetTabs.replaceChildren();
	state.worksheets.forEach((sheet) => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "sheet-tab";
		if (sheet.id === state.activeWorksheetId) button.classList.add("active");
		button.textContent = sheet.id === state.activeWorksheetId ? state.worksheetName : sheet.name;
		button.title = "Double-click to rename";
		button.addEventListener("click", () => switchWorksheet(sheet.id));
		button.addEventListener("dblclick", beginWorksheetRename);
		elements.sheetTabs.append(button);
	});
}

function beginWorksheetRename() {
	elements.sheetNameInput.value = state.worksheetName;
	elements.sheetTabs.querySelector(".active")?.setAttribute("hidden", "");
	elements.renameSheet.hidden = true;
	elements.deleteSheet.hidden = true;
	elements.sheetNameInput.hidden = false;
	elements.sheetNameInput.focus();
	elements.sheetNameInput.select();
}

function finishWorksheetRename(save = true) {
	if (elements.sheetNameInput.hidden) return;
	if (save) {
	  const nextName = elements.sheetNameInput.value.trim();
	  if (nextName) {
		state.worksheetName = nextName;
		activeWorksheet().name = nextName;
		persistWorkbook();
	  }
	}
	elements.sheetNameInput.hidden = true;
	elements.renameSheet.hidden = false;
	elements.deleteSheet.hidden = false;
	renderWorksheetName();
}

function captureActiveRuntime() {
	const sheet = activeWorksheet();
	const table = activeConnectedTable();
	if (!sheet || !table) return;
	sheet.name = state.worksheetName;
	table.source = state.source;
	table.columnLayout = state.columnLayout;
	table.view = { sort: state.sort, direction: state.direction, search: state.search, filters: state.filters, pageSize: state.pageSize, grouping: state.grouping, pivot: state.pivot };
	table.formulas = state.formulas;
	table.values = state.values;
	table.formats = state.formats;
	table.calculatedColumns = state.calculatedColumns;
	table.runtime = {
		page: state.page, cursor: state.cursor, pageIndex: state.pageIndex, cursorHistory: state.cursorHistory,
		sort: state.sort, direction: state.direction, search: state.search, filters: state.filters,
		pageSize: state.pageSize, exactCount: state.exactCount, countState: state.countState, selection: state.selection,
		pageCache: state.pageCache, prefetches: new Map(), prefetchGeneration: state.prefetchGeneration,
		availableColumns: state.availableColumns, layoutReady: state.layoutReady,
		formulas: state.formulas, values: state.values, formats: state.formats, editUndo: state.editUndo, editRedo: state.editRedo,
		calculatedColumns: state.calculatedColumns,
		querySession: state.querySession?.id ? state.querySession : null,
		gridScrollTop: elements.grid.scrollTop,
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

function switchWorksheet(id) {
	if (id === state.activeWorksheetId) return;
	invalidateAsyncRequests();
	captureActiveRuntime();
	state.activeWorksheetId = id;
	state.selectedChartId = "";
	elements.chartLayer.replaceChildren();
	const sheet = activeWorksheet();
	const table = connectedTableForWorksheet(sheet);
	state.worksheetName = sheet.name;
	state.activeConnectedTableId = table.id;
	state.source = table.source;
	state.columnLayout = table.columnLayout || emptyColumnLayout();
	state.formulas = table.formulas || {};
	state.values = table.values || {};
	state.formats = table.formats || {};
	state.calculatedColumns = table.calculatedColumns || [];
	state.calculatedColumnCache.clear();
	const runtime = table.runtime;
	state.connectedTableError = "";
	Object.assign(state, runtime || {
		page: null, cursor: "", pageIndex: 1, cursorHistory: newCursorHistory(), ...table.view,
		exactCount: null, countState: "idle", selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 }, pageCache: new Map(), prefetches: new Map(),
		prefetchGeneration: 0, availableColumns: [], layoutReady: state.columnLayout.order.length > 0,
		editUndo: [], editRedo: [], formulaEditing: false, querySession: null, gridScrollTop: 0,
		pageSegments: [], pageRowNumbers: [], locationBack: [], locationForward: [], groupResult: null, groupCollapsed: new Set(), pivotResult: null, pivotCollapsed: new Set(),
	});
	if (!state.countState) state.countState = state.exactCount !== null ? "ready" : "idle";
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualRenderFrame = 0;
	state.edgeNavigationPending = false;
	updateLocationHistoryControls();
	elements.search.value = state.search;
	elements.pageSize.value = String(state.pageSize);
	renderWorksheetName();
	persistWorkbook();
	if (state.page) {
		elements.sourceSetup.hidden = true;
		render();
		elements.grid.scrollTop = state.gridScrollTop || 0;
		state.lastGridScrollTop = elements.grid.scrollTop;
		renderVirtualRows(true);
		if (state.page.countMode === "async" && state.exactCount === null) loadAsyncExactCount(state.countState === "idle");
		if (groupingActive() && !state.groupResult) loadGrouping();
		else if (pivotActive() && !state.pivotResult) loadPivot();
	} else if (state.source) {
		elements.sourceSetup.hidden = true;
		loadPage("", { pageIndex: 1, history: newCursorHistory() });
	} else showSourceSetup();
}

function addWorksheet() {
	invalidateAsyncRequests();
	captureActiveRuntime();
	const worksheetNumbers = state.worksheets.map((sheet) => Number(sheet.name.match(/^Worksheet (\d+)$/)?.[1] || 0));
	const sheet = createWorksheet(Math.max(0, ...worksheetNumbers) + 1);
	state.worksheets.push(sheet);
	state.activeWorksheetId = sheet.id;
	state.selectedChartId = "";
	elements.chartLayer.replaceChildren();
	const table = connectedTableForWorksheet(sheet);
	state.activeConnectedTableId = table.id;
	state.worksheetName = sheet.name;
	state.source = "";
	state.columnLayout = table.columnLayout;
	state.formulas = table.formulas;
	state.values = table.values || {};
	state.formats = table.formats || {};
	state.calculatedColumns = table.calculatedColumns || [];
	state.calculatedColumnCache.clear();
	state.connectedTableError = "";
	Object.assign(state, {
		page: null, cursor: "", pageIndex: 1, cursorHistory: newCursorHistory(), sort: "", direction: "asc", search: "", filters: [], grouping: { dimensions: [], measures: [] }, pivot: { rows: [], columns: [], measures: [] },
		pageSize: 250, exactCount: null, countState: "idle", selection: { mode: "cells", anchorRow: 0, anchorColumn: 0, focusRow: 0, focusColumn: 0 }, pageCache: new Map(), prefetches: new Map(),
		prefetchGeneration: 0, availableColumns: [], layoutReady: false,
		editUndo: [], editRedo: [], formulaEditing: false, querySession: null, gridScrollTop: 0,
		pageSegments: [], pageRowNumbers: [], locationBack: [], locationForward: [], groupResult: null, groupCollapsed: new Set(), pivotResult: null, pivotCollapsed: new Set(),
	});
	state.virtualWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
	state.virtualRenderFrame = 0;
	state.edgeNavigationPending = false;
	updateLocationHistoryControls();
	elements.search.value = "";
	elements.pageSize.value = "250";
	renderWorksheetName();
	persistWorkbook();
	showSourceSetup();
}

function requestDeleteActiveWorksheet() {
	if (state.worksheets.length === 1) {
		showToast("A workbook must contain at least one worksheet");
		return;
	}
	elements.deleteWorksheetDialog.dataset.sheetId = state.activeWorksheetId;
	elements.deleteWorksheetName.textContent = state.worksheetName;
	elements.deleteWorksheetDialog.showModal();
	elements.cancelDeleteWorksheet.focus();
}

function confirmDeleteWorksheet() {
	const sheetId = elements.deleteWorksheetDialog.dataset.sheetId;
	const index = state.worksheets.findIndex((sheet) => sheet.id === sheetId);
	if (index < 0) {
		elements.deleteWorksheetDialog.close();
		return;
	}
	const sheet = state.worksheets[index];
	elements.deleteWorksheetDialog.close();
	invalidateAsyncRequests();
	state.worksheets.splice(index, 1);
	const nextSheet = state.worksheets[Math.min(index, state.worksheets.length - 1)];
	state.activeWorksheetId = "";
	switchWorksheet(nextSheet.id);
	showToast(`Deleted ${sheet.name}`);
}

function scrollToLoadedPage(pageIndex) {
	let rowOffset = 0;
	for (const segment of state.pageSegments) {
		if (segment.pageIndex === pageIndex) {
			elements.grid.scrollTop = Math.max(1, virtualHeaderHeight + (rowOffset * virtualRowHeight));
			state.lastGridScrollTop = elements.grid.scrollTop;
			renderVirtualRows(true);
			updateVisiblePageFromViewport();
			return true;
		}
		rowOffset += segment.page.rows.length;
	}
	return false;
}

async function navigateToPreviousPage() {
	if (!state.page || state.pageIndex <= 1 || state.edgeNavigationPending) return;
	const targetPage = state.pageIndex - 1;
	if (scrollToLoadedPage(targetPage)) return;
	await loadRollingPage("previous");
	scrollToLoadedPage(targetPage);
}

async function navigateToNextPage() {
	if (!state.page || state.edgeNavigationPending) return;
	const targetPage = state.pageIndex + 1;
	if (scrollToLoadedPage(targetPage)) return;
	await loadRollingPage("next");
	scrollToLoadedPage(targetPage);
}

let searchTimer;
elements.search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.search = elements.search.value.trim();
	resetPaging(state.search ? `Searching for “${state.search}”…` : "Clearing search…");
  }, 300);
});
elements.previous.addEventListener("click", () => {
	navigateToPreviousPage();
});
elements.next.addEventListener("click", () => {
	navigateToNextPage();
});
elements.locationBack.addEventListener("click", () => navigateLocationHistory("back"));
elements.locationForward.addEventListener("click", () => navigateLocationHistory("forward"));
elements.reference.addEventListener("keydown", async (event) => {
	if (event.key === "Enter") {
		event.preventDefault();
		try {
			await goToReference(elements.reference.value);
		} catch (error) {
			showToast(error.message);
			elements.reference.focus();
			elements.reference.select();
		}
	}
	if (event.key === "Escape") {
		elements.reference.value = currentSelectionReference();
		elements.grid.focus({ preventScroll: true });
	}
});
elements.goToForm.addEventListener("submit", async (event) => {
	event.preventDefault();
	elements.goToHint.classList.remove("error");
	try {
		await goToReference(elements.goToInput.value);
		elements.goToDialog.close();
	} catch (error) {
		elements.goToHint.textContent = error.message;
		elements.goToHint.classList.add("error");
		elements.goToInput.focus();
		elements.goToInput.select();
	}
});
elements.cancelGoTo.addEventListener("click", () => elements.goToDialog.close());
elements.pageSize.addEventListener("change", () => {
	state.pageSize = Number(elements.pageSize.value);
	resetPaging(`Loading ${number.format(state.pageSize)} rows…`);
});
elements.columnsButton.addEventListener("click", () => {
	if (elements.columnsPanel.hidden) openColumnsPanel();
	else closeColumnsPanel();
});
elements.closeColumns.addEventListener("click", closeColumnsPanel);
elements.columnSearch.addEventListener("input", renderColumnPanel);
elements.resetColumns.addEventListener("click", restoreDefaultColumns);
elements.freezeFirstColumn.addEventListener("click", freezeFirstColumn);
elements.freezeToSelection.addEventListener("click", freezeThroughSelection);
elements.unfreezeColumns.addEventListener("click", unfreezeColumns);
elements.filterButton.addEventListener("click", () => {
	closeColumnsPanel();
	closeGroupPanel();
	closePivotPanel();
	if (elements.filterPanel.hidden) openFilterPanel();
	else closeFilterPanel();
});
elements.closeFilter.addEventListener("click", closeFilterPanel);
elements.filterColumn.addEventListener("change", updateFilterOperators);
elements.filterOperator.addEventListener("change", updateFilterOperators);
elements.filterValue.addEventListener("input", scheduleDistinctFilterValues);
elements.filterGroup.addEventListener("change", () => {
	if (elements.filterGroup.value === "__new__") renderFilterGroupOptions(nextFilterGroup());
	else {
		const existing = state.filters.find((filter) => normalizedClientFilter(filter).group === elements.filterGroup.value);
		elements.filterGroupLogic.value = existing?.groupLogic === "or" ? "or" : "and";
	}
});
elements.cancelFilterEdit.addEventListener("click", closeFilterPanel);
elements.clearAllFilters.addEventListener("click", () => {
	if (!state.filters.length) return;
	state.filters = [];
	closeFilterPanel();
	resetPaging("Clearing filters…");
});
elements.filterForm.addEventListener("submit", (event) => {
	event.preventDefault();
	const group = elements.filterGroup.value === "__new__" ? nextFilterGroup() : elements.filterGroup.value;
	const filter = {
	  column: elements.filterColumn.value,
	  operator: elements.filterOperator.value,
	  value: elements.filterValue.value.trim(),
	  group,
	  groupLogic: elements.filterGroupLogic.value,
	};
	if (filterUsesRangeInput(filter.operator)) filter.valueTo = elements.filterValueTo.value.trim();
	state.filters = state.filters.map((existing) => normalizedClientFilter(existing).group === group ? { ...existing, group, groupLogic: filter.groupLogic } : existing);
	const wasEditing = state.editingFilterIndex >= 0;
	if (wasEditing) state.filters[state.editingFilterIndex] = filter;
	else state.filters.push(filter);
	elements.filterForm.reset();
	closeFilterPanel();
	resetPaging(wasEditing ? "Updating filter in Snowflake…" : "Applying filter in Snowflake…");
});
elements.groupButton.addEventListener("click", () => {
	if (elements.groupPanel.hidden) openGroupPanel();
	else closeGroupPanel();
});
elements.closeGroup.addEventListener("click", closeGroupPanel);
elements.addGroupMeasure.addEventListener("click", () => {
	if (!state.groupDraft || state.groupDraft.measures.length >= 5) return;
	state.groupDraft.measures.push({ function: "count", column: "" });
	renderGroupPanel();
});
elements.applyGrouping.addEventListener("click", applyGrouping);
elements.clearGrouping.addEventListener("click", clearGrouping);
elements.exitGrouping.addEventListener("click", clearGrouping);
elements.pivotButton.addEventListener("click", () => {
	if (elements.pivotPanel.hidden) openPivotPanel();
	else closePivotPanel();
});
elements.closePivot.addEventListener("click", closePivotPanel);
elements.pivotFieldSearch.addEventListener("input", renderPivotPanel);
for (const control of [elements.pivotSortMeasure, elements.pivotSortDirection, elements.pivotRankLimit, elements.pivotValueOperator, elements.pivotValueThreshold]) {
	control.addEventListener("change", updatePivotRowRule);
}
elements.addPivotMeasure.addEventListener("click", () => {
	if (!state.pivotDraft || state.pivotDraft.measures.length >= 5) return;
	state.pivotDraft.measures.push({ function: "count", column: "" });
	renderPivotPanel();
});
for (const zone of [elements.pivotRows, elements.pivotColumns]) {
	zone.addEventListener("dragover", (event) => {
		event.preventDefault();
		zone.classList.add("drag-over");
	});
	zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
	zone.addEventListener("drop", (event) => {
		event.preventDefault();
		zone.classList.remove("drag-over");
		addPivotField(zone.dataset.axis, state.pivotDraggedField);
	});
}
elements.applyPivot.addEventListener("click", applyPivot);
elements.clearPivot.addEventListener("click", clearPivot);
elements.exitPivot.addEventListener("click", clearPivot);
elements.chartButton.addEventListener("click", () => openChartDialog());
elements.chartForm.addEventListener("submit", saveChart);
elements.chartType.addEventListener("change", updateChartDialogOptions);
elements.cancelChart.addEventListener("click", () => {
	state.editingChartId = "";
	elements.chartDialog.close();
});
elements.deleteChart.addEventListener("click", deleteEditingChart);
elements.refresh.addEventListener("click", () => resetPaging("Refreshing query result…", { clearCache: true }));
elements.export.addEventListener("click", exportCSV);
elements.renameSheet.addEventListener("click", beginWorksheetRename);
elements.deleteSheet.addEventListener("click", requestDeleteActiveWorksheet);
elements.cancelDeleteWorksheet.addEventListener("click", () => elements.deleteWorksheetDialog.close());
elements.confirmDeleteWorksheet.addEventListener("click", confirmDeleteWorksheet);
elements.addSheet.addEventListener("click", addWorksheet);
elements.connectedTableName.addEventListener("change", () => {
	const table = activeConnectedTable();
	const nextName = elements.connectedTableName.value.trim();
	if (!table) return;
	if (!nextName) {
		elements.connectedTableName.value = table.name;
		return;
	}
	table.name = nextName;
	persistWorkbook();
	showToast(`Renamed connected table to ${nextName}`);
});
elements.connectedTableName.addEventListener("keydown", (event) => {
	if (event.key === "Enter") {
		event.preventDefault();
		elements.connectedTableName.blur();
	}
	if (event.key === "Escape") {
		elements.connectedTableName.value = activeConnectedTable()?.name || "";
		elements.connectedTableName.blur();
	}
});
elements.configureConnectedTable.addEventListener("click", () => elements.columnsButton.click());
elements.calculatedColumnForm.addEventListener("submit", saveCalculatedColumn);
elements.cancelCalculatedColumn.addEventListener("click", () => {
	elements.calculatedColumnDialog.close();
	state.editingCalculatedColumnId = "";
});
elements.deleteCalculatedColumn.addEventListener("click", deleteCalculatedColumn);
elements.calculatedColumnFormula.addEventListener("input", validateCalculatedFormulaDraft);
elements.calculatedColumnFormula.addEventListener("focus", validateCalculatedFormulaDraft);
elements.calculatedColumnFormula.addEventListener("keydown", (event) => handleFormulaAssistantKey(event, elements.calculatedColumnFormula));
elements.calculatedColumnFormula.addEventListener("blur", () => { setTimeout(() => { elements.calculatedFormulaAssistant.hidden = true; }, 80); });
elements.connectedTableFrame.addEventListener("mousedown", () => {
	elements.connectedTableFrame.classList.add("selected");
	elements.connectedTableFrame.setAttribute("aria-selected", "true");
});
elements.sourceDatabase.addEventListener("change", async () => {
	try {
		await loadDatabaseSources(elements.sourceDatabase.value);
	} catch (error) {
		elements.sourceSetupStatus.textContent = error.message;
		showToast(error.message);
	}
	renderSourceSchemas();
});
elements.sourceSchema.addEventListener("change", renderSourceTables);
elements.sourceTableSelect.addEventListener("change", loadSetupColumns);
elements.sourceColumnSearch.addEventListener("input", renderSetupColumns);
elements.toggleSourceColumns.addEventListener("click", () => {
	if (state.setupSelectedColumns.size) state.setupSelectedColumns.clear();
	else state.setupColumns.forEach((column) => state.setupSelectedColumns.add(column.key));
	renderSetupColumns();
});
elements.openWorksheet.addEventListener("click", openSelectedSource);
elements.sheetNameInput.addEventListener("blur", () => finishWorksheetRename(true));
elements.sheetNameInput.addEventListener("keydown", (event) => {
	if (event.key === "Enter") finishWorksheetRename(true);
	if (event.key === "Escape") finishWorksheetRename(false);
});
elements.numberFormat.addEventListener("change", () => {
	applySelectionFormat({ numberFormat: elements.numberFormat.value }, "Number format");
});
elements.decreaseDecimals.addEventListener("click", () => adjustSelectionDecimals(-1));
elements.increaseDecimals.addEventListener("click", () => adjustSelectionDecimals(1));
for (const button of elements.alignmentButtons) {
	button.addEventListener("click", () => applySelectionFormat({ alignment: button.dataset.alignment }, "Cell alignment"));
}
elements.clearFormatting.addEventListener("click", clearSelectionFormatting);
elements.formula.addEventListener("input", () => {
	state.formulaEditing = true;
	renderFormulaAssistant(elements.formula, elements.cellFormulaAssistant, "cell");
});
elements.formula.addEventListener("focus", () => renderFormulaAssistant(elements.formula, elements.cellFormulaAssistant, "cell"));
elements.formula.addEventListener("keydown", (event) => {
	if (handleFormulaAssistantKey(event, elements.formula)) return;
	if (event.key === "Enter") {
		event.preventDefault();
		commitFormulaInput();
		elements.grid.focus({ preventScroll: true });
	}
	if (event.key === "Escape") {
		event.preventDefault();
		state.formulaEditing = false;
		renderSelection(false);
		elements.grid.focus({ preventScroll: true });
	}
});
elements.formula.addEventListener("blur", () => {
	elements.cellFormulaAssistant.hidden = true;
	if (state.formulaEditing) commitFormulaInput();
});
elements.grid.addEventListener("scroll", () => {
	if (state.groupResult || state.pivotResult) return;
	const currentTop = elements.grid.scrollTop;
	const direction = currentTop > state.lastGridScrollTop ? "down" : currentTop < state.lastGridScrollTop ? "up" : "";
	state.lastGridScrollTop = currentTop;
	if (state.virtualRenderFrame) return;
	state.virtualRenderFrame = requestAnimationFrame(() => {
		state.virtualRenderFrame = 0;
		renderVirtualRows();
		updateVisiblePageFromViewport();
		if (!direction || state.edgeNavigationPending || !state.page) return;
		const firstSegment = state.pageSegments[0];
		const lastSegment = state.pageSegments.at(-1);
		const edge = edgeNavigation({
			scrollTop: elements.grid.scrollTop,
			scrollHeight: elements.grid.scrollHeight,
			viewportHeight: elements.grid.clientHeight,
			direction,
			hasPrevious: Boolean(firstSegment && firstSegment.pageIndex > 1),
			hasNext: Boolean(lastSegment?.page.nextCursor),
		});
		if (edge === "next") loadRollingPage("next");
		if (edge === "previous") loadRollingPage("previous");
	});
}, { passive: true });
elements.grid.addEventListener("keydown", (event) => {
	if (state.groupResult || state.pivotResult) return;
	const shortcutKey = event.key.toLowerCase();
	if (event.key === "F2") {
		event.preventDefault();
		focusFormulaBar();
		return;
	}
	if (event.key === "=" && !event.ctrlKey && !event.metaKey && !event.altKey) {
		event.preventDefault();
		focusFormulaBar(true);
		return;
	}
	if (event.key === "Delete" || event.key === "Backspace") {
		event.preventDefault();
		clearSelectionOverlays();
		return;
	}
	if ((event.ctrlKey || event.metaKey) && shortcutKey === "z") {
		event.preventDefault();
		if (event.shiftKey) redoEdit();
		else undoEdit();
		return;
	}
	if ((event.ctrlKey || event.metaKey) && shortcutKey === "y") {
		event.preventDefault();
		redoEdit();
		return;
	}
	if ((event.ctrlKey || event.metaKey) && shortcutKey === "d") {
		event.preventDefault();
		fillSelection("down");
		return;
	}
	if ((event.ctrlKey || event.metaKey) && shortcutKey === "r") {
		event.preventDefault();
		fillSelection("right");
		return;
	}
  const movement = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1], Enter: [1, 0] }[event.key];
  if (movement) {
    event.preventDefault();
	const extend = event.shiftKey && event.key.startsWith("Arrow");
	if (!extend && movement[0] > 0 && state.selection.focusRow >= state.page.rows.length - 1 && state.pageSegments.at(-1)?.page.nextCursor) {
		const priorLength = state.page.rows.length;
		loadRollingPage("next").then(() => selectCell(Math.min(priorLength, state.page.rows.length - 1), state.selection.focusColumn));
		return;
	}
	if (!extend && movement[0] < 0 && state.selection.focusRow <= 0 && state.pageSegments[0]?.pageIndex > 1) {
		loadRollingPage("previous").then(() => selectCell(Math.max(0, state.pageSegments[0].page.rows.length - 1), state.selection.focusColumn));
		return;
	}
	if (extend && state.selection.mode === "rows" && movement[1] === 0) {
		state.selection.focusRow = clampRow(state.selection.focusRow + movement[0]);
		renderSelection(true);
	} else if (extend && state.selection.mode === "columns" && movement[0] === 0) {
		state.selection.focusColumn = clampColumn(state.selection.focusColumn + movement[1]);
		renderSelection(true);
	} else if (extend) {
		extendCellSelection(state.selection.focusRow + movement[0], state.selection.focusColumn + movement[1]);
	} else {
		selectCell(state.selection.focusRow + movement[0], state.selection.focusColumn + movement[1]);
	}
  }
	if ((event.ctrlKey || event.metaKey) && (shortcutKey === "a" || event.code === "KeyA")) {
		event.preventDefault();
		selectAllCells();
  }
});
elements.grid.addEventListener("copy", (event) => {
	if (state.groupResult || state.pivotResult || !state.page?.rows.length || !event.clipboardData) return;
	event.preventDefault();
	const { text, cells } = selectionTSV();
	event.clipboardData.setData("text/plain", text);
	event.clipboardData.setData(gridRangeClipboardType, JSON.stringify(selectionClipboardPayload()));
	showToast(`${number.format(cells)} cells copied`);
});
elements.grid.addEventListener("cut", (event) => {
	if (state.groupResult || state.pivotResult || !state.page?.rows.length || !event.clipboardData) return;
	event.preventDefault();
	const { text, cells } = selectionTSV();
	event.clipboardData.setData("text/plain", text);
	event.clipboardData.setData(gridRangeClipboardType, JSON.stringify(selectionClipboardPayload()));
	const cleared = clearSelectionOverlays("Cut range");
	showToast(cleared ? `${number.format(cells)} cells cut` : `${number.format(cells)} source cells copied · source unchanged`);
});
elements.grid.addEventListener("paste", (event) => {
	if (state.groupResult || state.pivotResult || !state.page?.rows.length || !event.clipboardData) return;
	event.preventDefault();
	requestPaste(event.clipboardData.getData("text/plain"), event.clipboardData.getData(gridRangeClipboardType));
});
elements.body.addEventListener("mousedown", (event) => {
	if (event.button !== 0) return;
	if (event.target.closest(".fill-handle")) {
		event.preventDefault();
		event.stopPropagation();
		state.draggingSelection = false;
		state.fillDrag = { sourceBounds: { ...selectionBounds() }, plan: null };
		elements.grid.classList.add("filling-range");
		return;
	}
	const cell = event.target.closest("td");
	if (!cell || !elements.body.contains(cell)) return;
	event.preventDefault();
	if (cell.dataset.rowHeader !== undefined) {
		selectRow(Number(cell.dataset.rowHeader), event.shiftKey);
		return;
	}
	if (cell.dataset.row === undefined || cell.dataset.column === undefined) return;
	selectCell(Number(cell.dataset.row), Number(cell.dataset.column), { extend: event.shiftKey, focus: true });
	state.draggingSelection = true;
});
elements.body.addEventListener("mouseover", (event) => {
	if (state.fillDrag) {
		const cell = event.target.closest("td[data-row][data-column]");
		if (!cell || cell.contains(event.relatedTarget)) return;
		const target = calculateFillTarget(state.fillDrag.sourceBounds, Number(cell.dataset.row), Number(cell.dataset.column));
		state.fillDrag.plan = target ? { ...target, sourceBounds: state.fillDrag.sourceBounds } : null;
		renderFillPreview(state.fillDrag.plan);
		return;
	}
	if (!state.draggingSelection) return;
	const cell = event.target.closest("td[data-row][data-column]");
	if (!cell || cell.contains(event.relatedTarget)) return;
	extendCellSelection(Number(cell.dataset.row), Number(cell.dataset.column), false);
});
elements.body.addEventListener("dblclick", (event) => {
	if (event.target.closest("td[data-row][data-column]")) focusFormulaBar();
});
document.addEventListener("mouseup", () => {
	state.draggingSelection = false;
	if (!state.fillDrag) return;
	const plan = state.fillDrag.plan;
	state.fillDrag = null;
	elements.grid.classList.remove("filling-range");
	if (plan) applyFillPlan(plan);
	else renderSelection(false);
});
elements.cancelPastePreview.addEventListener("click", () => {
	state.pendingPaste = null;
	elements.pastePreviewDialog.close();
	elements.grid.focus({ preventScroll: true });
});
elements.confirmPastePreview.addEventListener("click", () => {
	const prepared = state.pendingPaste;
	state.pendingPaste = null;
	elements.pastePreviewDialog.close();
	applyPreparedPaste(prepared);
	elements.grid.focus({ preventScroll: true });
});
document.addEventListener("keydown", (event) => {
	if (event.key === "Escape") {
		if (!elements.filterPanel.hidden) closeFilterPanel();
		if (!elements.columnsPanel.hidden) closeColumnsPanel();
		if (!elements.groupPanel.hidden) closeGroupPanel();
	}
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    elements.search.focus();
  }
	if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "g") {
		event.preventDefault();
		showGoToDialog();
	}
});

renderWorksheetName();
elements.search.value = state.search;
elements.pageSize.value = String(state.pageSize);
updateLocationHistoryControls();
persistWorkbook();
if (state.source) loadPage();
else showSourceSetup();

