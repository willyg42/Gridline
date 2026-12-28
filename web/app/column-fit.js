// Fitting default column widths to what they hold. The server's default widths
// cut off names such as "Business date"; the first time a column of a table is
// drawn, it is widened to fit its header and the values drawn with it, up to a
// limit. Columns are drawn only as they scroll into view, so each is measured
// when it first appears. Widths a person set by dragging always win, and
// fitted widths are not saved: they belong to this window's view of the table,
// like the page itself.
import { state } from "./state.js";
import { gridScale } from "./zoom.js";
import { withoutCutPadding } from "./cut-column.js";

export const maximumFittedWidth = 360;
// Room for the sort arrow, so sorting a fitted column does not cut its name.
const sortArrowRoom = 14;

// fittedWidths decides the widths: measured maps a column key to the width its
// header and its values need. Only columns that need more than they have, and
// that were not sized by hand, are returned.
export function fittedWidths({ columns, handSet = {}, measured, maximum = maximumFittedWidth }) {
	const widths = {};
	for (const column of columns) {
		if (handSet[column.key]) continue;
		const need = measured.get(column.key) || 0;
		const width = Math.min(Math.max(column.width, Math.ceil(need)), Math.max(column.width, maximum));
		if (width > column.width) widths[column.key] = width;
	}
	return widths;
}

// fitKey names the table a fit belongs to: the worksheet and its source.
export function fitKey() {
	return `${state.activeWorksheetId}|${state.source || ""}`;
}

// currentFittedWidths are the fitted widths for the table on screen, if any.
export function currentFittedWidths() {
	return state.columnFit?.key === fitKey() ? state.columnFit.widths : {};
}

// measureGrid reads, from the drawn grid, the width each of the given columns
// needs: its header's full name with the header's controls, and its widest
// drawn value.
// measureGrid measures with the right-edge column's extra padding lifted
// (see cut-column.js), which is not part of its values.
function measureGrid(grid, keys) {
	return withoutCutPadding(() => measureDrawn(grid, keys));
}

function measureDrawn(grid, keys) {
	const measured = new Map();
	const need = (key, width) => measured.set(key, Math.max(measured.get(key) || 0, width));
	// The width of what an element holds, however wide the element is drawn
	// (scrollWidth never reports less than the element's own width).
	const contentWidth = (element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		// The fill handle and a conditional-format icon (drawn in the cell's
		// padding) are not part of the value.
		const handle = element.querySelector(".fill-handle");
		if (handle) range.setEndBefore(handle);
		const icon = element.querySelector(".cf-icon");
		if (icon && (!handle || icon.compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING)) range.setEndBefore(icon);
		// Measured on screen, so divided by the zoom for the grid's own pixels.
		return range.getBoundingClientRect().width / gridScale();
	};
	for (const header of grid.querySelectorAll("thead th[data-column-key]")) {
		const label = header.querySelector(".column-label");
		if (!label || !keys.has(header.dataset.columnKey)) continue;
		// Everything in the header but the name (letter, filter button, padding) stays.
		const controls = header.offsetWidth - label.clientWidth;
		need(header.dataset.columnKey, controls + contentWidth(label) + sortArrowRoom);
	}
	for (const cell of grid.querySelectorAll("tbody td[data-column-key]")) {
		if (!keys.has(cell.dataset.columnKey)) continue;
		const padding = cell.offsetWidth - cell.clientWidth + parseFloat(getComputedStyle(cell).paddingLeft) + parseFloat(getComputedStyle(cell).paddingRight);
		need(cell.dataset.columnKey, contentWidth(cell) + padding);
	}
	return measured;
}

// widthToFit is the width one column needs for its header and the values drawn
// in it, for a double-click on its border.
export function widthToFit(grid, key) {
	if (typeof grid?.querySelectorAll !== "function") return 0;
	return Math.ceil(measureGrid(grid, new Set([key])).get(key) || 0);
}

// fitNewColumns fits the drawn columns of the table on screen that have not been
// measured yet, then calls relayout to redraw if any width changed, and says so.
export function fitNewColumns(grid, relayout) {
	if (!state.page || state.pivotResult || typeof grid?.querySelectorAll !== "function") return false;
	const key = fitKey();
	if (state.columnFit?.key !== key) state.columnFit = { key, widths: {}, measured: new Set() };
	const fit = state.columnFit;
	const drawn = new Set([...grid.querySelectorAll("thead th[data-column-key]")].map((header) => header.dataset.columnKey));
	// A column sized by hand is left for later: if its width is reset, it is fitted then.
	// Calculated columns are fitted too: their heading carries the fx and filter
	// buttons, and at the default width the name was cut to nothing but its letter.
	const handSet = state.columnLayout?.widths || {};
	const columns = state.page.columns.filter((column) => !handSet[column.key] && drawn.has(column.key) && !fit.measured.has(column.key));
	if (!columns.length) return false;
	const widths = fittedWidths({ columns, handSet, measured: measureGrid(grid, new Set(columns.map((column) => column.key))) });
	for (const column of columns) fit.measured.add(column.key);
	// Back on a sheet, its rows are drawn as they were, already at their fitted
	// widths: those are kept as this fit's, or the next change to the columns
	// (a calculated column added) would shrink them to the default.
	const defaults = new Map((state.availableColumns || []).map((column) => [column.key, column.width]));
	for (const column of columns) if (!widths[column.key] && column.width > (defaults.get(column.key) ?? column.width)) fit.widths[column.key] = column.width;
	Object.assign(fit.widths, widths);
	if (!Object.keys(widths).length) return false;
	relayout();
	return true;
}

// growColumns widens columns of default width for the numbers just drawn in
// them (`needs`: the width each column needs, by key), up to the usual limit,
// and calls relayout if any changed. A width set by hand stays.
export function growColumns(needs, relayout) {
	const widths = fittedWidths({ columns: state.page.columns, handSet: state.columnLayout?.widths || {}, measured: needs });
	if (!Object.keys(widths).length) return false;
	const key = fitKey();
	if (state.columnFit?.key !== key) state.columnFit = { key, widths: {}, measured: new Set() };
	Object.assign(state.columnFit.widths, widths);
	relayout();
	return true;
}
