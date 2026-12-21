// The formatting toolbar: showing the selection's number format, alignment and
// decimals, applying or clearing a format on the selected range.
import { commonFormatValue, mergeCellFormat } from "./globals.js";
import { setUnavailable } from "./availability.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { adjustCodeDecimals, decimalsOf, parseFormatCode, presetCodes, presetFor, presetLabels } from "./number-format-code.js";
import { showToast } from "./toast.js";
import { formatForCell, formulaCellKey, getCellValue } from "./cell-values.js";
import { activeFormulaTarget, commitEditAction } from "./cell-edits.js";
import { selectedCellCount, selectionBounds } from "./grid-selection.js";

// setFormattingControlsDisabled turns the formatting controls off with a
// reason, or on again with an empty one.
export function setFormattingControlsDisabled(reason) {
	for (const control of [elements.numberFormat, elements.formatCode, elements.decreaseDecimals, elements.increaseDecimals, elements.clearFormatting, ...elements.alignmentButtons]) setUnavailable(control, reason || "");
}

export function renderFormattingToolbar(bounds = selectionBounds()) {
	const cells = selectedCellCount(bounds);
	if (cells > 10000) {
		setFormattingControlsDisabled("Select at most 10,000 cells to format them");
		elements.numberFormat.value = "mixed";
		elements.formattingStatus.textContent = "Selection exceeds the 10,000-cell format limit";
		for (const button of elements.alignmentButtons) button.classList.remove("active");
		return;
	}
	setFormattingControlsDisabled("");
	const formats = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) formats.push(formatForCell(row, column));
	}
	const numberFormat = commonFormatValue(formats, "numberFormat", "automatic");
	const alignment = commonFormatValue(formats, "alignment", "default");
	const decimals = commonFormatValue(formats, "decimals", "default");
	const code = numberFormat === "custom" ? commonFormatValue(formats, "code", "") : "";
	const preset = code && code !== "mixed" ? presetFor(code) : "";
	elements.numberFormat.value = code === "mixed" ? "mixed" : preset || numberFormat;
	showFormatCodeBox(numberFormat === "custom" && !preset && code !== "mixed", code);
	for (const button of elements.alignmentButtons) button.classList.toggle("active", button.dataset.alignment === alignment);
	const explicitlyFormatted = formats.filter(Boolean).length;
	if (!explicitlyFormatted) elements.formattingStatus.textContent = "Source defaults";
	else if ([numberFormat, alignment, decimals, code].includes("mixed")) elements.formattingStatus.textContent = "Mixed formatting";
	else {
		const parts = [numberFormat === "automatic" ? "Automatic" : numberFormat === "custom" ? presetLabels[preset] || "Custom" : numberFormat[0].toUpperCase() + numberFormat.slice(1)];
		if (decimals !== "default" && numberFormat !== "custom") parts.push(`${decimals} decimal${decimals === 1 ? "" : "s"}`);
		if (alignment !== "default") parts.push(`${alignment} aligned`);
		elements.formattingStatus.textContent = parts.join(" · ");
	}
}

// showFormatCodeBox shows the custom code box while a custom format is in use, unless the person is typing in it.
function showFormatCodeBox(visible, code) {
	elements.formatCode.hidden = !visible;
	if (visible && document.activeElement !== elements.formatCode) {
		elements.formatCode.value = code;
		elements.formatCode.removeAttribute("aria-invalid");
	}
}

// chooseNumberFormat applies what the Number format menu offers: a plain kind, a named code, or
// Custom…, which opens the code box to type in.
export function chooseNumberFormat(choice) {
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
	return applySelectionFormat({ numberFormat: choice }, "Number format");
}

// applyFormatCode checks the typed code and applies it, or says what is wrong with it.
export function applyFormatCode(text) {
	const parsed = parseFormatCode(text);
	if (!parsed.ok) {
		elements.formatCode.setAttribute("aria-invalid", "true");
		elements.formattingStatus.textContent = parsed.error;
		showToast(parsed.error);
		return false;
	}
	elements.formatCode.removeAttribute("aria-invalid");
	return applySelectionFormat({ numberFormat: "custom", code: text }, "Custom number format");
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
	if (format?.numberFormat === "custom") return decimalsOf(format.code);
	const kind = format?.numberFormat || state.page.columns[column]?.type;
	if (kind === "currency") return 2;
	if (kind === "percent") return 1;
	const shown = /\.(\d+)$/.exec(String(getCellValue(row, column) ?? ""));
	return Math.min(6, shown ? shown[1].length : 0);
}

export function adjustSelectionDecimals(delta) {
	// A custom format changes its own code, so every selected cell must share one.
	const bounds = selectionBounds();
	if (selectedCellCount(bounds) <= 10000) {
		const formats = [];
		for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
			for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) formats.push(formatForCell(row, column));
		}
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
	const next = Math.max(0, Math.min(6, defaultDecimalsForActiveCell() + delta));
	applySelectionFormat({ decimals: next }, delta > 0 ? "Increase decimals" : "Decrease decimals");
}
