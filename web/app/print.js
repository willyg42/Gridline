// Print (Ctrl+P): a page setup dialog, then a print-only copy of what the grid
// shows. The copy is built from rows already in the browser (the loaded page,
// or the selection within it, or the drawn pivot), so printing never reads
// more from Snowflake. Values look as they do in the grid: number formats,
// conditional formats and "null" markers, in the light theme whatever the
// screen uses. The browser's print dialog then prints it or saves a PDF. A
// print started from the browser's own menu gets the same copy, with the
// worksheet's saved page setup.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { setCellContent } from "./grid-render.js";
import { columnDecimals } from "./column-decimals.js";
import { formatForCell, formulaForCell, getCellValue, valueForCell } from "./cell-values.js";
import { conditionalPainter } from "./conditional-format.js";
import { loadedPart, selectionBounds, selectionLinedUp, severalAreas } from "./grid-selection.js";
import { showsNullMarker } from "./loading-model.js";
import { activeConnectedTable, activeWorksheet } from "./workbook-access.js";
import { currentMatching, matchingFiltered } from "./row-count.js";
import { fitScale, orientationFor, pageFitScale, pageRule, printScopeNote, printSubtitle, savedPrint, validPrint } from "./print-model.js";
import { showToast } from "./toast.js";
import { isFigure } from "./number-fit.js";
import { pivotHeadingsForPrint, pivotRowsForPrint } from "./pivot-window.js";

const rowNumberWidth = 48;

// selectionScope is the selected block within the loaded rows, or null when
// one cell (or nothing) is selected. `selectedRows` counts the whole
// selection, which can run past the loaded page.
function selectionScope() {
	if (state.pivotResult || !state.page?.rows?.length || !state.selection) return null;
	if (severalAreas()) return areasScope();
	const bounds = selectionBounds();
	if (!bounds) return null;
	const rows = bounds.endRow - bounds.startRow + 1;
	const columns = bounds.endColumn - bounds.startColumn + 1;
	if (rows * columns <= 1) return null;
	const span = state.selection.span;
	const wholeColumns = state.selection.mode === "columns" || state.selection.mode === "all";
	const selectedRows = wholeColumns ? totalRows() : span ? span.to - span.from + 1 : rows;
	return { ...bounds, rows, columns, selectedRows, wholeColumns };
}

// areasScope is the same for several areas that line up, printed side by side
// as Copy puts them, with `columnIndexes` and `rowIndexes` the ones printed.
function areasScope() {
	const block = selectionLinedUp();
	if (!block) return null;
	const wholeColumns = block.rows[0].to === Infinity;
	const parts = block.rows.map(loadedPart).filter(({ startRow, endRow }) => endRow >= startRow);
	if (!parts.length) return null;
	const rowIndexes = new Set(parts.flatMap(({ startRow, endRow }) => Array.from({ length: endRow - startRow + 1 }, (_, index) => startRow + index)));
	const selectedRows = wholeColumns ? totalRows() : block.rows.reduce((total, { from, to }) => total + to - from + 1, 0);
	return { startRow: parts[0].startRow, endRow: parts.at(-1).endRow, rows: rowIndexes.size, columns: block.columns.length, selectedRows, wholeColumns, rowIndexes, columnIndexes: new Set(block.columns) };
}

function loadedRange() {
	const numbers = state.pageRowNumbers || [];
	return { first: numbers[0] ?? 1, last: numbers.at(-1) ?? 0 };
}

function totalRows() {
	if (matchingFiltered()) return currentMatching().rows ?? null;
	return state.exactCount ?? null;
}

function describeScope(useSelection) {
	const { first, last } = loadedRange();
	const charts = state.pivotResult && elements.printCharts.checked ? chartCards().length : 0;
	const apart = !state.pivotResult && state.page?.rows?.length && severalAreas() && !selectionScope() ? "The selected areas cannot be printed together: they cover different rows and columns. " : "";
	const note = apart + printScopeNote({ pivot: Boolean(state.pivotResult), charts, loadedRows: state.page?.rows?.length || 0, first, last, total: totalRows(), selection: useSelection ? selectionScope() : null });
	// Only a pivot's charts print; those of a blank sheet's cells do not.
	return !state.pivotResult && chartCards().length ? `${note} Charts on this sheet are not printed: ⤓ on a chart copies or saves it as a picture.` : note;
}

