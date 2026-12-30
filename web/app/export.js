// "Export view": downloads what is on screen as a CSV file. Only the current,
// bounded view is exported (the loaded detail rows or the
// pivot grid) — never the full source table.
import { scopedFetch } from "./connection-scope.js";
import { isUnavailable, setUnavailable } from "./availability.js";
import { recordExport } from "./run-history.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { buildCsv, csvFileName, exportFileLabel, exportQualifier } from "./csv.js";
import { pivotActive, pivotRequest } from "./pivot-panel.js";
import { shownScope } from "./pivot-scope.js";
import { exportOrder, exportValueColumns, numberedMeasureName, pivotLayout } from "./pivot-draft.js";
import { comparedPivot, comparedSource, otherTableName } from "./pivot-blend.js";
import { exportedChart } from "./charts.js";
import { chooseExport, prepareExport } from "./large-exports.js";
import { exportRows } from "./large-export-client.js";
import { noteText } from "./cell-notes-model.js";
import { describeEdits, editsCsv, editsFileName, editsNote, maxSheetEdits, notesNote } from "./edits-export.js";
import { saveDownload } from "./download-file.js";
import { currentMatching, matchingFiltered } from "./row-count.js";
import { columnLetter, isBlankSheetSource, placeOf } from "./blank-sheet-model.js";
import { pastedCutNote, pastedCutRead, pastedPartialNote, pastedPartialRead } from "./cut-pasted.js";
import { leavesOutPartials } from "./latest-periods.js";
import { otherShown } from "./pivot-other.js";
import { cellText as shownText, pivotLines } from "./pivot-selection.js";
import { headingCells } from "./pivot-columns.js";
import { windowedPivot } from "./pivot-window.js";
import { derivedFromRestricted, restrictedKeys, sharedRestrictions } from "./restricted-columns.js";
import { withTakenOut } from "./schedule-restricted.js";
import { shownColumnKeys } from "./paging.js";
import { hiddenBy } from "./saved-views-model.js";
import { activeRules } from "./conditional-format.js";
import { fileRules } from "./conditional-format-model.js";
import { pivotRuleColumns } from "./pivot-grid.js";

// cellText is a grid cell's text without its buttons (expand, collapse and drill arrows).
function cellText(cell) {
	const copy = cell.cloneNode(true);
	copy.querySelectorAll("button").forEach((button) => button.remove());
	return copy.textContent ?? "";
}

// shownHeaders heads a file as the grid is, as the server's CSV files are:
// columns shown alike keep their own names.
export function shownHeaders(columns) {
	const named = (column) => String(column.label || column.key);
	const alike = (column) => columns.filter((other) => named(other).toLowerCase() === named(column).toLowerCase()).length > 1;
	return columns.map((column) => (alike(column) && !column.calculated ? column.key : named(column)));
}

// collectView returns the headers and rows of whatever the grid is showing.
function collectView() {
	if (state.pivotResult) {
		// The pivot is laid out from several levels of totals, so export it as shown,
		// leaving out the trend charts, which are drawings of the numbers beside them.
		const lines = windowedPivot()
			? pivotLines().map((line) => line.filter((cell) => !cell.classList.contains("pivot-trend-cell")))
			: [...elements.body.querySelectorAll("tr")].map((row) => [...row.querySelectorAll("td:not(.pivot-trend-cell)")].slice(1));
		return withPartialMarks(
			headingCells().filter((cell) => !cell.classList.contains("pivot-trend-cell")).slice(1),
			lines,
			(cell) => (windowedPivot() ? shownText(cell) : cellText(cell)),
		);
	}
	const { columns, rows } = state.page;
	return {
		headers: shownHeaders(columns),
		rows: rows.map((_, rowIndex) => columns.map((__, columnIndex) => actions.getCellValue(rowIndex, columnIndex) ?? "")),
	};
}

