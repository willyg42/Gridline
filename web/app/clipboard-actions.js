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
import { formatForCell, formulaCellKey, getCellValue, listAt, overlayForCell, ownFormatForCell, spilledAt } from "./cell-values.js";
import { shownFormatAt } from "./grid-render.js";
import { arrangePaste, pasteContent, pastesFormats, transposeMatrix, validPasteMode } from "./paste-special-model.js";
import { activeFormulaTarget, commitEditAction, overlayFromInput, typedFormatChange } from "./cell-edits.js";
import { sameOverlay } from "./edit-history.js";
import { loadedPart, refuseSeparateCells, selectionBounds, selectionLinedUp, severalAreas } from "./grid-selection.js";
import { workbookRoom } from "./workbook-autosave.js";
import { refuseEdit } from "./protection.js";
import { loadSelectionFirst } from "./selection-rows.js";
import { pastedCutRead, pastedPartialRead } from "./cut-pasted.js";
import { columnLetter, isBlankSheetSource, maximumBlankSheetColumns, maximumBlankSheetRows } from "./blank-sheet-model.js";

export const gridRangeClipboardType = "application/x-gridline-range+json";

const through = (first, last) => Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);

// copyPlaces is the loaded rows and the columns a copy takes, by index, in
// order. Several areas that line up are put side by side, without the rows and
// columns between them; null when they do not line up.
export function copyPlaces() {
	if (!severalAreas()) {
		const { startRow, endRow, startColumn, endColumn } = selectionBounds();
		return { rows: through(startRow, endRow), columns: through(startColumn, endColumn) };
	}
	const block = selectionLinedUp();
	if (!block) return null;
	return { columns: block.columns, rows: block.rows.flatMap((stretch) => { const { startRow, endRow } = loadedPart(stretch); return through(startRow, endRow); }) };
}

export function selectionTSV() {
	const { rows, columns } = copyPlaces();
	return selectionToTSV({ startRow: 0, endRow: rows.length - 1, startColumn: 0, endColumn: columns.length - 1 }, (row, column) => getCellValue(rows[row], columns[column]));
}

// selectionTSVWithHeaders is the same text led by a line of the columns'
// names, for Copy with headers.
export function selectionTSVWithHeaders() {
	const { text, cells } = selectionTSV();
	const names = copyPlaces().columns.map((index) => state.page.columns[index]).map((column) => formatTSVValue(column.label || column.key));
	return { text: `${names.join("\t")}\r\n${text}`, cells };
}

// The last range copied here, so a menu paste, which can only read plain text,
// still brings its formulas along.
let lastCopy = { text: "", payload: "", cutRows: 0 };

// Line endings are compared plainly: the clipboard may hand back either kind.
const plainLines = (text) => String(text ?? "").replace(/\r\n?/g, "\n");

// `cutRows` is how many rows a cut list's copy holds, for a paste to say that
// they are not all of them; 0 for any other copy.
export function rememberCopy(text, payload, cutRows = 0) {
	lastCopy = { text, payload, cutRows };
}

// pastedCutRows is that number for a text being pasted.
const pastedCutRows = (text) => (lastCopy.text && plainLines(text) === plainLines(lastCopy.text) ? lastCopy.cutRows : 0);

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
	let format = formatForCell(row, column);
	// A list's values take their money or percentage along, as they show it.
	if (!format?.numberFormat && isBlankSheetSource(state.source) && (spilledAt(row, column) || listAt(row, column))) {
		const listed = shownFormatAt(row, column);
		if (listed?.numberFormat) return listed;
	}
	const shown = state.page.columns[column];
	if (format?.numberFormat || !["currency", "percent"].includes(shown?.type) || shown?.format === "plain") return format;
	return { ...format, numberFormat: shown.type };
}

