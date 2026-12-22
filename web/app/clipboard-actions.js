// Copying and pasting ranges: the text and rich clipboard payloads, translating
// pasted formulas, the paste preview dialog, and applying a confirmed paste.
import { columnIndexToLetters, parseTabularText, translateFormula, validateMatrix } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { showToast } from "./toast.js";
import { selectionToTSV } from "./clipboard.js";
import { formulaCellKey, getCellValue, overlayForCell } from "./cell-values.js";
import { activeFormulaTarget, commitEditAction, overlayFromInput } from "./cell-edits.js";
import { refuseSeparateCells, selectionBounds } from "./grid-selection.js";

export const gridRangeClipboardType = "application/x-gridline-range+json";

export function selectionTSV() {
	return selectionToTSV(selectionBounds(), (row, column) => getCellValue(row, column));
}

// The last range copied here, so a menu paste, which can only read plain text,
// still brings its formulas along.
let lastCopy = { text: "", payload: "" };

export function rememberCopy(text, payload) {
	lastCopy = { text, payload };
}

export function lastCopiedPayload(text) {
	return text.replace(/\r\n/g, "\n") === lastCopy.text ? lastCopy.payload : "";
}

export function selectionClipboardPayload() {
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
	return { version: 1, startGlobalRow: actions.globalRowNumber(bounds.startRow), startColumn: bounds.startColumn, matrix };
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
				const targetGlobalRow = actions.globalRowNumber(row);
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

export function requestPaste(text, encodedPayload = "") {
	if (refuseSeparateCells("Paste")) return;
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
	elements.pastePreviewRange.textContent = `${columnIndexToLetters(start.column)}${actions.globalRowNumber(start.row)}:${columnIndexToLetters(endColumn)}${actions.globalRowNumber(endRow)}`;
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
	if (!prepared || !commitEditAction("Paste", prepared.changes)) {
		showToast("Paste made no changes");
		return;
	}
	const endRow = prepared.target.row + prepared.dimensions.rows - 1;
	const endColumn = prepared.target.column + prepared.dimensions.columns - 1;
	state.selection = { mode: "cells", anchorRow: prepared.target.row, anchorColumn: prepared.target.column, focusRow: endRow, focusColumn: endColumn };
	actions.persistWorkbook();
	actions.render();
	showToast(`${number.format(prepared.dimensions.cells)} cells pasted`);
}