// withPartialMarks keeps a file of a pivot saying which periods are partial,
// though the screen's tags are drawn and no part of the words: such a column's
// heading ends " (partial)", and where rows are partial periods a last column,
// Partial period, says which, so every other column still reads as it did. A
// month covered only in part in a pivot of months of the year by years has no
// heading or row of its own: that column then names the months of the line's cells.
export function withPartialMarks(heading, lines, textOf) {
	const headers = heading.map((cell) => `${cell.textContent}${cell.dataset?.partial ? " (partial)" : ""}`);
	const rows = lines.map((line) => line.map(textOf));
	const marks = lines.map((line) => {
		if (line.some((cell) => (cell.classList?.contains("pivot-row-label") || cell.classList?.contains("pivot-field-label")) && cell.dataset?.partial)) return "yes";
		// A value merely worked out from a partial period is not one of it.
		const own = line.filter((cell, at) => cell.classList?.contains("pivot-partial") && !cell.classList.contains("pivot-partial-drawn") && cell.dataset?.partial && cell.dataset.partial !== heading[at]?.dataset?.partial);
		const months = [...new Set(own.map((cell) => cell.dataset.partial))];
		return months.length ? `yes: ${months.join("; ")}` : "";
	});
	if (!marks.some(Boolean)) return { headers, rows };
	return { headers: [...headers, "Partial period"], rows: rows.map((row, index) => [...row, marks[index]]) };
}

// pastedCutLines are a line for each formula that reads cells pasted from a cut
// list.
export function pastedCutLines() {
	return Object.keys(state.formulas || {}).flatMap((key) => {
		const rows = pastedCutRead(key);
		const partial = pastedPartialRead(key);
		const place = (rows || partial) && placeOf(key);
		return place ? [{ place, note: [rows ? pastedCutNote(rows) : "", partial ? pastedPartialNote(partial) : ""].filter(Boolean).join(". ") }] : [];
	}).sort((a, b) => a.place.row - b.place.row || a.place.column - b.place.column)
		.map(({ place, note }) => `${columnLetter(place.column)}${place.row}: ${note}`);
}

function exportCSV() {
	if (!state.page) return;
	const view = collectView();
	const { headers } = view;
	// Totals of rows pasted from a cut list say so under the file's rows.
	const notes = state.pivotResult ? [] : pastedCutLines();
	const rows = view.rows;
	const link = document.createElement("a");
	link.href = URL.createObjectURL(new Blob([buildCsv(headers, notes.length ? [...rows, [], ...notes.map((note) => [note])] : rows)], { type: "text/csv" }));
	link.download = csvFileName(exportLabel());
	link.click();
	URL.revokeObjectURL(link.href);
	const qualifier = exportQualifier({ pivotTruncated: state.pivotResult?.leaf?.truncated }) + (!state.pivotResult && actions.cutLists() ? `. A list on this sheet shows only its first rows` : "") + (notes.length ? `. The file notes the cells that total marked pasted figures` : "");
	recordExport(`Exported ${number.format(rows.length)} current-view ${rows.length === 1 ? "row" : "rows"} as CSV`, link.download);
	actions.showToast(`${number.format(rows.length)} current-view rows exported${qualifier}`);
}

// exportLayout is how an Excel file lays the pivot out, as it is shown: only
// the switches turned off, and subtotals at the bottom. Null when it is as usual.
export function exportLayout({ subtotals, grandTotalRow, grandTotalColumn, subtotalsAt, flat, layout: form }, order = null, other = false) {
	const layout = { ...(subtotals ? {} : { hideSubtotals: true }), ...(flat && !subtotals && form === "tabular" ? { flat: true } : {}), ...(grandTotalRow ? {} : { hideGrandTotalRow: true }), ...(grandTotalColumn ? {} : { hideGrandTotalColumn: true }), ...(subtotalsAt === "bottom" ? { subtotalsAt: "bottom" } : {}), ...(order || {}), ...(other ? { other: true } : {}) };
	return Object.keys(layout).length ? layout : null;
}

// exportDefinition is the structured query the server exports: the same
// definition the grid shows, without paging. Never SQL.
export function exportDefinition(snapshot, fileName, format = "csv") {
	const { pageSize, ...definition } = snapshot;
	void pageSize;
	return { ...definition, fileName, format };
}

// shownRowsDefinition is the export of the rows on screen, with the columns on
// screen. The grid's own query may read more: hidden and restricted columns a
// calculated column needs, which must not reach a file.
export function shownRowsDefinition(format) {
	const { layoutReady, columnLayout, calculatedColumns } = state;
	return exportDefinition({ ...actions.createQuerySnapshot(), columns: shownColumnKeys({ layoutReady, columnLayout, calculatedColumns }) }, exportLabel(), format);
}

