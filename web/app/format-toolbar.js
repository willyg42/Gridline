// The formatting toolbar: showing the selection's number format, alignment and
// decimals, applying or clearing a format on the selected range.
import { commonFormatValue, maximumCellDecimals, mergeCellFormat } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { cellsText, number, shownDecimals } from "./format.js";
import { cellShownText } from "./grid-render.js";
import { adjustCodeDecimals, decimalsOf, parseFormatCode, presetCodes, presetFor, presetLabels } from "./number-format-code.js";
import { showToast } from "./toast.js";
import { columnFormatFor, columnFormatKey, formatForCell, formulaCellKey, getCellValue, ownFormatForCell } from "./cell-values.js";
import { overlayKeysOfColumn } from "./calculated-column-model.js";
import { activeFormulaTarget, commitEditAction } from "./cell-edits.js";
import { selectedCellCount, selectedCells, selectionBounds, severalAreas, wholeColumnsSelected } from "./grid-selection.js";
import { refuseEdit } from "./protection.js";
import { loadSelectionFirst } from "./selection-rows.js";
import { formatPivotValues } from "./pivot-value-format.js";
import { setLiveText } from "./live-text.js";

// setFormattingControlsDisabled turns the formatting controls off with a
// reason, or on again with an empty one.
export function setFormattingControlsDisabled(reason) {
	for (const control of [elements.numberFormat, elements.formatCode, elements.decreaseDecimals, elements.increaseDecimals, elements.clearFormatting, ...elements.alignmentButtons]) setUnavailable(control, reason || "");
}

export function renderFormattingToolbar(bounds = selectionBounds()) {
	const cells = selectedCellCount(bounds);
	const columnKeys = wholeColumnKeys(bounds);
	if (cells > 10000 && !columnKeys) {
		setFormattingControlsDisabled("Select at most 10,000 cells to format them");
		elements.numberFormat.value = "mixed";
		setLiveText(elements.formattingStatus, "Selection exceeds the 10,000-cell format limit");
		showAlignment("");
		return;
	}
	setFormattingControlsDisabled("");
	const formats = cells > 10000 ? columnKeys.map(columnFormatFor) : selectedCells(bounds).map(({ row, column }) => formatForCell(row, column));
	const numberFormat = commonFormatValue(formats, "numberFormat", "automatic");
	const alignment = commonFormatValue(formats, "alignment", "default");
	const decimals = commonFormatValue(formats, "decimals", "default");
	const code = numberFormat === "custom" ? commonFormatValue(formats, "code", "") : "";
	const preset = code && code !== "mixed" ? presetFor(code) : "";
	elements.numberFormat.value = code === "mixed" ? "mixed" : preset || numberFormat;
	showFormatCodeBox(numberFormat === "custom" && !preset && code !== "mixed", code);
	showAlignment(alignment);
	const explicitlyFormatted = formats.filter(Boolean).length;
	if (!explicitlyFormatted) setLiveText(elements.formattingStatus, "Source defaults");
	else if ([numberFormat, alignment, decimals, code].includes("mixed")) setLiveText(elements.formattingStatus, "Mixed formatting");
	else {
		const parts = [numberFormat === "automatic" ? "Automatic" : numberFormat === "custom" ? presetLabels[preset] || "Custom" : numberFormat[0].toUpperCase() + numberFormat.slice(1)];
		if (decimals !== "default" && numberFormat !== "custom") parts.push(`${decimals} decimal${decimals === 1 ? "" : "s"}`);
		if (alignment !== "default") parts.push(`${alignment} aligned`);
		setLiveText(elements.formattingStatus, parts.join(" · "));
	}
}

// showFormatCodeBox shows the custom code box while a custom format is in use. While the person is
// typing in it, it stays as it is: the grid is drawn again as it scrolls or loads.
function showFormatCodeBox(visible, code) {
	if (!elements.formatCode.hidden && document.activeElement === elements.formatCode) {
		elements.numberFormat.value = "custom";
		return;
	}
	elements.formatCode.hidden = !visible;
	if (visible) {
		elements.formatCode.value = code;
		elements.formatCode.removeAttribute("aria-invalid");
	}
}

// chooseNumberFormat applies what the Number format menu offers: a plain kind, a named code, or
// Custom…, which opens the code box to type in.
export function chooseNumberFormat(choice) {
	// On a pivot the menu formats the selected values.
	if (state.pivotResult) return formatPivotValues({ format: choice }, formatChoiceLabel(choice));
	if (presetCodes[choice]) return applySelectionFormat({ numberFormat: "custom", code: presetCodes[choice] }, `${presetLabels[choice]} format`);
	if (choice === "custom") {
		const { row, column } = activeFormulaTarget();
		elements.formatCode.hidden = false;
		const current = formatForCell(row, column);
		if (!elements.formatCode.value || current?.numberFormat !== "custom") elements.formatCode.value = current?.numberFormat === "custom" ? current.code : "#,##0.00;(#,##0.00)";
		elements.formatCode.focus();
		elements.formatCode.select();
		return false;
	}
	return applySelectionFormat({ numberFormat: choice }, formatChoiceLabel(choice));
}

