// Entry point: wires the feature modules together and starts the app.
import { updateFollowBar } from "./app/follow-bar.js";
import { elements } from "./app/elements.js";
import { state } from "./app/state.js";
import { registerActions } from "./app/actions.js";
import { showToast } from "./app/toast.js";
import { registerAvailabilityEvents } from "./app/availability.js";
import { registerCommandPalette } from "./app/command-palette.js";
import { registerFormulaHighlight } from "./app/formula-highlight.js";
import { registerExportEvents } from "./app/export.js";
import { registerSearchScopeEvents } from "./app/search-scope-panel.js";
import { updateSearchScope } from "./app/search-scope-view.js";
import { registerSupportBundleEvents } from "./app/support-bundle.js";
import { registerDailyAlertEvents } from "./app/daily-alert.js";
import { loadHosted } from "./app/hosted.js";
import { offerEarlierWorkbook } from "./app/earlier-workbook.js";
import { registerAuditLogEvents } from "./app/audit-log.js";
import { registerTableRuleEvents } from "./app/table-rules.js";
import { registerFrozenPackEvents } from "./app/frozen-pack.js";
import { registerAsOfEvents } from "./app/as-of.js";
import { registerChangeNoticeEvents } from "./app/change-notice.js";
import { registerRowDiffEvents } from "./app/row-diff.js";
import { registerAutoRefreshEvents } from "./app/auto-refresh.js";
import { registerLargeExportEvents } from "./app/large-exports.js";
import { emailPivot, registerScheduledExportEvents } from "./app/scheduled-exports.js";
import { registerFocusKeeper } from "./app/focus-keeper.js";
import { registerGridReveal } from "./app/grid-a11y.js";
import { registerWorkbookFileEvents } from "./app/workbook-files.js";
import { registerServerWorkbookEvents } from "./app/server-workbooks.js";
import { registerFreshnessEvents } from "./app/freshness.js";
import { registerSelectionFigures } from "./app/selection-figures.js";
import { registerStatusDensityEvents } from "./app/status-density.js";
import { registerRowDensityEvents } from "./app/row-density.js";
import { registerZoomEvents } from "./app/zoom.js";
import { registerThemeEvents } from "./app/theme.js";
import { registerFindBarEvents } from "./app/find-bar.js";
import { registerQueryInfoEvents } from "./app/query-info.js";
import { registerRunHistoryEvents } from "./app/run-history.js";
import { addWorksheet, followActiveDataColumns, openAdjacentSheet, registerWorksheetEvents, renameActiveWorksheet, renderWorksheetName, switchWorksheet } from "./app/worksheets.js";
import { typeOnBlankSheet } from "./app/blank-sheet-formula.js";
import { openBlankSheet, registerSourceSetupEvents, showSourceSetup } from "./app/source-setup.js";
import { loadConnections, registerConnectionEvents } from "./app/connections.js";
import { activeConnectedTable } from "./app/workbook-access.js";
import { closeColumnsPanel, registerColumnsPanelEvents, restoreColumnLayout } from "./app/columns-panel.js";
import { closeFilterPanel, registerFilterEvents } from "./app/filters-panel.js";
import { bindUniqueRows } from "./app/unique-rows.js";
import { registerColumnStatsEvents } from "./app/column-stats.js";
import { registerConditionalFormatEvents, restoreConditionalRules } from "./app/conditional-format.js";
import { buildOverFilters, loadPivot, refreshPivotPanel, registerPivotEvents, restorePivot, restorePivotView } from "./app/pivot-panel.js";
import { restorePivotStyle } from "./app/pivot-value-format.js";
import { redrawCellCharts, registerChartEvents, restoreChartStep } from "./app/charts.js";
import { registerSavedViews } from "./app/saved-views.js";
import { openCalculatedColumnDialog, registerCalculatedColumnEvents, restoreCalculatedColumns } from "./app/calculated-columns.js";
import { cutLists, getCellValue } from "./app/cell-values.js";
import { renderFormattingToolbar } from "./app/format-toolbar.js";
import { registerNoRowsEvents } from "./app/no-rows.js";
import { createQuerySnapshot, globalRowNumber, growBlankSheet, invalidateAsyncRequests, loadPage, registerLoadingEvents, resetPaging, setLoading } from "./app/page-loading.js";
import { goToReference, updateLocationHistoryControls } from "./app/navigation.js";
import { renderVirtualRows, setCellContent } from "./app/grid-render.js";
import { changeWouldBeLost, drillThroughPath, insertPivotWorksheet, keepLastChange, persistWorkbook } from "./app/workbook-persistence.js";
import { askToRestrict, registerRestrictColumnEvents, restoreRestriction } from "./app/restrict-column.js";
import { render } from "./app/page-render.js";
import { registerGridEvents } from "./app/grid-events.js";
import { registerPivotBannerEvents } from "./app/pivot-banner.js";
import { registerEmailOffer } from "./app/email-offer.js";
import { registerPivotScroll } from "./app/pivot-scroll.js";
import { registerPivotSelection } from "./app/pivot-selection.js";
import { registerScrollRailEvents } from "./app/scroll-rail.js";
import { registerContextMenuEvents } from "./app/context-menu.js";
import { registerPivotContextMenu } from "./app/pivot-context-menu.js";
import { registerPointing } from "./app/pointing.js";
import { registerToolbarEvents, restoreTableName } from "./app/toolbar-events.js";
import { registerShortcutSheet } from "./app/shortcuts.js";
import { registerNumberBoxes } from "./app/number-boxes.js";