// savedViewDefinition is the export of a saved view's rows (`view`, its
// definition), as if it were on screen: its filters, sort and hidden columns,
// with the sheet's formulas and rules. It is null when the view shows no
// column: a request naming none is read as one for every column.
export function savedViewDefinition(view, format) {
	const { layoutReady, columnLayout, calculatedColumns } = state;
	const restricted = columnLayout.restricted || [];
	const { pageSize, sort, direction, thenBy, search, searchColumns, filters, unique, ...rest } = actions.createQuerySnapshot();
	void [pageSize, sort, direction, thenBy, search, searchColumns, filters, unique];
	const { unique: once, ...query } = structuredClone(view);
	const hidden = hiddenBy(view);
	for (const part of ["hidden", "newer", "added"]) delete query[part];
	const layout = hidden ? { ...columnLayout, hidden: [...new Set([...hidden, ...restricted])] } : columnLayout;
	const columns = shownColumnKeys({ layoutReady, columnLayout: layout, calculatedColumns });
	if (!columns.length) return null;
	const definition = exportDefinition({ ...rest, ...query, searchColumns: query.searchColumns.filter((key) => !restricted.includes(key)), ...(once ? { unique: true } : {}), columns }, exportLabel(), format);
	return withShownRules(withFormulasLeftOut(definition, formulasToLeaveOut()));
}

// pivotExportDefinition asks for every cell of the pivot instead of the rows.
// Custom value names travel beside the pivot, as the export's column headers.
// `shown` is the pivot as it is shown ({ measures, wholePeriods }), `columns`
// the columns of its table (and of a compared one) and `compare` the compared
// table's pivot request: with them the file leaves out the partial periods
// the pivot does, and has its value columns, named and shown as there.
export function pivotExportDefinition(pivot, fileName, format = "csv", shown = null, columns = [], compare = null, chart = null) {
	const measureNames = (pivot.measures || []).map((measure, _, measures) => numberedMeasureName(measure, measures, columns));
	const previousColumns = format === "xlsx" && (pivot.columns || []).length > 0;
	const previousRows = format === "xlsx" && (pivot.rows || []).length > 0;
	const written = shown ? exportValueColumns(shown.measures, pivot.measures, columns, compare?.measures || [], { previousColumns, previousRows }) : null;
	const values = written?.values || [];
	// The rows in the order they are shown: by value, or by labels.
	const order = shown ? exportOrder(shown, written.positions, values) : null;
	// An Excel file is laid out as shown, with Other when the pivot shows it.
	const layout = shown ? exportLayout(pivotLayout(shown), order, format === "xlsx" && otherShown(shown)) : null;
	const drawn = format === "xlsx" && written ? exportChart(chart, written.positions) : null;
	const pivotOptions = { ...(shown?.wholePeriods && leavesOutPartials({ ...pivot, wholePeriods: true }) ? { wholePeriods: true, ...(shown.latestPeriods ? { latestPeriods: shown.latestPeriods } : {}) } : {}), ...(values.length ? { values } : {}), ...(compare ? { compare } : {}), ...(layout ? { layout } : {}), ...(drawn ? { chart: drawn } : {}) };
	return { fileName, format, pivot, ...(measureNames.some(Boolean) ? { measureNames } : {}), ...(Object.keys(pivotOptions).length ? { pivotOptions } : {}) };
}

// The charts an Excel file draws; the others (scatter, KPI, waterfall) stay on screen.
export const fileChartTypes = new Set(["bar", "horizontal_bar", "stacked_bar", "line", "pie", "donut"]);