// formatChoiceLabel names a Number format choice for its undo message:
// "Percentage format undone", "Automatic format undone".
const choiceLabels = { automatic: "Automatic", number: "Number", currency: "Currency", percent: "Percentage", date: "Date", text: "Plain text" };
export function formatChoiceLabel(choice) {
	return `${presetLabels[choice] || choiceLabels[choice] || "Number"} format`;
}

// applyFormatCode checks the typed code and applies it, or says what is wrong with it.
export function applyFormatCode(text) {
	const parsed = parseFormatCode(text);
	if (!parsed.ok) {
		elements.formatCode.setAttribute("aria-invalid", "true");
		setLiveText(elements.formattingStatus, parsed.error);
		showToast(parsed.error);
		return false;
	}
	elements.formatCode.removeAttribute("aria-invalid");
	return applySelectionFormat({ numberFormat: "custom", code: text }, "Custom number format");
}

// wholeColumnKeys lists the columns a whole-column or select-all selection
// covers; a format chosen for them covers every row of the table, loaded or not.
// Of several areas it is those that are whole columns.
function wholeColumnKeys(bounds) {
	if (severalAreas()) {
		const whole = wholeColumnsSelected();
		return whole.length ? whole.map((column) => state.page.columns[column].key) : null;
	}
	if (state.selection?.mode !== "columns" && state.selection?.mode !== "all") return null;
	const keys = [];
	for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
		const key = state.page.columns[column]?.key;
		if (key) keys.push(key);
	}
	return keys.length ? keys : null;
}

// columnFormatChanges sets each column's own format with the patch (or clears
// it, for null), and does the same to the cells in it that have formats of
// their own, so the column reads as one.
function columnFormatChanges(columnKeys, patch) {
	const changes = [];
	for (const columnKey of columnKeys) {
		const key = columnFormatKey(columnKey);
		const previous = columnFormatFor(columnKey);
		changes.push({ key, previous, next: patch ? mergeCellFormat(previous, patch) : null });
		for (const cellKey of overlayKeysOfColumn(state.formats, columnKey)) {
			if (cellKey === key) continue;
			const own = state.formats[cellKey];
			changes.push({ key: cellKey, previous: own, next: patch ? mergeCellFormat(own, patch) : null });
		}
	}
	return changes;
}

function columnsToast(columnKeys, verb, cells = 0) {
	return `${columnKeys.length === 1 ? "Column" : `${number.format(columnKeys.length)} columns`}${cells ? ` and ${cellsText(cells)}` : ""} ${verb}`;
}

// cellsBesideColumns is the selected cells outside the whole columns selected,
// when several areas hold both.
function cellsBesideColumns(columnKeys) {
	if (!severalAreas()) return [];
	const whole = new Set(columnKeys);
	return selectedCells().filter(({ column }) => !whole.has(state.page.columns[column].key));
}

// ownFormatChanges sets each cell's own format with the patch, or clears it.
// Each cell records only the format of its own; its column's shows through the rest.
const ownFormatChanges = (cells, patch) => cells.map(({ row, column }) => {
	const previous = ownFormatForCell(row, column);
	return { key: formulaCellKey(row, column), previous, next: patch ? mergeCellFormat(previous, patch) : null };
});

const formatLimit = "Formatting is limited to 10,000 cells at a time";

export function applySelectionFormat(patch, label = "Format range") {
	if (state.pivotResult || !state.page?.rows.length || refuseEdit("format")) return false;
	const bounds = selectionBounds();
	const columnKeys = wholeColumnKeys(bounds);
	if (columnKeys) {
		if (severalAreas() && loadSelectionFirst("Formatting", () => applySelectionFormat(patch, label))) return false;
		const beside = cellsBesideColumns(columnKeys);
		if (beside.length > 10000) {
			showToast(formatLimit);
			return false;
		}
		if (!commitEditAction(label, [...columnFormatChanges(columnKeys, patch), ...ownFormatChanges(beside, patch)], "format")) {
			showToast("Formatting is already applied");
			return false;
		}
		actions.persistWorkbook();
		actions.render();
		showToast(columnsToast(columnKeys, "formatted", beside.length));
		return true;
	}
	if (loadSelectionFirst("Formatting", () => applySelectionFormat(patch, label))) return false;
	const cells = selectedCellCount(bounds);
	if (cells > 10000) {
		showToast(formatLimit);
		return false;
	}
	const changes = ownFormatChanges(selectedCells(bounds), patch);
	if (!commitEditAction(label, changes, "format")) {
		showToast("Formatting is already applied");
		return false;
	}
	actions.persistWorkbook();
	actions.render();
	showToast(`${cellsText(changes.length)} formatted`);
	return true;
}