function settingsFromForm() {
	return validPrint({
		paper: elements.printPaper.value,
		orientation: elements.printOrientation.value,
		fit: elements.printFit.value,
		headings: elements.printHeadings.checked,
		gridlines: elements.printGridlines.checked,
		rowNumbers: elements.printRowNumbers.checked,
		title: elements.printTitle.checked,
		charts: elements.printCharts.checked,
	});
}

// printBlockedReason says why Ctrl+P does nothing now: another dialog is open,
// or a cell is being typed into (its edit is not yet in the grid). "" when
// printing can start.
export function printBlockedReason(page = document) {
	if (page.querySelector?.("dialog:modal")) return "dialog";
	const active = page.activeElement;
	const typing = active && (active.isContentEditable || ["INPUT", "TEXTAREA"].includes(active.tagName));
	if (typing && (active === elements.formula || active.closest?.("#gridWrap"))) return "editing";
	return "";
}

// printFromShortcut is Ctrl+P: the dialog, unless something else has the keyboard.
export function printFromShortcut() {
	const blocked = printBlockedReason();
	if (blocked === "editing") showToast("Finish editing the cell first (Enter or Escape), then print");
	if (!blocked) openPrintDialog();
}

export function openPrintDialog() {
	if (!state.pivotResult && !state.page?.rows?.length) {
		showToast("There are no rows to print yet");
		return;
	}
	const settings = validPrint(state.print);
	elements.printPaper.value = settings.paper;
	elements.printOrientation.value = settings.orientation;
	elements.printFit.value = settings.fit;
	elements.printHeadings.checked = settings.headings;
	elements.printGridlines.checked = settings.gridlines;
	elements.printRowNumbers.checked = settings.rowNumbers;
	elements.printTitle.checked = settings.title;
	elements.printCharts.checked = settings.charts;
	elements.printChartsLabel.hidden = !state.pivotResult || chartCards().length === 0;
	const selection = selectionScope();
	elements.printScopeFieldset.hidden = !selection;
	elements.printScopeSelection.checked = Boolean(selection);
	elements.printScopeLoaded.checked = !selection;
	updateScopeNote();
	elements.printDialog.showModal();
	elements.printSubmit.focus();
}

function updateScopeNote() {
	elements.printScopeNote.textContent = describeScope(!elements.printScopeFieldset.hidden && elements.printScopeSelection.checked);
}

// detailTable copies the loaded rows (or the selected block) as the grid
// shows them.
function detailTable(settings, useSelection) {
	const scope = useSelection ? selectionScope() : null;
	const columns = state.page.columns.map((column, index) => ({ column, index })).filter(({ index }) => !scope || (scope.columnIndexes ? scope.columnIndexes.has(index) : index >= scope.startColumn && index <= scope.endColumn));
	const rowIndexes = state.page.rows.map((_, index) => index).filter((index) => !scope || (scope.rowIndexes ? scope.rowIndexes.has(index) : index >= scope.startRow && index <= scope.endRow));
	const table = document.createElement("table");
	table.className = "print-table";
	const widths = [...(settings.rowNumbers ? [rowNumberWidth] : []), ...columns.map(({ column }) => column.width || 120)];
	const colgroup = document.createElement("colgroup");
	for (const width of widths) {
		const col = document.createElement("col");
		col.style.width = `${width}px`;
		colgroup.append(col);
	}
	const head = document.createElement("thead");
	const headRow = document.createElement("tr");
	if (settings.rowNumbers) headRow.append(Object.assign(document.createElement("th"), { className: "print-row-number", textContent: "#" }));
	for (const { column } of columns) {
		const heading = document.createElement("th");
		heading.textContent = column.label ?? column.key;
		heading.className = column.type;
		headRow.append(heading);
	}
	head.append(headRow);
	const body = document.createElement("tbody");
	const paint = conditionalPainter();
	const figures = [];
	for (const rowIndex of rowIndexes) {
		const row = document.createElement("tr");
		if (settings.rowNumbers) row.append(Object.assign(document.createElement("td"), { className: "print-row-number", textContent: number.format(state.pageRowNumbers[rowIndex] ?? rowIndex + 1) }));
		for (const { column, index } of columns) {
			const cell = document.createElement("td");
			cell.className = column.type;
			const formula = formulaForCell(rowIndex, index);
			const value = getCellValue(rowIndex, index);
			const showingFormula = state.showFormulas && Boolean(formula);
			if (showingFormula) cell.textContent = formula.expression;
			else setCellContent(cell, value, column.type, column.format, formatForCell(rowIndex, index), Boolean(column.calculated), columnDecimals(column));
			if (showsNullMarker(value, { formula: Boolean(formula), overlay: valueForCell(rowIndex, index).found, calculated: Boolean(column.calculated), showingFormula })) {
				cell.classList.add("null-value");
				cell.textContent = "null";
			}
			paint?.(cell, column, value);
			row.append(cell);
			if (isFigure(value, cell.textContent, column.type, formatForCell(rowIndex, index))) figures.push(cell);
		}
		body.append(row);
	}
	table.append(colgroup, head, body);
	const first = scope ? state.pageRowNumbers[scope.startRow] : loadedRange().first;
	const last = scope ? state.pageRowNumbers[scope.endRow] : loadedRange().last;
	return { table, first, last, figures };
}