// exportChart is the chart shown with the pivot as the file draws it: its
// value by its column among those written (`positions`, by shown value).
export function exportChart(chart, positions) {
	if (!chart || !fileChartTypes.has(chart.type)) return null;
	const value = positions?.[chart.measureIndex] ?? -1;
	if (!(value >= 0)) return null;
	const title = String(chart.title || "").trim().slice(0, 200);
	// Lines over the bars, by their written columns; a value not written is left out.
	const lines = (chart.lineMeasures || []).map((index) => positions?.[index] ?? -1).filter((index) => index >= 0 && index !== value).slice(0, 4);
	return {
		type: chart.type,
		...(chart.type === "line" && chart.area ? { area: true } : {}),
		...(typeof chart.xTitle === "string" && chart.xTitle.trim() ? { xTitle: chart.xTitle.trim() } : {}),
		...(typeof chart.yTitle === "string" && chart.yTitle.trim() ? { yTitle: chart.yTitle.trim() } : {}),
		// The bounds of its axes, its colours and trendline, and, with an axis at
		// the right, that one's title and bounds.
		...Object.fromEntries(["axisMin", "axisMax", "palette", "seriesColors", "trendline", ...(chart.secondaryAxis && lines.length ? ["rightTitle", "rightMin", "rightMax"] : [])].filter((key) => chart[key] !== undefined).map((key) => [key, chart[key]])),
		value,
		...(title ? { title } : {}),
		...(lines.length ? { lines } : {}),
		...(Number.isFinite(chart.target) ? { target: chart.target } : {}),
		...(chart.sorted ? { sorted: true } : {}),
		// Rows and columns switched, as on screen; a pie has no axis to switch.
		...(chart.switched && !lines.length && !["pie", "donut"].includes(chart.type) ? { switched: true } : {}),
		// Its lines on an axis of their own at the right, as on screen.
		...(chart.secondaryAxis && lines.length ? { secondary: true } : {}),
		// Without the Other line, as on screen.
		...(chart.leaveOutOther ? { leaveOutOther: true } : {}),
		...(chart.titlePeriods ? { titlePeriods: true } : {}),
		// Its data labels, for the picture in a scheduled email.
		...(chart.showLabels ? { labels: true } : {}),
	};
}

// sheetNoteCount is how many cells of the open worksheet have a note.
export const sheetNoteCount = () => Object.values(state.notes || {}).filter((note) => noteText(note)).length;

// exportHeading names the export items: with a pivot showing they export the
// whole pivot, one line per cell, rather than the table's rows.
export const exportHeading = (pivotShowing) => (pivotShowing ? "Export full pivot" : "Export all rows");

// absentTotalsNote repeats what the file's record says of totals it lacks.
const absentTotalsNote = (body) => {
	const line = (body.record || []).find((each) => each.item === "Totals not in the file");
	return line ? ` ${line.value}.` : "";
};

// exportStartedText is the message once the download has started.
// When the matching row count is known and larger than the limit, it says the
// file is cut, since the download itself shows no sign of that.
export function exportStartedText(body, pivotShowing, formatNumber, knownRows = null, editCount = 0, onSheet = false, noteCount = 0) {
	const note = `${absentTotalsNote(body)}${editsNote(editCount, onSheet)}${notesNote(noteCount)}`;
	if (!pivotShowing && Number.isFinite(knownRows) && Number.isFinite(body.rowLimit) && knownRows > body.rowLimit) {
		return `Export started: only the first ${formatNumber(body.rowLimit)} of ${formatNumber(knownRows)} matching rows fit in one download, as ${body.fileName}. Narrow the filter to get the rest.${note}`;
	}
	if (!pivotShowing && Number.isFinite(body.rowLimit) && !Number.isFinite(knownRows)) {
		// The count is unknown, so the file may stop at the limit without a sign of it.
		return `Export started: up to ${formatNumber(body.rowLimit)} matching rows download as ${body.fileName}. If more rows match, the file stops there; use Count matches to check.${note}`;
	}
	return `Export started: every ${pivotShowing ? "pivot cell" : "matching row"}, up to ${formatNumber(body.rowLimit)}, downloads as ${body.fileName}${note}`;
}

// exportSavedText is the message once the desktop window has saved the file. It
// keeps the same warning as exportStartedText about a file that may stop at the
// row limit.
export function exportSavedText(body, pivotShowing, formatNumber, knownRows, savedName, editCount = 0, onSheet = false, noteCount = 0) {
	const note = `${absentTotalsNote(body)}${editsNote(editCount, onSheet)}${notesNote(noteCount)}`;
	if (!pivotShowing && Number.isFinite(knownRows) && Number.isFinite(body.rowLimit) && knownRows > body.rowLimit) {
		return `Saved ${savedName}: only the first ${formatNumber(body.rowLimit)} of ${formatNumber(knownRows)} matching rows fit in one export. Narrow the filter to get the rest.${note}`;
	}
	if (!pivotShowing && Number.isFinite(body.rowLimit) && !Number.isFinite(knownRows)) {
		return `Saved ${savedName}: up to ${formatNumber(body.rowLimit)} matching rows. If more rows match, the file stops there; use Count matches to check.${note}`;
	}
	return note ? `Saved ${savedName}.${note}` : `Saved ${savedName}`;
}