// Feature modules call these through app/actions.js instead of importing each other.
registerActions({
	render,
	loadPage,
	persistWorkbook,
	showToast,
	getCellValue,
	cutLists,
	invalidateAsyncRequests,
	// Charts of a blank sheet's cells follow what was typed, pasted or worked out.
	renderVirtualRows: (force) => {
		renderVirtualRows(force);
		if (force) redrawCellCharts();
	},
	loadPivot,
	showSourceSetup,
	updateLocationHistoryControls,
	closeColumnsPanel,
	closeFilterPanel,
	resetPaging,
	restoreColumnLayout,
	restoreCalculatedColumns,
	goToReference,
	restorePivot,
	restorePivotView,
	buildOverFilters,
	restorePivotStyle,
	restoreConditionalRules,
	restoreChartStep,
	restoreTableName,
	refreshPivotPanel,
	renameActiveWorksheet,
	switchWorksheet,
	openAdjacentSheet,
	addCalculatedColumn: (formula) => openCalculatedColumnDialog(null, { formula }),
	addBlankSheet: async (formula = "") => { addWorksheet(); await openBlankSheet(); if (formula) typeOnBlankSheet(formula); },
	emailPivot,
	setLoading,
	setCellContent,
	drillThroughPath,
	askToRestrict,
	restoreRestriction,
	insertPivotWorksheet,
	growBlankSheet,
	globalRowNumber,
	createQuerySnapshot,
	renderFormattingToolbar,
});

registerNumberBoxes();
registerToolbarEvents();
registerPointing();
registerFocusKeeper();
registerGridReveal();
registerLoadingEvents();
registerAvailabilityEvents(showToast);
registerCommandPalette();
registerFormulaHighlight();
registerNoRowsEvents();
registerGridEvents();
registerPivotSelection();
registerPivotScroll();
registerScrollRailEvents();
registerContextMenuEvents();
registerPivotContextMenu();
registerColumnsPanelEvents();
registerRestrictColumnEvents();
registerFilterEvents();
bindUniqueRows();
registerColumnStatsEvents();
registerConditionalFormatEvents();
registerPivotEvents();
registerChartEvents();
registerSavedViews();
registerExportEvents();
registerSearchScopeEvents();
registerSupportBundleEvents();
registerDailyAlertEvents();
registerTableRuleEvents();
loadHosted().then(registerAuditLogEvents);
registerFrozenPackEvents();
registerAsOfEvents();
registerChangeNoticeEvents();
registerRowDiffEvents();
registerAutoRefreshEvents();
registerLargeExportEvents();
registerScheduledExportEvents();
registerWorkbookFileEvents();
registerPivotBannerEvents();
registerEmailOffer();
window.addEventListener("pagehide", keepLastChange);
// A change too large to keep that way is still being stored: leaving asks first.
window.addEventListener("beforeunload", (event) => { if (changeWouldBeLost()) event.preventDefault(); });
registerServerWorkbookEvents().then(() => offerEarlierWorkbook());
registerFreshnessEvents();
registerStatusDensityEvents();
registerSelectionFigures();
registerRowDensityEvents();
registerZoomEvents();
registerThemeEvents();
registerFindBarEvents();
registerQueryInfoEvents();
registerRunHistoryEvents();
registerWorksheetEvents();
registerCalculatedColumnEvents();
registerSourceSetupEvents();
registerConnectionEvents();
registerShortcutSheet();

renderWorksheetName();
updateFollowBar();
elements.search.value = state.search;
updateSearchScope();
elements.pageSize.value = String(state.pageSize);
updateLocationHistoryControls();
persistWorkbook();
// A table on an added connection needs the list of open connections before its
// first request; any other table starts at once and the list follows.
const connectionsReady = loadConnections();
if (activeConnectedTable()?.connection) await connectionsReady;
// A pivot sheet open at a reload takes its data sheet's new columns too.
followActiveDataColumns();
if (state.source) loadPage();
else showSourceSetup();
