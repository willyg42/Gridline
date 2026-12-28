// Copying and pasting ranges: the text and rich clipboard payloads, translating
// pasted formulas, the paste preview dialog, and applying a confirmed paste.
import { columnIndexToLetters, parseTabularText, translateFormula, validateMatrix } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { cellsText, number } from "./format.js";
import { showToast } from "./toast.js";
import { formatTSVValue, selectionToTSV } from "./clipboard.js";
import { blockHtml } from "./clipboard-html.js";
import { formatForCell, formulaCellKey, getCellValue, overlayForCell, ownFormatForCell } from "./cell-values.js";
import { arrangePaste, pasteContent, pastesFormats, transposeMatrix, validPasteMode } from "./paste-special-model.js";
import { activeFormulaTarget, commitEditAction, overlayFromInput, typedFormatChange } from "./cell-edits.js";
import { sameOverlay } from "./edit-history.js";
import { refuseSeparateCells, selectionBounds } from "./grid-selection.js";
import { refuseEdit } from "./protection.js";
import { loadSelectionFirst } from "./selection-rows.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";

export const gridRangeClipboardType = "application/x-gridline-range+json";

export function selectionTSV() {
	return selectionToTSV(selectionBounds(), (row, column) => getCellValue(row, column));
}

// selectionTSVWithHeaders is the same text led by a line of the columns'
// names, for Copy with headers.
export function selectionTSVWithHeaders() {
	const bounds = selectionBounds();
	const { text, cells } = selectionTSV();
	const names = state.page.columns.slice(bounds.startColumn, bounds.endColumn + 1).map((column) => formatTSVValue(column.label || column.key));
	return { text: `${names.join("\t")}\r\n${text}`, cells };
}

// The last range copied here, so a menu paste, which can only read plain text,
// still brings its formulas along.
let lastCopy = { text: "", payload: "" };

// Line endings are compared plainly: the clipboard may hand back either kind.
const plainLines = (text) => String(text ?? "").replace(/\r\n?/g, "\n");

export function rememberCopy(text, payload) {
	lastCopy = { text, payload };
}

// writeShownTexts puts rows of texts, as their cells show them, on a copy's
// clipboard: plain text, and a table for a message or slides. No block of
// ours goes with them, so a paste here takes the texts too.
export function writeShownTexts(clipboardData, texts) {
	const { text, html } = shownTexts(texts);
	clipboardData.setData("text/plain", text);
	clipboardData.setData("text/html", html);
	rememberCopy(text, "");
}

export function shownTexts(texts) {
	return { text: texts.map((row) => row.map(formatTSVValue).join("\t")).join("\r\n"), html: blockHtml(texts), payload: "" };
}

export function lastCopied() {
	return lastCopy;
}

export function lastCopiedPayload(text) {
	return lastCopy.text && plainLines(text) === plainLines(lastCopy.text) ? lastCopy.payload : "";
}

// copiedFormat is the format a copied cell carries: its own and its column's,
// and, for a table's money or percentage column, that number format, so the
// cells pasted into a blank sheet still read $1,200.00 or 12.0%.
function copiedFormat(row, column) {
	const format = formatForCell(row, column);
	const shown = state.page.columns[column];
	if (format?.numberFormat || !["currency", "percent"].includes(shown?.type) || shown?.format === "plain") return format;
	return { ...format, numberFormat: shown.type };
}

// selectionClipboardPayload is the copied block as Gridline reads it back on
// paste; with headers, its first row is the columns' names, as plain values.
export function selectionClipboardPayload({ withHeaders = false } = {}) {
	const bounds = selectionBounds();
	const matrix = [];
	if (withHeaders) matrix.push(state.page.columns.slice(bounds.startColumn, bounds.endColumn + 1).map((column) => ({ value: column.label || column.key })));
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		const values = [];
		for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
			const overlay = overlayForCell(row, column);
			const format = copiedFormat(row, column);
			const value = getCellValue(row, column);
			// A formula keeps what it shows too, for pasting values only.
			const cell = overlay?.kind === "formula" ? { formula: overlay.value.expression, value } : { value };
			values.push(format ? { ...cell, format } : cell);
		}
		matrix.push(values);
	}
	// A formula's rows are counted from the first copied row, the names' row included.
	return { version: 1, startGlobalRow: actions.globalRowNumber(bounds.startRow) - (withHeaders ? 1 : 0), startColumn: bounds.startColumn, matrix };
}

// readPayload is the copied block from Gridline's own clipboard data, or null
// for text from elsewhere.
export function readPayload(encodedPayload) {
	if (!encodedPayload) return null;
	try {
		const parsed = JSON.parse(encodedPayload);
		return parsed?.version === 1 && Array.isArray(parsed.matrix) ? parsed : null;
	} catch {
		return null;
	}
}