// exportRecordText is a plain note of where an export came from, for file types that
// cannot carry the record inside them.
export function exportRecordText(fileName, lines) {
	const width = Math.max(0, ...lines.map((line) => line.item.length));
	return [`Record of ${fileName}`, "", ...lines.map((line) => `${line.item.padEnd(width)}  ${line.value}`), ""].join("\r\n");
}

export function exportRecordFileName(fileName) {
	return `${String(fileName || "export").replace(/\.[^.]+$/, "")}-record.txt`;
}

// The most recent export's record; the file itself holds it for Excel and Parquet.
let lastRecord = null;

function saveExportRecord() {
	if (!lastRecord) return;
	const link = document.createElement("a");
	link.href = URL.createObjectURL(new Blob([exportRecordText(lastRecord.fileName, lastRecord.lines)], { type: "text/plain" }));
	link.download = exportRecordFileName(lastRecord.fileName);
	link.click();
	URL.revokeObjectURL(link.href);
	actions.showToast("Saved the export record");
}

// The typed cells of the active worksheet, as lines for the edits file.
export function currentEdits() {
	const labels = Object.fromEntries((state.availableColumns || []).map((column) => [column.key, column.label || column.key]));
	return describeEdits({ formulas: state.formulas, values: state.values }, state.worksheetName, labels);
}

function exportEdits() {
	const edits = currentEdits();
	if (!edits.length) {
		actions.showToast("There are no typed cells to export");
		return;
	}
	const link = document.createElement("a");
	link.href = URL.createObjectURL(new Blob([editsCsv(edits)], { type: "text/csv" }));
	link.download = editsFileName(state.worksheetName);
	link.click();
	URL.revokeObjectURL(link.href);
	const what = `${number.format(edits.length)} typed ${edits.length === 1 ? "cell" : "cells"}`;
	recordExport(`Exported ${what} as CSV`, link.download);
	actions.showToast(`${what} exported`);
}

// exportAll asks the server for a one-time download link and lets the browser
// stream the file to disk, so no rows pass through page memory.
// Each "Export all rows" menu item names its file type; all of them wait while
// one export is starting.
function setExporting(busy) {
	for (const item of elements.exportAllItems) setUnavailable(item, busy ? "An export is starting. Wait for it to begin." : "");
}

// exportLabel names the file for the table and view on screen.
export function exportLabel() {
	const filtered = Boolean(state.search) || (state.filters || []).length > 0;
	return exportFileLabel({ worksheetName: state.worksheetName, source: state.source, filtered });
}

// shownPivotDefinition is the export of the pivot as it is shown, with the
// values of a table it is compared with, when its fields match there.
async function shownPivotDefinition(format, chart = exportedChart()) {
	// Of the figures shown: a pivot out of date is not built again for its file.
	const request = pivotRequest(shownScope(state));
	const compared = await comparedPivot(request, undefined, state.pivotResult);
	// The file joins a compared table on every field; one that matches only the
	// outer row fields is left out of it (the schedule form says so).
	const usable = compared && !compared.problem && !compared.missing ? compared : null;
	const definition = pivotExportDefinition(request, exportLabel(), format, state.pivot, [...state.availableColumns, ...(usable?.columns || [])], usable?.request || null, format === "xlsx" ? chart : null);
	const reason = !compared || usable ? "" : compared.problem || `${compared.name} ${compared.missing}`;
	return reason ? { ...definition, comparedLeftOut: { table: otherTableName(comparedSource(state.pivot)), reason } } : definition;
}

// currentExportDefinition is what Export all rows would send for the view or
// pivot that is showing, for a scheduled export; null on a blank sheet, which
// has no table to read.
// withLeftOut adds to an export's definition how many cell notes, typed
// cells and restricted columns of the sheet the file leaves out, for the
// file's record to say so. `restricted` is their count, or their keys, which
// the record and a scheduled run's email name them by.
export function withLeftOut(definition, notes, typed, restricted = 0) {
	const out = { ...definition };
	if (notes > 0) out.notesLeftOut = notes;
	if (typed > 0) out.typedLeftOut = typed;
	const keys = Array.isArray(restricted) ? restricted : [];
	const count = Array.isArray(restricted) ? restricted.length : restricted;
	if (count > 0) out.restrictedLeftOut = count;
	if (keys.length) out.restrictedColumns = [...keys];
	return out;
}