export function clearSelectionFormatting() {
	if (state.pivotResult || !state.page?.rows.length || refuseEdit("format")) return;
	const bounds = selectionBounds();
	const columnKeys = wholeColumnKeys(bounds);
	if (columnKeys) {
		if (severalAreas() && loadSelectionFirst("Clear formatting", clearSelectionFormatting)) return;
		const beside = cellsBesideColumns(columnKeys);
		if (beside.length > 10000) return void showToast(formatLimit);
		if (!commitEditAction("Clear formatting", [...columnFormatChanges(columnKeys, null), ...ownFormatChanges(beside, null)], "format")) {
			showToast("The selection already uses source defaults");
			return;
		}
		actions.persistWorkbook();
		actions.render();
		showToast(columnsToast(columnKeys, "restored to source defaults", beside.length));
		return;
	}
	if (loadSelectionFirst("Clear formatting", clearSelectionFormatting)) return;
	if (selectedCellCount(bounds) > 10000) {
		showToast(formatLimit);
		return;
	}
	const changes = ownFormatChanges(selectedCells(bounds), null);
	if (!commitEditAction("Clear formatting", changes, "format")) {
		showToast("The selection already uses source defaults");
		return;
	}
	actions.persistWorkbook();
	actions.render();
	showToast(`${cellsText(changes.length)} restored to source defaults`);
}

// textInView is the part of a number its column has room for: the digits past
// the "…" of a long ratio are not on screen, so taking those away first would
// look as if nothing had happened. The text itself is measured: the selected
// cell's fill handle reaches past its edge, which is not a number cut short.
export function textInView(text, cell) {
	if (!cell) return text;
	const { paddingLeft = "0", paddingRight = "0" } = getComputedStyle(cell);
	const left = Number.parseFloat(paddingLeft) || 0;
	const room = cell.clientWidth - left - (Number.parseFloat(paddingRight) || 0);
	const contents = document.createRange();
	contents.selectNodeContents(cell);
	const { width } = contents.getBoundingClientRect();
	if (width <= room + 1) return text;
	const fits = Math.floor(text.length * room / width) - 1;
	return fits > text.indexOf(".") ? text.slice(0, fits) : text;
}

// The decimals a step starts from: those the active cell shows, whatever its
// format, so each press adds or takes away one place of what is on screen.
function decimalsShownInActiveCell() {
	const { row, column } = activeFormulaTarget();
	const format = formatForCell(row, column);
	if (Number.isInteger(format?.decimals)) return format.decimals;
	const value = getCellValue(row, column);
	if (!state.showFormulas && value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))) return shownDecimals(textInView(cellShownText(row, column), elements.body?.querySelector?.(`td[data-row="${row}"][data-column="${column}"]`)));
	if (format?.numberFormat === "custom") return decimalsOf(format.code);
	const kind = format?.numberFormat || state.page.columns[column]?.type;
	if (kind === "currency") return 2;
	if (kind === "percent") return 1;
	return shownDecimals(value);
}

export function adjustSelectionDecimals(delta) {
	if (state.pivotResult) return formatPivotValues({ decimalsStep: delta }, "Decimal places");
	if (loadSelectionFirst("Decimal places", () => adjustSelectionDecimals(delta))) return;
	// A custom format changes its own code, so every selected cell must share one.
	const bounds = selectionBounds();
	if (selectedCellCount(bounds) <= 10000) {
		const formats = selectedCells(bounds).map(({ row, column }) => formatForCell(row, column));
		if (formats.some((format) => format?.numberFormat === "custom")) {
			const code = commonFormatValue(formats, "code", "");
			if (formats.some((format) => format?.numberFormat !== "custom") || code === "mixed" || !code) {
				showToast("Choose one number format for the selection first");
				return;
			}
			const next = adjustCodeDecimals(code, delta);
			if (next === code) showToast(delta > 0 ? "No more decimals can be added" : "No decimals to remove");
			else applySelectionFormat({ numberFormat: "custom", code: next }, delta > 0 ? "Increase decimals" : "Decrease decimals");
			return;
		}
	}
	const next = Math.max(0, Math.min(maximumCellDecimals, decimalsShownInActiveCell() + delta));
	applySelectionFormat({ decimals: next }, delta > 0 ? "Increase decimals" : "Decrease decimals");
}

// showAlignment marks the alignment the selection shares, for the eye and for
// assistive tools: left, center and right are toggles (pressed or not);
// "Use default alignment" is an action and has no pressed state.
export function showAlignment(alignment) {
	for (const button of elements.alignmentButtons || []) {
		const on = button.dataset.alignment === alignment;
		button.classList.toggle("active", on);
		if (button.dataset.alignment !== "default") button.ariaPressed = on ? "true" : "false";
	}
}
