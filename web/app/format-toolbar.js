// The formatting toolbar: showing the selection's number format, alignment and
// decimals, applying or clearing a format on the selected range.
import { commonFormatValue, mergeCellFormat } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { showToast } from "./toast.js";
import { formatForCell, formulaCellKey, getCellValue } from "./cell-values.js";
import { activeFormulaTarget, commitEditAction } from "./cell-edits.js";
import { selectedCellCount, selectionBounds } from "./grid-selection.js";

export function setFormattingControlsDisabled(disabled) {
	elements.numberFormat.disabled = disabled;
	elements.decreaseDecimals.disabled = disabled;
	elements.increaseDecimals.disabled = disabled;
	elements.clearFormatting.disabled = disabled;
	for (const button of elements.alignmentButtons) button.disabled = disabled;
}

export function renderFormattingToolbar(bounds = selectionBounds()) {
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

export function applySelectionFormat(patch, label = "Format range") {
	if (state.pivotResult || !state.page?.rows.length) return false;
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
	actions.persistWorkbook();
	actions.render();
	showToast(`${number.format(changes.length)} cells formatted`);
	return true;
}

export function clearSelectionFormatting() {
	if (state.pivotResult || !state.page?.rows.length) return;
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
	actions.persistWorkbook();
	actions.render();
	showToast(`${number.format(changes.length)} cells restored to source defaults`);
}

function defaultDecimalsForActiveCell() {
	const { row, column } = activeFormulaTarget();
	const format = formatForCell(row, column);
	if (Number.isInteger(format?.decimals)) return format.decimals;
	const kind = format?.numberFormat || state.page.columns[column]?.type;
	if (kind === "currency") return 2;
	if (kind === "percent") return 1;
	const shown = /\.(\d+)$/.exec(String(getCellValue(row, column) ?? ""));
	return Math.min(6, shown ? shown[1].length : 0);
}

export function adjustSelectionDecimals(delta) {
	const next = Math.max(0, Math.min(6, defaultDecimalsForActiveCell() + delta));
	applySelectionFormat({ decimals: next }, delta > 0 ? "Increase decimals" : "Decrease decimals");
}