// withHidden names the hidden columns a file of rows is without, for its
// record and a scheduled run's email to say so. Restricted ones are told as
// restricted, and a pivot's file has its fields, hidden or not.
export function withHidden(definition, layout) {
	const hidden = definition.pivot ? [] : (layout?.hidden || []).filter((key) => !layout.restricted?.includes(key) && !definition.columns?.includes(key));
	const { hiddenColumns, ...rest } = definition;
	return hidden.length ? { ...rest, hiddenColumns: hidden } : rest;
}

// withSheetLeftOut is an export's definition with what the open sheet keeps
// from it: its notes, `typed` typed cells, and the columns restricted in its
// table and in one its pivot is compared with.
export function withSheetLeftOut(definition, typed) {
	const out = withHidden(withLeftOut(withTakenOut(definition), sheetNoteCount(), typed, restrictedColumnKeys()), state.columnLayout);
	const compared = definition.pivotOptions?.compare?.source;
	const keys = compared ? [...sharedRestrictions(state.worksheets, compared)] : [];
	return keys.length ? { ...out, restrictedCompared: keys } : out;
}

// restrictedCount is how many of the sheet's columns are restricted.
export const restrictedCount = () => state.columnLayout?.restricted?.length || 0;

// restrictedColumnKeys are the sheet's restricted columns, by key.
export const restrictedColumnKeys = () => [...(state.columnLayout?.restricted || [])];

export async function currentExportDefinition(format = "csv", chart = undefined) {
	if (!state.page || isBlankSheetSource(state.source)) return null;
	const pivotShowing = Boolean(state.pivotResult && pivotActive());
	return withShownRules(withFormulasLeftOut(pivotShowing
		? await shownPivotDefinition(format, chart)
		: shownRowsDefinition(format), formulasToLeaveOut()));
}

// withShownRules adds the conditional formatting of what is showing, for an
// Excel file to carry and other files' records to name. A pivot's value is
// known to the file by its place there: one written as plain values (a moving
// average) is not what its rule colours.
export function withShownRules(definition) {
	if (!definition) return definition;
	const pivot = Boolean(definition.pivot);
	const shown = pivot ? pivotRuleColumns() : [...(state.page?.columns || []), ...(state.availableColumns || [])];
	const byKey = new Map(shown.map((column, index) => [column.key, { ...column, index }]));
	const rules = activeRules().filter((rule) => byKey.has(rule.column));
	if (!rules.length) return definition;
	let measureOf = null;
	if (pivot) {
		const values = definition.pivotOptions?.values || [];
		const measures = state.pivot?.measures || [];
		const { positions } = exportValueColumns(measures, definition.pivot.measures, state.availableColumns, definition.pivotOptions?.compare?.measures || [], { previousColumns: definition.format === "xlsx" && (definition.pivot.columns || []).length > 0, previousRows: definition.format === "xlsx" && (definition.pivot.rows || []).length > 0 });
		measureOf = (key) => {
			const index = shown.length === measures.length ? byKey.get(key).index : -1;
			const place = positions[index] ?? -1;
			const shownAs = measures[index]?.showAs;
			return place >= 0 && place < values.length && (!shownAs || shownAs === "normal" || values[place].kind) ? place : -1;
		};
	}
	return { ...definition, conditionalFormats: fileRules(rules, { columns: (definition.columns || []).filter((key) => !restrictedColumnKeys().includes(key)), measureOf, labelOf: (key) => byKey.get(key)?.label || key }) };
}

// formulasToLeaveOut are the calculated columns a file's record names
// without their formulas: restricted ones, and those built from a
// restricted column, whose formula would show how (a pay band's cut-offs).
function formulasToLeaveOut() {
	const restricted = restrictedKeys(state.columnLayout);
	return new Set([...restricted, ...derivedFromRestricted(state.calculatedColumns, state.columnLayout).map((column) => column.key)]);
}

// withFormulasLeftOut marks those calculated columns in an export's
// definition, for the server to leave their formulas out of the record.
export function withFormulasLeftOut(definition, keys) {
	if (!definition || !keys?.size) return definition;
	const mark = (columns) => columns.map((column) => (keys.has(column.key) ? { ...column, formulaLeftOut: true } : column));
	const out = { ...definition };
	if (Array.isArray(out.calculatedColumns)) out.calculatedColumns = mark(out.calculatedColumns);
	if (Array.isArray(out.pivot?.calculatedColumns)) out.pivot = { ...out.pivot, calculatedColumns: mark(out.pivot.calculatedColumns) };
	return out;
}