// preparePaste works out every change a paste makes. Options choose the
// parts pasted (see paste-special-model.js) and whether rows become columns.
export function preparePaste(text, encodedPayload = "", options = {}) {
	const mode = validPasteMode(options.mode);
	const target = activeFormulaTarget();
	const payload = readPayload(encodedPayload);
	if (mode === "formats" && !payload) throw new Error("Formats can only be pasted from cells copied in Gridline");
	const matrix = payload?.matrix || parseTabularText(text).map((row) => row.map((value) => ({ value })));
	const shaped = options.transpose ? transposeMatrix(matrix) : matrix;
	const dimensions = validateMatrix(shaped, target.row, target.column, state.page.rows.length, state.page.columns.length);
	const { placed } = arrangePaste(matrix, options);
	const changes = [];
	const formatChanges = [];
	const preview = shaped.map((row) => row.map(() => ""));
	for (const { rowOffset, columnOffset, sourceRow, sourceColumn, cell } of placed) {
		const row = target.row + rowOffset;
		const column = target.column + columnOffset;
		const key = formulaCellKey(row, column);
		const content = pasteContent(cell, mode);
		if (content) {
			let input;
			if (typeof content.formula === "string") {
				const sourceGlobalRow = Number(payload.startGlobalRow) + sourceRow;
				input = translateFormula(content.formula, actions.globalRowNumber(row) - sourceGlobalRow, column - (Number(payload.startColumn) + sourceColumn));
			} else input = content.value;
			// Pasting values keeps a text that starts with = as text, never a formula.
			const literal = mode === "values" && String(input).startsWith("=");
			const next = typeof input === "number" || literal ? { kind: "value", value: input } : overlayFromInput(String(input), state.page.columns[column], true);
			changes.push({ key, previous: overlayForCell(row, column), next });
			preview[rowOffset][columnOffset] = next.kind === "formula" ? next.value.expression : String(next.value ?? "");
		} else preview[rowOffset][columnOffset] = String(getCellValue(row, column) ?? "");
		// Text copied elsewhere brings a $ or a % as typing it does.
		if (!payload && mode === "all" && content) formatChanges.push(...typedFormatChange(content.value, row, column));
		if (payload && pastesFormats(mode)) formatChanges.push({ key, previous: ownFormatForCell(row, column), next: cell.format || null });
	}
	return { target, dimensions, changes, formatChanges, preview, mode };
}

// replacedByPaste counts the cells whose typed value or formula a paste would
// replace with something else. Snowflake's own values stay under what is
// pasted, and notes are left alone, so nothing of theirs is lost.
export function replacedByPaste(changes) {
	const lost = changes.filter(({ previous, next }) => previous && !(previous.kind === "value" && previous.value === "") && !sameOverlay(previous, next));
	return { cells: lost.length, formulas: lost.filter(({ previous }) => previous.kind === "formula").length };
}

// replacedText says it above the preview.
export function replacedText({ cells, formulas }) {
	const what = formulas === cells ? (cells === 1 ? "a formula" : `formulas in ${cellsText(cells)}`) : `what was typed in ${cellsText(cells)}${formulas ? `, ${number.format(formulas)} of them ${formulas === 1 ? "a formula" : "formulas"}` : ""}`;
	return `This replaces ${what}. Ctrl+Z puts it back. The table in Snowflake does not change.`;
}

export function requestPaste(text, encodedPayload = "", options = {}) {
	if (refuseSeparateCells("Paste")) return;
	// Refused before the preview, so nobody confirms a paste that can't happen.
	if (refuseEdit(validPasteMode(options.mode) === "formats" ? "format" : "content")) return;
	if (loadSelectionFirst("Paste", () => requestPaste(text, encodedPayload, options), { active: true })) return;
	let prepared;
	try {
		prepared = preparePaste(text, encodedPayload, options);
	} catch (error) {
		showToast(error.message || "The pasted range is invalid");
		return;
	}
	// Paste Special is already a choice made in a dialog, so it goes straight in.
	// A blank sheet is all the person's own: there is no table under the paste
	// to say anything about, and undo takes it back. Over a table it asks only
	// when something typed there would be replaced.
	const replaced = replacedByPaste(prepared.changes);
	if (prepared.dimensions.cells === 1 || options.direct || isBlankSheetSource(state.source) || !replaced.cells) {
		applyPreparedPaste(prepared);
		return;
	}
	state.pendingPaste = prepared;
	elements.pastePreviewSummary.textContent = `${number.format(prepared.dimensions.rows)} rows × ${number.format(prepared.dimensions.columns)} columns · ${cellsText(prepared.dimensions.cells)}`;
	const start = prepared.target;
	const endRow = start.row + prepared.dimensions.rows - 1;
	const endColumn = start.column + prepared.dimensions.columns - 1;
	elements.pastePreviewRange.textContent = `${columnIndexToLetters(start.column)}${actions.globalRowNumber(start.row)}:${columnIndexToLetters(endColumn)}${actions.globalRowNumber(endRow)}`;
	elements.pastePreviewNote.textContent = replacedText(replaced);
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

export function applyPreparedPaste(prepared) {
	const formatsOnly = prepared?.mode === "formats";
	const label = formatsOnly ? "Paste formats" : "Paste";
	// Pasting formats alone is a formatting change, which a protected sheet may allow.
	if (refuseEdit(formatsOnly ? "format" : "content")) return;
	const committed = prepared && (formatsOnly ? commitEditAction(label, prepared.formatChanges, "format") : commitEditAction(label, prepared.changes, "content", prepared.formatChanges));
	if (!committed) {
		showToast("Paste made no changes");
		return;
	}
	const endRow = prepared.target.row + prepared.dimensions.rows - 1;
	const endColumn = prepared.target.column + prepared.dimensions.columns - 1;
	state.selection = { mode: "cells", anchorRow: prepared.target.row, anchorColumn: prepared.target.column, focusRow: endRow, focusColumn: endColumn };
	actions.persistWorkbook();
	actions.render();
	showToast(`${cellsText(prepared.dimensions.cells)} pasted`);
}