// selectionClipboardPayload is the copied block as Gridline reads it back on
// paste; with headers, its first row is the columns' names, as plain values.
export function selectionClipboardPayload({ withHeaders = false } = {}) {
	const { rows, columns } = copyPlaces();
	const matrix = [];
	if (withHeaders) matrix.push(columns.map((index) => state.page.columns[index]).map((column) => ({ value: column.label || column.key })));
	for (const row of rows) {
		const values = [];
		for (const column of columns) {
			const overlay = overlayForCell(row, column);
			const format = copiedFormat(row, column);
			const value = getCellValue(row, column);
			// A formula keeps what it shows too, for pasting values only.
			// A list copied with the cells below it goes as values: its formula
			// beside them would list elsewhere, or read other columns there.
			const list = overlay?.kind === "formula" ? listAt(row, column) : null;
			const whole = list && (list.rows > 1 && rows.includes(row + 1) || list.columns > 1 && columns.includes(column + 1));
			// A formula over marked cells keeps their marks, for pasting values only.
			const key = overlay?.kind === "formula" && isBlankSheetSource(state.source) ? formulaCellKey(row, column) : "";
			const cut = key ? pastedCutRead(key) : 0;
			const partial = key ? pastedPartialRead(key) : "";
			const cell = overlay?.kind === "formula" && !whole ? { formula: overlay.value.expression, value, ...(overlay.value.shownThen ? { shownThen: overlay.value.shownThen } : {}), ...(cut ? { cutList: cut } : {}), ...(partial ? { partial } : {}) } : { value, ...(cut ? { cutList: cut } : {}), ...(partial ? { partial } : {}) };
			values.push(format ? { ...cell, format } : cell);
		}
		matrix.push(values);
	}
	// A formula's rows are counted from the first copied row, the names' row included.
	const first = actions.globalRowNumber(rows[0]) - (withHeaders ? 1 : 0);
	// Areas put side by side say which row and column each part came from, so
	// their formulas move by the right distance.
	const places = severalAreas() ? { rows: [...(withHeaders ? [first] : []), ...rows.map((row) => actions.globalRowNumber(row))], columns } : {};
	return { version: 1, startGlobalRow: first, startColumn: columns[0], ...places, matrix };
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

// placeForPaste checks that a pasted block has cells to go in. A blank sheet
// grows to hold it; a table's rows and columns are its own, so there it says
// why it does not fit.
function placeForPaste(matrix, target) {
	const blank = isBlankSheetSource(state.source);
	const size = blank ? { rows: maximumBlankSheetRows, columns: maximumBlankSheetColumns } : { rows: state.page.rows.length, columns: state.page.columns.length };
	try {
		const dimensions = validateMatrix(matrix, target.row, target.column, size.rows, size.columns);
		if (blank) actions.growBlankSheet([`sheet:${target.row + dimensions.rows}\u001f${columnLetter(target.column + dimensions.columns - 1)}`]);
		return dimensions;
	} catch (error) {
		throw error.doesNotFit ? new Error(doesNotFitText(error.doesNotFit, target, size, blank)) : error;
	}
}

// doesNotFitText says why pasted cells have no place, and what to do.
export function doesNotFitText({ rows, columns }, target, size, blank) {
	const count = (value, name) => `${number.format(value)} ${name}${value === 1 ? "" : "s"}`;
	const block = `Nothing pasted: the copied cells are ${count(rows, "row")} by ${count(columns, "column")}`;
	if (blank) return `${block}, and a blank sheet holds up to ${count(size.rows, "row")} and ${count(size.columns, "column")}. Paste it in parts, or nearer A1.`;
	const room = target.column + columns > size.columns
		? `this table has only ${count(size.columns - target.column, "column")} from ${columnIndexToLetters(target.column)} on`
		: `only ${count(size.rows - target.row, "row")} of this table ${size.rows - target.row === 1 ? "is" : "are"} loaded from row ${number.format(actions.globalRowNumber(target.row))} on`;
	return `${block}, and ${room}. A sheet that shows a Snowflake table cannot grow; paste into a blank sheet, or paste fewer cells.`;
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
	const dimensions = placeForPaste(shaped, target);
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
			let record;
			if (typeof content.formula === "string") {
				const sourceGlobalRow = payload.rows?.[sourceRow] ?? Number(payload.startGlobalRow) + sourceRow;
				record = { from: { expression: content.formula, shownThen: cell.shownThen }, copied: true };
				input = translateFormula(content.formula, actions.globalRowNumber(row) - sourceGlobalRow, column - (payload.columns?.[sourceColumn] ?? Number(payload.startColumn) + sourceColumn));
			} else input = content.value;
			// Pasting values keeps a text that starts with = as text, never a formula.
			const literal = mode === "values" && String(input).startsWith("=");
			const next = typeof input === "number" || literal ? { kind: "value", value: input } : overlayFromInput(String(input), state.page.columns[column], true, record);
			changes.push({ key, previous: overlayForCell(row, column), next });
			preview[rowOffset][columnOffset] = next.kind === "formula" ? next.value.expression : String(next.value ?? "");
		} else preview[rowOffset][columnOffset] = String(getCellValue(row, column) ?? "");
		// Text copied elsewhere brings a $ or a % as typing it does.
		if (!payload && mode === "all" && content) formatChanges.push(...typedFormatChange(content.value, row, column));
		if (payload && pastesFormats(mode)) formatChanges.push({ key, previous: ownFormatForCell(row, column), next: cell.format || null });
	}
	// Cells from a cut list, and figures of a partial period, are marked, and
	// keep the mark when copied again. A formula pasted as one is judged by what
	// it reads where it lands; pasted as its value, it brings its marks.
	let cutRows = pastedCutRows(text);
	let partial = "";
	for (const { rowOffset, columnOffset, cell } of placed) {
		const content = pasteContent(cell, mode);
		if (!content) continue;
		const value = typeof content.formula !== "string";
		const rows = Math.max(pastedCutRows(text), cell.format?.cutList || 0, value ? cell.cutList || 0 : 0);
		const part = cell.format?.partial || (value ? cell.partial || "" : "");
		if (!rows && !part) continue;
		cutRows = Math.max(cutRows, rows);
		partial ||= part;
		const row = target.row + rowOffset;
		const column = target.column + columnOffset;
		const key = formulaCellKey(row, column);
		let change = formatChanges.find((each) => each.key === key);
		if (!change) formatChanges.push(change = { key, previous: ownFormatForCell(row, column), next: ownFormatForCell(row, column) });
		change.next = { ...(change.next || {}), ...(rows ? { cutList: rows } : {}), ...(part ? { partial: part } : {}) };
	}
	return { target, dimensions, changes, formatChanges, preview, mode, cutRows, partial };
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

// Small pastes are not measured: a workbook gets this large by large ones.
const measuredCells = 10_000;

// tooLargeToSave warns after a large paste when the workbook has outgrown
// where it is saved, so nobody finds out by losing it; "" when it fits.
function tooLargeToSave(cells) {
	if (cells < measuredCells) return "";
	const { bytes, limit, server } = workbookRoom();
	if (bytes <= limit) return "";
	const size = (value) => `${number.format(Math.round(value / 1024 / 1024))} MB`;
	return `, but not saved: the workbook is now ${size(bytes)}, and ${server ? "one kept on the server" : "a workbook file"} holds up to ${size(limit)}. Undo with Ctrl+Z, or paste fewer cells`;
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
	const cut = prepared.cutRows ? `. They come from a list cut to its first ${number.format(prepared.cutRows)} rows: a total of them is not a total of all of it` : "";
	const part = prepared.partial ? `. They include ${prepared.partial}: not like for like with a whole period` : "";
	showToast(`${cellsText(prepared.dimensions.cells)} pasted${cut}${part}${tooLargeToSave(prepared.dimensions.cells)}`);
}