async function exportAll(format = "csv") {
	if (!state.page || elements.exportAllItems.some((item) => isUnavailable(item))) return;
	// A blank sheet has no table to read every row of; Export view as CSV has all of it.
	if (isBlankSheetSource(state.source)) {
		actions.showToast("A blank sheet has no Snowflake table to export. Use Export view as CSV, which has every cell and no charts.");
		return;
	}
	const pivotShowing = Boolean(state.pivotResult && pivotActive());
	setExporting(true);
	try {
		const definition = withShownRules(withFormulasLeftOut(pivotShowing
			? await shownPivotDefinition(format)
			: shownRowsDefinition(format), formulasToLeaveOut()));
		// An Excel file lists the typed cells on a second sheet; other files cannot.
		const typed = currentEdits();
		const onSheet = format === "xlsx" && !pivotShowing && typed.length > 0 && typed.length <= maxSheetEdits;
		if (onSheet) definition.edits = typed;
		// Cell notes, and typed cells the file does not list, live in the
		// workbook: the file's record says they are left out.
		const notes = sheetNoteCount();
		Object.assign(definition, withSheetLeftOut(definition, onSheet ? 0 : typed.length));
		// An Excel file's sheet is named as the worksheet tab is.
		const tab = String(state.worksheetName || "").trim();
		if (format === "xlsx" && tab) definition.sheet = tab;
		// More rows than a direct download holds may be prepared in Snowflake.
		const choice = await chooseExport(format, pivotShowing);
		if (choice === "cancel") return;
		if (choice === "prepare") {
			await prepareExport(definition);
			return;
		}
		const response = await scopedFetch("/api/v1/exports", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(definition),
		});
		const body = await response.json().catch(() => ({}));
		if (!response.ok) {
			actions.showToast(body.error || "The export could not be started");
			return;
		}
		if (Array.isArray(body.record) && body.record.length) {
			lastRecord = { fileName: body.fileName, lines: body.record };
		}
		const knownRows = exportRows({ filtered: matchingFiltered(), matching: currentMatching(), tableRows: state.exactCount });
		const formatRows = (value) => number.format(value);
		const outcome = await saveDownload(`/api/v1/exports/${encodeURIComponent(body.id)}/download`, body.fileName || "export.csv", {
			savedMessage: (name) => exportSavedText(body, pivotShowing, formatRows, knownRows, name, typed.length, onSheet, notes),
		});
		// The desktop window reports its own result once the file is saved, or
		// says nothing if the person cancelled; only a browser download "starts".
		// A file of rows only is offered its record, which the others hold.
		const record = ["csv", "tsv", "jsonl"].includes(format) && lastRecord?.fileName === body.fileName ? [{ label: "Save its record", run: saveExportRecord }] : [];
		if (outcome === "started") actions.showToast(exportStartedText(body, pivotShowing, formatRows, knownRows, typed.length, onSheet, notes), ...record);
		// Snowflake's query for it is listed by the server; this says a file was made.
		if (outcome === "started" || outcome === "saved") recordExport(`Exported ${pivotShowing ? "the pivot" : "all rows"} as ${String(format).toUpperCase()}`, body.fileName || "");
	} catch {
		actions.showToast("The export could not be started");
	} finally {
		setTimeout(() => setExporting(false), 1500);
	}
}

export function registerExportEvents() {
	elements.export.addEventListener("click", exportCSV);
	elements.exportEdits?.addEventListener("click", exportEdits);
	elements.exportRecord?.addEventListener("click", saveExportRecord);
	for (const item of elements.exportAllItems) item.addEventListener("click", () => exportAll(item.dataset.exportFormat));
	// The heading says what the items export each time the menu opens.
	elements.fileMenu?.addEventListener("toggle", () => {
		if (elements.exportEdits) {
			// It keeps its place in the menu, so the items below it never move.
			const count = currentEdits().length;
			elements.exportEdits.hidden = false;
			elements.exportEdits.textContent = count ? `Export edits as CSV (${number.format(count)})` : "Export edits as CSV";
			setUnavailable(elements.exportEdits, count ? "" : "No cell on this sheet has a typed value");
		}
		if (elements.exportRecord) {
			elements.exportRecord.hidden = false;
			setUnavailable(elements.exportRecord, lastRecord ? "" : "Export a file first: its record says what it held and how");
		}
		if (elements.exportAllHeading) elements.exportAllHeading.textContent = exportHeading(Boolean(state.pivotResult && pivotActive()));
	});
}