// pivotTable copies the drawn pivot, which is already bounded by its cell
// limit. Copies carry no event handlers; the drill and open/close buttons are
// left out (a toggle keeps its space, so labels stay lined up), and so is the
// "#" column unless row numbers are asked for.
function pivotTable(settings) {
	const table = document.createElement("table");
	table.className = "print-table print-pivot";
	const head = document.createElement("thead");
	head.append(...pivotHeadingsForPrint());
	const body = document.createElement("tbody");
	body.append(...pivotRowsForPrint());
	for (const cell of [...head.querySelectorAll("th"), ...body.querySelectorAll("td")]) {
		for (const attribute of ["style", "tabindex", "id", "aria-selected"]) cell.removeAttribute(attribute);
	}
	for (const drill of body.querySelectorAll(".pivot-drill")) drill.remove();
	for (const toggle of body.querySelectorAll("button")) {
		const space = document.createElement("span");
		space.className = "pivot-toggle-space";
		toggle.replaceWith(space);
	}
	if (!settings.rowNumbers) for (const row of [...head.children, ...body.children]) row.querySelector(":scope > .row-number")?.remove();
	table.append(head, body);
	return { table };
}

// chartCards are the pivot's charts as drawn in the chart dock (drawn even
// while the dock is collapsed).
function chartCards() {
	return [...(elements.chartCards?.querySelectorAll(":scope > .chart-card") || [])];
}

// printCharts copies the drawn charts: each keeps its size and look, without
// its buttons or resize handle, and none is split across pages.
function printCharts() {
	const holder = document.createElement("div");
	holder.className = "print-charts";
	for (const card of chartCards()) {
		const copy = card.cloneNode(true);
		copy.classList.remove("selected");
		copy.classList.add("print-chart");
		copy.removeAttribute("tabindex");
		copy.removeAttribute("id");
		for (const control of copy.querySelectorAll("button, .chart-resize-handle")) control.remove();
		holder.append(copy);
	}
	return holder.children.length ? holder : null;
}

let restoreTheme = null;

// printInLightTheme switches the page to the light theme until printing ends,
// so badges, format colours and charts print as they do on white paper.
function printInLightTheme() {
	if (restoreTheme) return;
	const root = document.documentElement;
	const before = root.getAttribute("data-theme");
	root.setAttribute("data-theme", "light");
	restoreTheme = () => {
		if (before === null) root.removeAttribute("data-theme");
		else root.setAttribute("data-theme", before);
		restoreTheme = null;
	};
}

