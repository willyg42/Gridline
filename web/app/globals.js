import { scopedFetch } from "./connection-scope.js";
import { observedFetch } from "./warehouse-questions.js";

// The pure modules in web/ attach themselves to window as classic scripts.
// This file is the one place that reads them, and re-exports them so every
// other module imports them like any other module (and tests can fake them).
export const { evaluateFormulaExpression, expandNames, functionAliases, parseCellReference, textFormatSupported, tokenizeFormula } = window.GridlineFormula;
export const {
	calculatedColumnMetadata,
	compileCalculatedExpression,
	createCalculatedColumn,
	evaluateCalculatedExpression,
	returnsText,
} = window.GridlineCalculatedColumns;
export const {
	WORKBOOK_VERSION,
	connectedTableForWorksheet,
	createDetailWorksheet,
	createWorksheet,
	defaultWorksheetView,
	emptyColumnLayout,
	normalizePivot,
	normalizeWorkbook,
	serializeWorkbook,
	workbookFromFileText,
	workbookToFileText,
} = window.GridlineWorkbook;
export const { calculateVirtualWindow, calculateColumnWindow, edgeNavigation, updateRollingWindow } = window.GridlineVirtualGrid;
export const { columnIndexToLetters, columnMatches, columnNamed, parseGoToReference } = window.GridlineNavigation;
export const { aggregateKey, hiddenValue, isHidden, otherInGroups, previousRows, ruleLeavesOut, subtotalCovers, buildPivotMatrix, buildTimeSeries, calendarOrder, orderValuesWith, labelFor, nameNumbersWith, periodText, showAsFraction, sortRowNodes, sortRowNodesByValue, timeKinds, tupleKey, varianceKinds, varianceOf } = window.GridlinePivot;
export const { buildChartData, otherBeside, maximumAlsoMeasures, measureIdentity, measureKeysFor, chartColor, normalizeChartObject, renamedColors, rememberColors, resolveMeasures } = window.GridlineCharts;
export const { createQuerySessionClient } = window.GridlineQuerySessions;
export const workbookStore = window.GridlineWorkbookStore;
// Whose storage this page uses; nobody's in particular on a local run. The
// shared store is there only where people have their own.
export const browserScope = window.GridlineBrowserScope || { person: "", prefix: "", shared: null };
export const sharedWorkbookStore = window.GridlineSharedWorkbookStore || null;
export const apiHooks = { onResult: null };
export const api = window.GridlineApi.createApi((url, init) => observedFetch(scopedFetch, url, init), { onResult: (url, payload) => apiHooks.onResult?.(url, payload) });
export const { applyOverlayChanges, calculateFillTarget, cycleReference, inferSeries, maximumRangeEditCells, parseTabularText, projectSeries, translateFormula, validateMatrix } = window.GridlineRangeEditing;
export const { applyFormatChanges, commonFormatValue, maximumCellDecimals, mergeCellFormat, normalizeCellFormat } = window.GridlineCellFormatting;
export const { closedFormula, formulaDiagnostic, formulaFunctions, formulaSuggestions, helpForMode, insertFormulaSuggestion } = window.GridlineFormulaAuthoring;