// buildPrintView makes the print-only copy, measures it as it will print, and
// sets the shrink and the @page rule from that width.
export function buildPrintView(settings, useSelection = false) {
	const pivot = Boolean(state.pivotResult);
	const built = pivot ? pivotTable(settings) : detailTable(settings, useSelection);
	const view = document.createElement("div");
	view.id = "printView";
	view.className = ["print-view", settings.gridlines ? "print-gridlines" : "", settings.headings ? "print-repeat-headings" : ""].filter(Boolean).join(" ");
	if (settings.title) {
		const table = activeConnectedTable();
		const sheet = activeWorksheet();
		const title = document.createElement("h1");
		title.className = "print-title";
		title.textContent = [table?.name || table?.source || "", sheet?.name || ""].filter(Boolean).join(" — ");
		const subtitle = document.createElement("p");
		subtitle.className = "print-subtitle";
		subtitle.textContent = printSubtitle({ firstRow: built.first ?? 1, lastRow: built.last ?? 0, totalRows: useSelection ? null : totalRows(), search: state.search, filters: state.filters.length, pivot });
		view.append(title, subtitle);
	}
	const holder = document.createElement("div");
	holder.className = "print-table-holder";
	holder.append(built.table);
	view.append(holder);
	const charts = pivot && settings.charts ? printCharts() : null;
	if (charts) view.append(charts);
	// Measured off screen with the print styles, which also apply to the copy on screen.
	view.classList.add("print-measuring");
	document.body.append(view);
	const width = Math.ceil(built.table.getBoundingClientRect().width);
	const widest = charts ? Math.max(...[...charts.children].map((card) => Math.ceil(card.getBoundingClientRect().width))) : 0;
	const height = Math.ceil(view.getBoundingClientRect().height);
	// A number its column has no room for prints as #####, as it shows; all are
	// measured before any is changed, so the copy is laid out once.
	const cut = (built.figures || []).filter((cell) => cell.scrollWidth > cell.clientWidth);
	for (const cell of cut) cell.textContent = "#####";
	view.classList.remove("print-measuring");
	if (settings.fit === "page") {
		// One page: everything shrinks together, as far across and down as it must.
		const across = Math.max(width, widest);
		const orientation = orientationFor(settings, across);
		const scale = pageFitScale(settings, across, height, orientation);
		if (scale < 1) view.style.zoom = String(scale);
		return { view, rule: pageRule(settings.paper, orientation), orientation, scale, width };
	}
	const orientation = orientationFor(settings, width);
	const scale = fitScale(settings, width, orientation);
	if (scale < 1) holder.style.zoom = String(scale);
	// A chart wider than the page shrinks to fit it, whatever the table's fit.
	if (charts) {
		const chartScale = fitScale({ ...settings, fit: "width" }, widest, orientation);
		if (chartScale < 1) charts.style.zoom = String(chartScale);
	}
	return { view, rule: pageRule(settings.paper, orientation), orientation, scale, width };
}

function removePrintView() {
	document.getElementById("printView")?.remove();
	document.getElementById("printPageRule")?.remove();
	restoreTheme?.();
}

// preparePrint puts the copy and its page rule in the page.
function preparePrint(settings, useSelection) {
	removePrintView();
	printInLightTheme();
	const { rule } = buildPrintView(settings, useSelection);
	const style = document.createElement("style");
	style.id = "printPageRule";
	style.textContent = `@media print { ${rule} }`;
	document.head.append(style);
}

function onSubmit(event) {
	event.preventDefault();
	const settings = settingsFromForm();
	const saved = savedPrint(settings);
	if (JSON.stringify(saved) !== JSON.stringify(state.print ?? null)) {
		state.print = saved;
		actions.persistWorkbook();
	}
	const useSelection = !elements.printScopeFieldset.hidden && elements.printScopeSelection.checked;
	elements.printDialog.close();
	preparePrint(settings, useSelection);
	window.print();
}

// A print from the browser's own menu: the loaded rows (or the pivot) with
// the worksheet's saved page setup, rather than a blank page.
function onBeforePrint() {
	if (document.getElementById("printView")) return;
	if (!state.pivotResult && !state.page?.rows?.length) return;
	preparePrint(validPrint(state.print), false);
}

export function registerPrint() {
	elements.printForm.addEventListener("submit", onSubmit);
	elements.printCancel.addEventListener("click", () => elements.printDialog.close());
	elements.printScopeLoaded.addEventListener("change", updateScopeNote);
	elements.printScopeSelection.addEventListener("change", updateScopeNote);
	elements.printCharts.addEventListener("change", updateScopeNote);
	elements.printButton.addEventListener("click", openPrintDialog);
	window.addEventListener("beforeprint", onBeforePrint);
	window.addEventListener("afterprint", removePrintView);
}
