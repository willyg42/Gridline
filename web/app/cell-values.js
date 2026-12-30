// What a cell holds: its stored overlay (a typed value, a formula, a format), the
// value it shows, and how formulas refer to other cells and rows. Overlays are
// keyed by a row identity plus the column, so they follow a row across pages and
// sorts; older key shapes are migrated the first time they are read.
import {
	connectedTableForWorksheet, evaluateCalculatedExpression, compileCalculatedExpression, evaluateFormulaExpression, expandNames, normalizeCellFormat, parseCellReference, tokenizeFormula,
} from "./globals.js";
import { findName, relabelName } from "./defined-names.js";
import { shownThenFor, shownThenNote } from "./shown-then.js";
import { blankSheetTable, findWorksheet, isPivotWorksheet, sheetReader } from "./sheet-references.js";
import { everyRowResolvers } from "./every-row.js";
import { hiddenMet, hiddenNote, hiddenRefusal, isPlace, noteHidden, oneColumnAtATime, otherSheetConditional, otherSheetLookup, typedOnSheet, liveTable, labelIn, tableWorksheet } from "./sheet-totals.js";
import { addNotes, isErrorValue, noting, sheetColumnKeys, sheetColumnsShown, sheetColumnTypes, tableCells } from "./sheet-cells.js";
import { lookedUp, missingSheet, notSearched, sheetError, withReasons } from "./sheet-errors.js";
import { formulaProblem } from "./error-hints.js";
import { pivotDataOf, pivotValuesOf } from "./pivot-values.js";
import { describedSource } from "./freshness.js";
import { columnKeysFor, indexToLetters, relabelFormula, relabelSheetColumns, sheetColumnKeysFor } from "./formula-columns.js";
import { noteText } from "./cell-notes-model.js";
import { restrictedReached, sharedRestrictions } from "./restricted-columns.js";
import { ruledKeys, ruledLabel } from "./table-rules.js";
import { withheldKeys } from "./table-rules.js";
import { overlayKeysOfColumn } from "./calculated-column-model.js";
import { dropDependents, dropElsewhere } from "./formula-cache.js";
import { coverageText, typedCountText } from "./column-totals-model.js";
import { isBlankSheetSource, placeOf } from "./blank-sheet-model.js";
import { asShown, asWritten, inSubtotal, isSubtotal } from "./subtotal.js";
import { activeHiddenReads } from "./hidden-reads.js";
import { isEachFormula, isListFormula, listSpan } from "./list-formula.js";
import { listHooks } from "./list-hooks.js";
import { cutListError, cutListIn, forgetSpills, pendingAt, placeKey, spillsOf, spillValues, extentOf } from "./list-spill.js";

// formulaColumns are the columns formula letters stand for: those on screen,
// then any hidden one a formula reads (hidden-reads.js), so hiding a column
// only moves its letter. Worked out once until the code at hand is done.
let lettered = null;

export function formulaColumns() {
	const shown = state.page?.columns || [];
	if (!state.columnLayout?.hidden?.length) return shown;
	if (lettered?.shown !== shown || lettered.hidden !== state.columnLayout.hidden) {
		const metadata = new Map((state.availableColumns || []).map((column) => [column.key, column]));
		const extras = activeHiddenReads().map((key) => metadata.get(key) || { key });
		lettered = { shown, hidden: state.columnLayout.hidden, columns: extras.length ? [...shown, ...extras] : shown };
		queueMicrotask(() => { lettered = null; });
	}
	return lettered.columns;
}

// The keys of those columns. A pivot shows its own, and its formulas are left
// as they are.
function screenColumnKeys() {
	return state.pivotResult || !state.page?.columns ? null : formulaColumns().map((column) => column.key);
}

// currentFormula is a saved formula brought up to date with the columns on
// screen (see formula-columns.js), and kept that way. A formula saved before
// formulas remembered their columns takes the columns as they are now.
// hiddenColumnReason says which column a #REF! formula points at that is no
// longer shown ("Labor % on Worksheet 1, written F"), or "" when none is: the
// error then has another cause.
export function hiddenColumnReason(formula) {
	if (!formula?.missing && !formula?.sheetMissing) return "";
	const labelIn = (columns, key) => (columns || []).find((column) => column.key === key)?.label;
	const labelOf = (key) => labelIn(state.availableColumns, key) || state.calculatedColumns.find((column) => column.key === key)?.name || key;
	const hidden = [];
	const restricted = [];
	const everyone = [];
	const add = (source, key, name, written) => {
		if (ruledKeys(source).has(key)) everyone.push(`${ruledLabel(source, key) || name} (written ${written})`);
		else (sharedRestrictions(state.worksheets, source).has(key) || withheldKeys(source, state.calculatedColumns, source === state.source ? state.page : null).has(key) || (source === state.source && state.columnLayout?.restricted?.includes(key)) ? restricted : hidden).push(`${name} (written ${written})`);
	};
	if (formula.missing) {
		const keys = new Set(screenColumnKeys() || []);
		for (const [letters, key] of Object.entries(formula.columns || {})) if (!keys.has(key)) add(state.source, key, labelOf(key), letters);
	}
	for (const [sheet, letters] of Object.entries(formula.sheetColumns || {})) {
		const keys = sheetColumnKeys(sheet);
		if (!keys) continue;
		const worksheet = findWorksheet(state.worksheets, sheet);
		const page = worksheet?.id === state.activeWorksheetId ? state.page : connectedTableForWorksheet(worksheet)?.runtime?.page;
		const name = worksheet?.name || sheet;
		for (const [found, key] of Object.entries(letters)) if (!keys.includes(key)) add(connectedTableForWorksheet(worksheet)?.source, key, `${labelIn(page?.availableColumns, key) || labelOf(key)} on ${name}`, found);
	}
	// A rule of the table is not lifted from the workbook, and the letters typed
	// now stand for other columns: say which column this formula still means.
	if (everyone.length) {
		return {
			summary: `points at ${everyone.join(", ")}, restricted for everyone${restricted.length || hidden.length ? `, and at ${[...restricted, ...hidden].join(", ")}, not shown` : ""}.`,
			detail: "A formula typed now reads whichever column has that letter. This one comes back as it was when a data steward lifts the restriction.",
		};
	}
	// A restricted column is not offered to be shown until that is lifted.
	if (restricted.length) {
		const one = restricted.length === 1;
		return {
			summary: `points at ${restricted.join(", ")}, which ${one ? "is" : "are"} restricted${hidden.length ? `, and at ${hidden.join(", ")}, which is hidden` : ""}.`,
			detail: `Lift the restriction in the Columns panel of a sheet of that table and show the column${one ? "" : "s"} again, and the formula comes back as it was.`,
		};
	}
	return hidden.length ? `points at ${hidden.join(", ")}, which is hidden.` : "";
}

function currentFormula(key, formula) {
	const keys = screenColumnKeys();
	if (!keys || !formula) return formula;
	if (!formula.columns) formula.columns = columnKeysFor(formula.expression, keys);
	// Other sheets' letters follow their columns too.
	const record = relabelSheetColumns(relabelFormula(formula, keys), sheetColumnKeys);
	if (record !== state.formulas[key]) state.formulas[key] = record;
	return record;
}

// relabelWorksheetFormulas brings every formula of the worksheet up to date
// after the columns on screen changed, so the formula bar, exports and saved
// workbook all show the letters as they are now.
export function relabelWorksheetFormulas() {
	lettered = null;
	const keys = screenColumnKeys();
	if (!keys) return;
	let changed = false;
	const names = (state.names || []).map((entry) => relabelName(entry, keys));
	if (names.some((entry, index) => entry !== state.names[index])) {
		state.names = names;
		changed = true;
	}
	for (const [key, formula] of Object.entries(state.formulas)) {
		if (!formula || typeof formula !== "object") continue;
		if (currentFormula(key, formula) !== formula) changed = true;
	}
	if (changed) state.formulaValueCache?.clear();
}
import { state } from "./state.js";
import { actions } from "./actions.js";
import { editScopeHash as scopeHash, isCalculatedColumnKey, isPlaceId, queryScopeHash } from "./paging.js";
import { coordinatesForBinding as bindingCoordinates, localCoordinates, normalizeReference, referenceCoordinates, resolveRange, resolveReference } from "./formula-refs.js";
import { calculatedColumnDefinition } from "./calculated-columns.js";
import { wholeColumnLookup, wholeColumnTotals } from "./column-totals.js";
import { stoppedError, whileWorkingOut } from "./formula-stop.js";
import { askingAhead, queueHooks } from "./question-queue.js";
import { totalsColumns } from "./column-totals-model.js";

export function formulaCellKey(row, column) {
	return `${rowIdentity(row)}\u001f${formulaColumns()[column].key}`;
}

// priorKeys are the keys a cell's overlay may have been saved under before:
// the row's identity without its view and, for a table without row keys, its
// row number and the view as it was when it also counted the columns shown.
function priorKeys(row, column) {
	const columnKey = formulaColumns()[column].key;
	const raw = rawRowIdentity(row);
	const keys = [`${raw}\u001f${columnKey}`];
	// Only a row with no key of its own was ever kept by its number: a row
	// key such as 5 would otherwise take the note or value of whichever row
	// is fifth after a sort.
	if (isPlaceId(raw)) keys.push(`${actions.globalRowNumber(row)}\u001f${columnKey}`, `${legacyViewIdentity(raw)}\u001f${columnKey}`);
	return keys;
}

// migrateOverlay moves a cell's overlay saved under an earlier key to its
// current one, and says whether the cell has one.
function migrateOverlay(store, key, row, column) {
	if (Object.prototype.hasOwnProperty.call(store, key)) return true;
	const prior = priorKeys(row, column);
	const found = prior.find((candidate) => Object.prototype.hasOwnProperty.call(store, candidate));
	if (found === undefined) return false;
	const overlay = store[found];
	for (const candidate of prior) delete store[candidate];
	store[key] = overlay;
	return true;
}

export function formulaForCell(row, column) {
	const key = formulaCellKey(row, column);
	let formula = migrateOverlay(state.formulas, key, row, column) ? state.formulas[key] : null;
	if (typeof formula === "string") {
		// Kept before filters were: it counts every row.
		formula = createFormulaRecord(formula, { expression: formula }, { copied: true });
		state.formulas[key] = formula;
	}
	return currentFormula(key, formula) || null;
}

export function valueForCell(row, column) {
	const key = formulaCellKey(row, column);
	if (!migrateOverlay(state.values, key, row, column)) return { found: false, value: undefined };
	return { found: true, value: state.values[key] };
}

// calculatedFormulaForCell is the formula of the calculated column a cell is
// in, as the formula bar shows it, or "" for any other cell and for one with a
// value or formula typed over it.
export function calculatedFormulaForCell(row, column) {
	const shown = state.page?.columns[column];
	if (!shown?.calculated || !shown.expression || formulaForCell(row, column) || valueForCell(row, column).found) return "";
	return String(shown.expression).replace(/\r?\n|\r/g, " ").trim();
}

// noteForCell is the text of the note on a cell, or "".
export function noteForCell(row, column) {
	return noteText(storedNoteForCell(row, column));
}

// noteLocation is where the note kept under `key` is, for the notes list:
// { row, column } on a loaded row, { globalRow, column } on a row of this view
// that is not loaded, or { reason } when it cannot be reached from here (a
// column not shown, a row of another sort or filter, or one not loaded).
export function noteLocation(key) {
	const at = key.lastIndexOf("\u001f");
	const identity = key.slice(0, at);
	const columnKey = key.slice(at + 1);
	const columns = state.page?.columns || [];
	const column = columns.findIndex((entry) => entry.key === columnKey);
	if (column < 0) return { reason: "Its column is not shown" };
	const rows = state.page.rows?.length || 0;
	for (let row = 0; row < rows; row += 1) {
		if (rowIdentity(row) === identity) return { row, column };
	}
	// A row counted in its view: position:N is row N, offset:N the row after N.
	const position = identity.match(/^view:([^\u001e]*)\u001e(position|offset):(\d+)$/);
	if (position) {
		if (position[1] !== editScopeHash()) return { reason: "Written with another sort, filter or search" };
		return { globalRow: Number(position[3]) + (position[2] === "offset" ? 1 : 0), column };
	}
	return { reason: "Its row is not loaded" };
}

// noteColumnLabel is the heading of the column a note is kept in.
export function noteColumnLabel(key) {
	const columnKey = key.slice(key.lastIndexOf("\u001f") + 1);
	return state.page?.columns?.find((entry) => entry.key === columnKey)?.label || columnKey;
}

// storedNoteForCell is the note on a cell as kept (its text, or { text, owner,
// status }), or null.
export function storedNoteForCell(row, column) {
	const key = formulaCellKey(row, column);
	return migrateOverlay(state.notes, key, row, column) ? state.notes[key] : null;
}

// ownFormatForCell is the format set on this one cell, or null. Edits record
// it as what they replace, so undo puts back exactly what the cell had.
export function ownFormatForCell(row, column) {
	const key = formulaCellKey(row, column);
	if (!migrateOverlay(state.formats, key, row, column)) return null;
	const format = normalizeCellFormat(state.formats[key]);
	if (!format) delete state.formats[key];
	return format;
}

// A whole column's format is kept beside the cells' under a key no row has,
// so it covers every row of the table, loaded or not, and is saved, undone
// and removed with the column like any cell format.
export const columnFormatKey = (columnKey) => `\u001ecolumn\u001f${columnKey}`;
export function columnFormatFor(columnKey) {
	return normalizeCellFormat(state.formats[columnFormatKey(columnKey)]);
}

// formatForCell is the format a cell is shown in: what the cell sets of its
// own (number format, decimals, alignment), the rest from its column.
export function formatForCell(row, column) {
	return shownCellFormat(columnFormatFor(state.page.columns[column]?.key), ownFormatForCell(row, column));
}

export function shownCellFormat(columnFormat, ownFormat) {
	if (!columnFormat) return ownFormat;
	if (!ownFormat) return columnFormat;
	const shown = { ...columnFormat, ...ownFormat };
	if (ownFormat.numberFormat) {
		if (ownFormat.numberFormat === "custom") shown.code = ownFormat.code;
		else delete shown.code;
	}
	return normalizeCellFormat(shown);
}

export function overlayForCell(row, column) {
	const formula = formulaForCell(row, column);
	if (formula) return { kind: "formula", value: formula };
	const overlay = valueForCell(row, column);
	return overlay.found ? { kind: "value", value: overlay.value } : null;
}

// traceLocator finds loaded cells by row identity in one lookup each, so
// tracing many formulas works out each row's identity only once.
export function traceLocator() {
	const rows = new Map();
	let legacy = null;
	for (let index = 0; index < state.page.rows.length; index += 1) rows.set(rowIdentity(index), index);
	const columns = new Map(state.page.columns.map((column, index) => [column.key, index]));
	const loadedRows = new Map((state.pageRowNumbers || []).map((number, index) => [number, index]));
	return {
		rows,
		loadedRows,
		bound(binding) {
			let row = rows.get(binding.rowId);
			if (row === undefined) {
				// A binding saved before the view left out the columns shown has the older identity.
				if (!legacy) {
					legacy = new Map();
					for (let index = 0; index < state.page.rows.length; index += 1) {
						const raw = rawRowIdentity(index);
						if (isPlaceId(raw)) legacy.set(legacyViewIdentity(raw), index);
					}
				}
				row = legacy.get(binding.rowId);
			}
			const column = columns.get(binding.columnKey);
			return row === undefined || column === undefined ? null : { row, column };
		},
	};
}

// formulaReads lists the loaded cells a cell's formula refers to, read from
// its references as the evaluator resolves them: a name stands for its cells,
// a reference pinned to a row follows that row, and a LET name is not a
// reference. Nothing is evaluated, so an error, a cycle or a total still on its
// way does not cut the list short. A range is traced over the rows of it that
// are loaded. `unloaded` says some reference points at rows not loaded. Null
// when the cell holds no formula.
export function formulaReads(row, column, locator = traceLocator(), limit = 10000) {
	const formula = formulaForCell(row, column);
	if (!formula) return null;
	const found = new Map();
	let unloaded = false;
	const add = (cell) => {
		if (!cell) unloaded = true;
		else if (found.size < limit) found.set(`${cell.row}:${cell.column}`, cell);
	};
	const local = (reference) => {
		const parsed = parseCellReference(reference);
		const atRow = locator.loadedRows.get(parsed.globalRow);
		return atRow === undefined || parsed.column < 0 || parsed.column >= state.page.columns.length ? null : { row: atRow, column: parsed.column };
	};
	let tokens = [];
	try {
		tokens = expandNames(tokenizeFormula(formula.expression.startsWith("=") ? formula.expression.slice(1) : formula.expression), nameReference);
	} catch { /* a formula that no longer parses reads nothing */ }
	for (let index = 0; index < tokens.length; index += 1) {
		if (tokens[index].type !== "cell") continue;
		const reference = normalizeReference(tokens[index].value);
		try {
			if (tokens[index + 1]?.value === ":" && tokens[index + 2]?.type === "cell") {
				const endReference = normalizeReference(tokens[index + 2].value);
				index += 2;
				const bound = formula.ranges?.[`${reference}:${endReference}`];
				if (bound) {
					for (const binding of bound) add(locator.bound(binding));
					continue;
				}
				// The loaded rows inside the range, and a note when it runs past them.
				const first = parseCellReference(reference);
				const last = parseCellReference(endReference);
				const [top, bottom] = [Math.min(first.globalRow, last.globalRow), Math.max(first.globalRow, last.globalRow)];
				const [left, right] = [Math.max(0, Math.min(first.column, last.column)), Math.min(state.page.columns.length - 1, Math.max(first.column, last.column))];
				let rowsInside = 0;
				state.pageRowNumbers.forEach((number, atRow) => {
					if (number < top || number > bottom) return;
					rowsInside += 1;
					for (let atColumn = left; atColumn <= right; atColumn += 1) add({ row: atRow, column: atColumn });
				});
				if (rowsInside < bottom - top + 1 || right - left < Math.max(first.column, last.column) - Math.min(first.column, last.column)) unloaded = true;
				continue;
			}
			add(formula.bindings?.[reference] ? locator.bound(formula.bindings[reference]) : local(reference));
		} catch {
			unloaded = true;
		}
	}
	found.delete(`${row}:${column}`);
	return { formula, cells: [...found.values()], unloaded };
}

// screenSpills is where the lists of the blank sheet on screen go (list-spill.js).
function screenSpills() {
	const spills = spillsOf({ formulas: state.formulas, values: state.values }, {
		owner: state.activeWorksheetId,
		typeOf: columnTypeOf,
		again: () => state.formulaValueCache.clear(),
		each: (record, row, column) => {
			const value = asWritten(() => holdingRows(() => workedOut(record, new Set(), { spill: true })));
			if (typeof value === "string" && (value.startsWith("#") || value === hiddenRefusal)) throw Object.assign(new Error(value), { reason: errorReason(value, record) || null });
			return value;
		},
		scalar: (text) => {
			const value = asWritten(() => holdingRows(() => workedOut({ expression: `=${text}` }, new Set())));
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			return value;
		},
	});
	growForSpills(spills);
	return spills;
}

const columnTypeOf = (sheet, letters) => sheetColumnTypes(sheet)?.[columnLettersToIndex(letters)]?.type || "";
// A blank sheet read from another worksheet has its lists too.
listHooks.typeOf = columnTypeOf;
listHooks.spillsFor = (table, scalar, each) => spillsOf(table, { scalar, each, typeOf: columnTypeOf });

// growForSpills makes the sheet long and wide enough for the lists on it.
function growForSpills(spills) {
	if (!spills.keys.length || !state.page) return;
	const extent = extentOf(spills);
	if (extent.row <= state.page.rows.length && extent.column < state.page.columns.length) return;
	queueMicrotask(() => actions.growBlankSheet?.(spills.keys));
}

// spilledAt is the cell of a list shown in a loaded cell of a blank sheet
// (never its formula's own), or null.
export function spilledAt(row, column) {
	if (!isBlankSheetSource(state.source) || !state.page) return null;
	const spills = screenSpills();
	return spills.at.get(placeKey(state.pageRowNumbers[row] ?? row + 1, column)) || null;
}

// listAt is what a list formula's own cell shows of it, or null.
export function listAt(row, column) {
	if (!isBlankSheetSource(state.source) || !state.page) return null;
	return screenSpills().anchors.get(placeKey(state.pageRowNumbers[row] ?? row + 1, column)) || null;
}

// listNote says of a cell of a list where it comes from, or that it is cut.
export function listNote(row, column) {
	const own = listAt(row, column);
	if (own) return own.notes.join(" ");
	const cell = spilledAt(row, column);
	return cell ? `Part of the list from ${indexToLetters(cell.anchor.column)}${cell.anchor.row}: ${cell.expression}` : "";
}

// cutLists says whether a list on the sheet on screen shows only its first rows.
export const cutLists = () => isBlankSheetSource(state.source) && Boolean(state.page) && [...screenSpills().anchors.values()].some((list) => list.cut);

// cutListUnder is the cut list the cells selected (rows from 1, columns from 0)
// take in to its foot, or null: see cutListIn.
export const cutListUnder = (block) => (isBlankSheetSource(state.source) && state.page ? cutListIn(screenSpills(), block) : null);

export const listExtent = () => (isBlankSheetSource(state.source) && state.page ? extentOf(screenSpills()) : { row: 0, column: -1 });

export function getCellValue(row, column, stack = new Set()) {
	const key = formulaCellKey(row, column);
	const formula = formulaForCell(row, column);
	const overlay = valueForCell(row, column);
	if (!formula && overlay.found) return overlay.value;
	if (!formula && isBlankSheetSource(state.source) && state.page) {
		const spills = screenSpills();
		const at = state.pageRowNumbers[row] ?? row + 1;
		const filled = spills.at.get(placeKey(at, column));
		if (filled) {
			readElsewhere();
			return filled.value;
		}
		// A formula reading where a list is still to arrive waits for it.
		if (reading && pendingAt(spills, at, column)) return "#BUSY!";
	}
	if (formula && inSubtotal() && isSubtotal(formula.expression)) return "";
	if (!formula && formulaColumns()[column].calculated) {
		const columnKey = formulaColumns()[column].key;
		if (Object.prototype.hasOwnProperty.call(state.page.rows[row] || {}, columnKey)) return state.page.rows[row][columnKey];
		return getCalculatedColumnValue(row, columnKey, stack);
	}
	if (!formula) return state.page.rows[row][formulaColumns()[column].key];
	const kept = state.formulaValueCache.get(key);
	if (kept && (stack.size === 0 || kept.clean)) {
		noteRead(kept);
		if (stack.size > 0 && kept.hidden) noteHidden();
		return kept.value;
	}
	if (stack.has(key)) {
		cyclesMet += 1;
		return "#CYCLE!";
	}
	if (held?.busy?.has(key)) return "#BUSY!";
	stack.add(key);
	const frame = { at: { row, column }, reads: [], elsewhere: /\bTODAY\s*\(/i.test(formula.expression), notes: [], clean: true };
	const [outer, cyclesBefore, hiddenBefore] = [reading, cyclesMet, hiddenMet()];
	reading = frame;
	let result;
	try {
		result = evaluateFormula(formula, stack);
	} finally {
		reading = outer;
		stack.delete(key);
	}
	frame.clean = cyclesMet === cyclesBefore;
	// Worked out from a hidden figure, itself or through a cell it reads.
	if (hiddenMet() !== hiddenBefore) {
		frame.hidden = true;
		if (result !== "#BUSY!") result = "hidden";
	}
	noteRead(frame);
	// A whole-column answer still on its way is not kept: the cell asks again when it arrives.
	if (result === "#BUSY!") {
		if (held) (held.busy ||= new Set()).add(key);
		if (stack.size === 0 && !askingAhead()) waiting.set(column, row);
	} else if (stack.size === 0 || frame.clean) state.formulaValueCache.set(key, { ...frame, value: result });
	return result;
}

// The last cell of each column that waits for Snowflake's answer.
const waiting = new Map();

// askAheadFrom works out the formulas filled down from the ones that wait,
// loaded but off screen, so that their questions go in the same request while
// it has room (see question-queue.js). It stops at a formula of another shape,
// and after a moment, as it runs between two drawings.
queueHooks.askAhead = (room) => {
	const cells = [...waiting];
	waiting.clear();
	const until = Date.now() + queueHooks.aheadMs;
	const shape = (row, column) => formulaForCell(row, column)?.expression.replace(/\d+/g, "");
	holdingRows(() => {
		for (const [column, start] of cells) {
			if (!state.page?.columns[column] || start >= state.page.rows.length) continue;
			const filled = shape(start, column);
			for (const step of filled ? [1, -1] : []) {
				for (let row = start + step; row >= 0 && row < state.page.rows.length && room() && Date.now() < until && shape(row, column) === filled; row += step) getCellValue(row, column);
			}
		}
	});
};

// What the formula being worked out has read so far (see formula-cache.js),
// and how many cycles any has met: a value that met one depends on where the
// working out began, so it is not kept for other formulas.
let reading = null;
let cyclesMet = 0;

// noteRead tells the formula being worked out that it read a value kept, or
// just worked out, by another.
function noteRead(entry) {
	if (!reading) return;
	if (entry.elsewhere) reading.elsewhere = true;
	if (!entry.notes.length) return;
	reading.notes.push(...entry.notes);
	addNotes(entry.notes);
}

// readElsewhere marks it as reading more than this sheet's cells.
function readElsewhere() {
	if (reading) reading.elsewhere = true;
}

// cellsEdited forgets what formulas worked out from cells that were edited. On
// a blank sheet nothing else can have changed, so the rest is kept.
export function cellsEdited(keys) {
	forgetSpills();
	const cache = state.formulaValueCache;
	if (!cache?.size) return;
	// An edit may move a list, or clear its way: what read its cells is redone.
	if (Object.values(state.formulas || {}).some((record) => isListFormula(record?.expression ?? record))) {
		cache.clear();
		return;
	}
	const cells = sameSheet() ? keys.map(placeOf) : [null];
	if (cells.includes(null)) cache.clear();
	else dropDependents(cache, cells.map((place) => ({ row: place.row - 1, column: place.column })));
}

// The sheet the values kept were worked out on.
let keptOf = [];
function sameSheet() {
	const now = [state.formulaValueCache, state.page, state.values, state.formulas, state.names, state.worksheets];
	const same = isBlankSheetSource(state.source) && now.every((part, index) => part === keptOf[index]);
	keptOf = now;
	return same;
}

// renewFormulaValues is for a sheet drawn again: a table's rows, columns or
// view may be others, so everything is worked out again. A blank sheet keeps
// what only its own cells decide, as each edit has said which changed.
export function renewFormulaValues() {
	forgetSpills();
	if (sameSheet()) dropElsewhere(state.formulaValueCache);
	else state.formulaValueCache.clear();
}

function compiledCalculatedColumn(column) {
	const cacheKey = `${column.id}\u001f${column.name}\u001f${column.expression}`;
	let compiled = state.calculatedColumnCache.get(cacheKey);
	if (!compiled) {
		compiled = column.compiledExpression && column.references
			? { expression: column.expression, transformed: column.compiledExpression, references: column.references }
			: compileCalculatedExpression(column.expression, state.availableColumns);
		state.calculatedColumnCache.set(cacheKey, compiled);
	}
	return compiled;
}

function getCalculatedColumnValue(row, columnKey, stack = new Set()) {
	const definition = calculatedColumnDefinition(columnKey);
	if (!definition) return "#REF!";
	const key = `${rowIdentity(row)}\u001f${columnKey}`;
	if (stack.size === 0 && state.formulaValueCache.has(key)) return state.formulaValueCache.get(key).value;
	if (stack.has(key)) return "#CYCLE!";
	stack.add(key);
	let result;
	try {
		result = evaluateCalculatedExpression(compiledCalculatedColumn(definition), (dependencyKey) => {
			let value;
			if (isCalculatedColumnKey(dependencyKey)) value = getCalculatedColumnValue(row, dependencyKey, stack);
			else {
				// A column the rows were read without is not a blank one.
				if (state.page.restricted?.includes(dependencyKey)) throw new Error("#N/A");
				value = state.page.rows[row]?.[dependencyKey];
			}
			if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
			return value;
		}, (sheet, start, end) => sheetReader(state.worksheets).range(sheet, start, end));
	} catch (error) {
		result = error.message?.startsWith("#") ? error.message : "#FORMULA!";
	}
	stack.delete(key);
	if (stack.size === 0) state.formulaValueCache.set(key, { value: result, reads: [], elsewhere: true, notes: [], clean: true });
	return result;
}

// While a formula is worked out, or the rows drawn, the view cannot change, so
// what names its rows is worked out once and kept until that is done: a range
// of 10,000 cells asks for it several times for each.
let held = null;

export function holdingRows(run) {
	if (held) return run();
	held = {};
	try {
		return run();
	} finally {
		held = null;
	}
}

// boundRow is the first loaded row with an identity, as it is now or as edits
// were once saved, or -1.
function boundRow(rowId) {
	if (!held) return holdingRows(() => boundRow(rowId));
	if (!held.rows) {
		held.rows = new Map();
		for (let index = 0; index < state.page.rows.length; index += 1) {
			const raw = rawRowIdentity(index);
			for (const identity of [rowIdentity(index), ...(isPlaceId(raw) ? [legacyViewIdentity(raw)] : [])]) if (!held.rows.has(identity)) held.rows.set(identity, index);
		}
	}
	return held.rows.get(rowId) ?? -1;
}

export function rowIdentity(row) {
	const identity = rawRowIdentity(row);
	if (!isPlaceId(identity)) return identity;
	return `view:${editScopeHash()}\u001e${identity}`;
}

function rawRowIdentity(row) {
	return state.page.rowIds?.[row] || `position:${actions.globalRowNumber(row)}`;
}

const editScopeHash = () => (held ? held.scope ??= scopeHash(actions.createQuerySnapshot()) : scopeHash(actions.createQuerySnapshot()));
const legacyScopeHash = () => (held ? held.legacyScope ??= queryScopeHash(actions.createQuerySnapshot()) : queryScopeHash(actions.createQuerySnapshot()));

// legacyViewIdentity is a row's identity as edits were saved before the view
// left out the columns shown.
function legacyViewIdentity(raw) {
	return `view:${legacyScopeHash()}\u001e${raw}`;
}

// `from` is the record the text was copied or filled from, or typed over, for
// what it keeps of other sheets' filters (see shown-then.js).
export const createFormulaRecord = (expression, from = null, { copied = false } = {}) => holdingRows(() => formulaRecord(expression, from, copied));

function formulaRecord(expression, from, copied) {
	const bindings = {};
	const ranges = {};
	let tokens;
	try {
		// A name binds the cells it stands for, as the reference typed in its place would.
		tokens = expandNames(tokenizeFormula(expression.startsWith("=") ? expression.slice(1) : expression), nameReference);
	} catch {
		return { expression, bindings, ranges };
	}
	for (let index = 0; index < tokens.length; index += 1) {
		if (tokens[index].type !== "cell") continue;
		const reference = normalizeReference(tokens[index].value);
		try {
			const coordinates = localFormulaCoordinates(reference);
			bindings[reference] = { rowId: rowIdentity(coordinates.row), columnKey: formulaColumns()[coordinates.column].key };
		} catch { /* evaluator will return #REF! */ }
		if (tokens[index + 1]?.value !== ":" || tokens[index + 2]?.type !== "cell") continue;
		const endReference = normalizeReference(tokens[index + 2].value);
		try {
			// A blank sheet's rows never move, so its ranges are where they say. Listing
			// their cells would make a sheet of lookups too large to keep.
			if (!isBlankSheetSource(state.source)) ranges[`${reference}:${endReference}`] = rangeBindings(reference, endReference);
		} catch { /* evaluator will return #REF! */ }
	}
	const keys = screenColumnKeys();
	const sheetColumns = sheetColumnKeysFor(expression, sheetColumnKeys);
	const shownThen = shownThenFor(expression, {
		from, copied, live: liveTable,
		expand: (found) => expandNames(found, nameReference),
		find: (name) => {
			const worksheet = findWorksheet(state.worksheets, name);
			return worksheet && worksheet.id !== state.activeWorksheetId && tableCells.shows(worksheet) ? worksheet : null;
		},
	});
	// A list written inside another function keeps its columns as one does.
	const span = isListFormula(expression) || /\b(UNIQUE|SORT|SORTBY|FILTER|TAKE|CHOOSECOLS)\s*\(\s*(?:'[^']*'|[A-Za-z_][\w.]*)!/i.test(expression) ? keptSpan(expression, from) : null;
	return { expression, bindings, ranges, ...(span ? { listSpan: span } : {}), ...(keys ? { columns: columnKeysFor(expression, keys) } : {}), ...(Object.keys(sheetColumns).length ? { sheetColumns } : {}), ...(shownThen ? { shownThen } : {}) };
}

// keptSpan is the columns a list formula's range of several names (listSpan),
// kept with it: hiding one of them on that worksheet does not drop it. The same
// text entered again keeps those it had.
function keptSpan(expression, from) {
	if (from?.listSpan && from.expression === expression) return from.listSpan;
	const span = listSpan(expression);
	const keys = span ? sheetColumnKeys(span.sheet) : null;
	const found = keys ? span.letters.map((letters) => keys[columnLettersToIndex(letters)]) : [];
	return found.length && found.every(Boolean) ? found : null;
}

// The cells of ranges typed on the rows on screen, one list for all the
// formulas that name the same range.
let boundRanges = { page: null, scope: "", lists: new Map() };

function rangeBindings(reference, endReference) {
	const [start, end] = [reference, endReference].map(localFormulaCoordinates);
	if (boundRanges.page !== state.page || boundRanges.scope !== editScopeHash()) boundRanges = { page: state.page, scope: editScopeHash(), lists: new Map() };
	const key = `${reference}:${endReference}`;
	const known = boundRanges.lists.get(key);
	if (known) return known;
	const cells = [];
	for (let row = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row += 1) {
		for (let column = Math.min(start.column, end.column); column <= Math.max(start.column, end.column); column += 1) {
			cells.push({ rowId: rowIdentity(row), columnKey: formulaColumns()[column].key });
		}
	}
	boundRanges.lists.set(key, cells);
	return cells;
}

// nameReference is what a defined name of this worksheet stands for, or null.
export function nameReference(name) {
	const entry = findName(state.names, name);
	// The name's column is not on screen (hidden or removed).
	if (entry?.missing) throw new Error("#REF!");
	return entry?.reference || null;
}

// A cell formula reads other sheets' blank cells, their tables and, as last
// drawn this session, their pivots. A calculated column runs in Snowflake, so
// it reads only blank sheets, which are kept in the workbook.
const cellSheetReader = (formula = null) => sheetReader(state.worksheets, { shownThen: formula?.shownThen, own: state.activeWorksheetId, pivotValues: (worksheet) => pivotValuesOf(worksheet.id), pivotData: (worksheet) => pivotDataOf(worksheet.id), tables: tableCells });

// readSheet reads another sheet through `read`; an error there is this
// formula's error, and a sheet the workbook does not have is said to be missing.
function readSheet(name, read, formula = null) {
	readElsewhere();
	if (!findWorksheet(state.worksheets, name)) throw missingSheet(name);
	const value = read(cellSheetReader(formula));
	if (isErrorValue(value)) throw new Error(value);
	return value;
}

// sheetRowsTotal is a range of another sheet in SUM and the like. A long one
// is Snowflake's total, which leaves out what was typed over those columns.
function sheetRowsTotal(formula, name, start, end, stack, want) {
	const answer = readSheet(name, (reader) => reader.rows(name, start, end, stack, want), formula);
	if (answer.totals) {
		const [first, last] = [start, end].map((reference) => columnLettersToIndex(normalizeReference(reference).replace(/\d+$/, ""))).sort((left, right) => left - right);
		const sheet = findWorksheet(state.worksheets, name).id;
		for (let column = first; column <= last; column += 1) noteTotalled(formula, indexToLetters(column), indexToLetters(column), true, sheet);
	}
	return answer;
}

// isThisSheet says whether a sheet name in a formula is the sheet on screen,
// and isThisBlankSheet whether that is a blank one.
function isThisSheet(name) {
	const worksheet = findWorksheet(state.worksheets, name);
	return Boolean(worksheet && worksheet.id === state.activeWorksheetId && !isPivotWorksheet(worksheet) && !state.pivotResult);
}
const isThisBlankSheet = (name) => isThisSheet(name) && Boolean(blankSheetTable(findWorksheet(state.worksheets, name)));

// loadedHere says whether a reference naming the sheet on screen is among its
// loaded rows, and so read as this sheet's own.
function loadedHere(name, ...references) {
	return isThisSheet(name) && (isThisBlankSheet(name) || references.every((reference) => state.pageRowNumbers.includes(parseCellReference(reference).globalRow)));
}

function thisSheetRange(start, end, stack, formula) {
	return !/\d/.test(start) && !/\d/.test(end) ? resolveWholeColumns(start, end, stack, formula) : resolveFormulaRange(start, end, stack, formula);
}

// The ranges each formula totalled when it was last worked out, and whether
// Snowflake did (its own values) or the loaded cells were read (typed ones
// included), for the formula's tooltip to say.
const totalledRanges = new WeakMap();

function noteTotalled(formula, start, end, whole, sheet = "") {
	const list = totalledRanges.get(formula);
	if (list) list.push({ start: start.replaceAll("$", ""), end: end.replaceAll("$", ""), whole, sheet });
}

// typedTotalNote says how the values typed over this sheet's cells count in
// what a formula totals: "Includes 1 typed value", or that Snowflake's total
// leaves them out, as it does those typed on another sheet it totals; "" when
// none is in its ranges.
export function typedTotalNote(formula) {
	const ranges = totalledRanges.get(formula) || [];
	return [typedHereNote(formula, ranges.filter((range) => !range.sheet)), ...typedElsewhereNotes(ranges.filter((range) => range.sheet))].filter(Boolean).join("\n");
}

// The sheets whose whole columns each formula read, with how many of their
// rows that came to (null when not known), or that they were every row of a
// table inside ALLROWS.
const coveredSheets = new WeakMap();

function noteCovered(formula, sheet, rows, loadedOnly = false, typed = 0) {
	coveredSheets.get(formula)?.set(sheet, { sheet, rows: Number.isFinite(rows) ? rows : null, loadedOnly, shown: inSubtotal(), typed: Math.max(typed, coveredSheets.get(formula).get(sheet)?.typed || 0) });
}

// coveredNote says which rows a formula's whole columns cover, where its own
// sheet's view leaves some out: "42 of 78 rows: filtered on this sheet".
// Another worksheet's are read as if unfiltered, so only the values typed over
// them and ALLROWS are said of it.
export function coveredNote(formula) {
	return [...(coveredSheets.get(formula) || [])].map(([, { sheet, ...covered }]) => [
		coveredSheetNote(sheet, covered),
		covered.typed ? `Reads ${typedCountText(covered.typed)} on ${(sheet && state.worksheets.find((each) => each.id === sheet)?.name) || "this sheet"}` : "",
	].filter(Boolean).join("\n")).filter(Boolean).join("\n");
}

function coveredSheetNote(sheet, { rows, loadedOnly, everyRow, shown }) {
	const worksheet = sheet ? state.worksheets.find((each) => each.id === sheet) : null;
	const table = worksheet ? liveTable(worksheet) : null;
	if (sheet && !table) return "";
	const view = sheet ? table.runtime || table.view || {} : state;
	if (everyRow) return narrowed(view) ? `Every row of ${worksheet?.name || "this sheet"}, whatever its filters` : "";
	// Only SUBTOTAL follows another worksheet's filter.
	if (sheet && !shown) return "";
	return coverageText({
		rows, loadedOnly, total: view.exactCount ?? null, approximate: view.page?.approximateRows ?? (table ? describedSource(table.source, table.connection || "")?.approximateRows : null) ?? null,
		filtered: Boolean(view.filters?.length), searched: Boolean(view.search), unique: view.unique === true, sheet: worksheet?.name || "this sheet",
	});
}

const narrowed = (view) => Boolean(view.search || view.filters?.length || view.unique);

// leavesRowsOut says whether this worksheet's filter, search or unique rows
// leave rows out of its whole columns a formula reads, which ALLROWS would take
// in.
export const leavesRowsOut = (formula) => Boolean(formula?.shownThen) || !/\bSUBTOTAL\s*\(/i.test(formula?.expression || "") && [...(coveredSheets.get(formula)?.values() || [])].some(({ sheet, everyRow }) => !sheet && !everyRow && !isBlankSheetSource(state.source) && narrowed(state));

// heldNote says which sheets' filters a formula keeps, of the last working out.
export const heldNote = (formula) => (formula?.shownThen ? Object.entries(formula.shownThen).map(([id, then]) => {
	const name = state.worksheets.find((each) => each.id === id)?.name;
	return name ? shownThenNote(name, then, sheetColumnsShown(name) || []) : "";
}).filter(Boolean).join("\n") : "");

// formulaBarNote is what is said beside the formula bar of a formula that has
// a value: the rows it covers, typed values that are not in it or, in a total
// of whole columns, that are, and a restricted column it still tells of.
export function formulaBarNote(formula) {
	if (!formula) return "";
	const whole = (totalledRanges.get(formula) || []).some((range) => !/\d/.test(range.start));
	return [hiddenReadNote(formula), heldNote(formula), coveredNote(formula), typedTotalNote(formula).split("\n").filter((line) => whole || line.endsWith("not included")).join("\n"), restrictedUseNote(formula)].filter(Boolean).join("\n");
}

// hiddenReadNote says which letters of a formula stand for hidden columns:
// "Reads Net sales, hidden on Worksheet 1 (written H)".
export function hiddenReadNote(formula) {
	const lines = [];
	const add = (table, columns, where, read = []) => {
		const hidden = new Set(table.source === state.source ? state.columnLayout?.hidden : table.columnLayout?.hidden);
		const label = labelIn(table, table.source === state.source ? state.availableColumns || [] : read);
		for (const [letters, key] of Object.entries(columns || {})) if (hidden.has(key)) lines.push(`Reads ${label(key)}, hidden${where} (written ${letters})`);
	};
	if (formula?.columns && !state.pivotResult) add({ source: state.source, columnLayout: state.columnLayout, calculatedColumns: state.calculatedColumns, runtime: state }, formula.columns, "");
	for (const [sheet, letters] of Object.entries(formula?.sheetColumns || {})) {
		const worksheet = findWorksheet(state.worksheets, sheet);
		const table = liveTable(worksheet);
		if (table) add(table, letters, ` on ${worksheet.name}`, sheetColumnsShown(worksheet.name) || []);
	}
	return lines.join("\n");
}

// restrictedUseNote says that a formula reads a calculated column built from a
// restricted one, as its figure goes on telling of that one: "Reads Pay copy,
// built from Pay, restricted".
export function restrictedUseNote(formula) {
	const lines = [];
	const add = (table, keys) => {
		const own = table.source === state.source ? state.columnLayout?.restricted || [] : [];
		const layout = { restricted: [...new Set([...sharedRestrictions(state.worksheets, table.source), ...own])] };
		if (!layout.restricted.length) return;
		const label = labelIn(table, table.source === state.source ? state.availableColumns || [] : []);
		for (const key of new Set(keys)) {
			const reached = layout.restricted.includes(key) ? [] : restrictedReached([key], table.calculatedColumns, layout);
			if (reached.length) lines.push(`Reads ${label(key)}, built from ${reached.map(label).join(", ")}, restricted`);
		}
	};
	const here = Object.values(formula?.columns || {});
	if (here.length) add({ source: state.source, calculatedColumns: state.calculatedColumns, runtime: state }, here);
	for (const [sheet, letters] of Object.entries(formula?.sheetColumns || {})) {
		const table = liveTable(findWorksheet(state.worksheets, sheet));
		if (table) add(table, Object.values(letters));
	}
	return [...new Set(lines)].join("\n");
}

function typedElsewhereNotes(ranges) {
	const left = new Map();
	for (const { sheet, start } of ranges) left.set(sheet, new Set([...(left.get(sheet) || []), ...typedOnSheet(sheet, start)]));
	return [...left].map(([sheet, keys]) => (keys.size ? `Snowflake values: ${typedCountText(keys.size)} on ${state.worksheets.find((worksheet) => worksheet.id === sheet)?.name} not included` : ""));
}

function typedHereNote(formula, ranges) {
	if (!ranges.length || isBlankSheetSource(state.source)) return "";
	const stores = [state.values || {}, state.formulas || {}];
	const included = new Set();
	const excluded = new Set();
	let rows = null;
	for (const { start, end, whole } of ranges) {
		const [first, last] = [start, end].map((reference) => columnLettersToIndex(reference.replace(/\d+$/, "").toUpperCase())).sort((left, right) => left - right);
		const keys = formulaColumns().slice(Math.max(0, first), last + 1).flatMap((column) => stores.flatMap((store) => overlayKeysOfColumn(store, column.key)));
		if (whole) {
			for (const key of keys) excluded.add(key);
			continue;
		}
		if (!keys.length) continue;
		const bound = formula.ranges?.[`${normalizeReference(start)}:${normalizeReference(end)}`];
		if (bound) {
			const cells = new Set(bound.map((binding) => `${binding.rowId}\u001f${binding.columnKey}`));
			for (const key of keys) if (cells.has(key)) included.add(key);
			continue;
		}
		rows ||= traceLocator().rows;
		const [from, to] = [start, end].map((reference) => Number(reference.match(/\d+$/)?.[0]) || null).sort((left, right) => left - right);
		for (const key of keys) {
			const row = state.pageRowNumbers[rows.get(key.slice(0, key.lastIndexOf("\u001f")))];
			if (row !== undefined && (!from || (row >= from && row <= to))) included.add(key);
		}
	}
	return [included.size ? `Includes ${typedCountText(included.size)}` : "", excluded.size ? `Snowflake values: ${typedCountText(excluded.size)} on this sheet not included` : ""].filter(Boolean).join("\n");
}

const evaluateFormula = (formula, stack) => asWritten(() => holdingRows(() => workedOut(formula, stack)));

// `spill` works a conditional total with many criteria out for the cells that
// list it (list-spill.js), as an array.
function workedOut(formula, stack = new Set(), { spill = false } = {}) {
	totalledRanges.set(formula, []);
	coveredSheets.set(formula, new Map());
	const partial = () => Boolean(state.page.nextCursor || state.page.previousCursor);
	const total = (start, end, answer) => {
		noteTotalled(formula, start, end, Boolean(answer?.totals));
		return answer;
	};
	// A column the formula refers to is not on screen (hidden or removed),
	// here or on the other sheet it reads.
	if (formula.missing || formula.sheetMissing) return "#REF!";
	// A conditional total with many criteria lists only on a blank sheet; on a
	// table's sheet it is worked out, and said to give several values.
	if (!spill && isListFormula(formula.expression) && (isBlankSheetSource(state.source) || !isEachFormula(formula.expression))) return listValue(formula);
	let approximate = false;
	const { resolvers, reason } = withReasons({
		...(spill ? { spill } : {}),
		// A whole column of this sheet or of another: of a table, or of cells.
		isTable: (sheet) => !blankSheetTable(findWorksheet(state.worksheets, sheet)),
		...(isBlankSheetSource(state.source) ? { spillValues: (reference) => spillValues(screenSpills(), reference, state.formulas) } : {}),
		name: nameReference,
		reference: (reference) => resolveFormulaReference(reference, stack, formula),
		isNumber: (reference) => cellHoldsNumber(reference, stack, formula),
		range: (start, end) => resolveFormulaRange(start, end, stack, formula),
		rows: (start, end, want) => total(start, end, resolveFormulaRows(start, end, stack, formula, want)),
		columns: (start, end, want) => {
			const answer = total(start, end, resolveWholeColumns(start, end, stack, formula, want));
			// The nth number is read by itself, with no count of the rows.
			noteCovered(formula, "", want?.nth && answer.totals ? null : answer.totals ? answer.totals.rows : state.page.rows.length, !answer.totals && partial());
			return answer;
		},
		everyRow: (set) => everyRowResolvers(set, state.activeWorksheetId, (id, letters) => {
			const sheet = id === state.activeWorksheetId ? "" : id;
			if (sheet) readElsewhere();
			for (const column of new Set(letters)) noteTotalled(formula, column, column, true, sheet);
			coveredSheets.get(formula)?.set(`${sheet}\u001fevery row`, { sheet, everyRow: true });
		}),
		approximate: () => { approximate = true; },
		refused: (why) => { throw sheetError("#VALUE!", why); },
		shownThen: (sheet) => Boolean(formula.shownThen?.[findWorksheet(state.worksheets, sheet)?.id]),
		subtotal: asShown,
		row: () => (reading?.at ? state.pageRowNumbers[reading.at.row] : null),
		conditional: (question) => {
			const letters = new Set([...question.conditions.map((condition) => condition.column), question.sum, ...(question.want?.times || [])]);
			const elsewhere = question.sheet && question.sheet !== state.activeWorksheetId ? question.sheet : "";
			if (elsewhere) readElsewhere();
			if (elsewhere) for (const column of letters) noteTotalled(formula, column, column, true, elsewhere);
			let answer;
			const hiddenSoFar = hiddenMet();
			try {
				answer = resolveConditionalColumns(question, stack, formula);
			} catch (error) {
				// Refused, with nothing else it read hidden: the screen may show
				// the hiding pivot's own figure (screen-figure.js).
				if (elsewhere && error.message === hiddenRefusal && hiddenSoFar === before && reading) reading.asked = question;
				throw error;
			}
			if (!elsewhere) for (const column of letters) noteTotalled(formula, column, column, !answer.cells);
			// Under conditions the answer counts the rows that meet them, not those looked through.
			noteCovered(formula, elsewhere, answer.cells ? answer.sums.length : question.conditions.length || question.want?.nth ? null : answer.rows, Boolean(answer.cells) && !elsewhere && partial());
			return answer;
		},
		lookup: (question) => {
			const elsewhere = question.sheet && question.sheet !== state.activeWorksheetId ? question.sheet : "";
			if (elsewhere) {
				readElsewhere();
				noteCovered(formula, elsewhere, null);
				for (const column of [question.column, ...question.returns]) noteTotalled(formula, column, column, true, elsewhere);
			}
			return elsewhere ? otherSheetLookup({ ...question, everyRow: !inSubtotal() }) : resolveLookupColumns(question, stack, formula);
		},
		// A reference naming the sheet the formula is on ('Targets'!C:C on
		// Targets) is read as this sheet's own, so a formula inside the range it
		// totals is a #CYCLE!, not counted twice.
		sheetReference: (sheet, reference) => (loadedHere(sheet, reference) ? resolveFormulaReference(reference, stack, formula) : readSheet(sheet, (reader) => reader.reference(sheet, reference, stack), formula)),
		sheetRange: (sheet, start, end) => ((/\d/.test(start) ? loadedHere(sheet, start, end) : isThisBlankSheet(sheet)) ? thisSheetRange(start, end, stack, formula) : readSheet(sheet, (reader) => reader.range(sheet, start, end, stack), formula)),
		sheetColumns: (sheet, start, end) => {
			if (isThisBlankSheet(sheet)) return resolveWholeColumns(start, end, stack, formula);
			const answer = readSheet(sheet, (reader) => reader.columns(sheet, start, end, stack));
			const worksheet = findWorksheet(state.worksheets, sheet);
			if (Array.isArray(answer) && tableCells.shows(worksheet)) {
				const width = Math.abs(columnLettersToIndex(normalizeReference(end)) - columnLettersToIndex(normalizeReference(start))) + 1;
				noteCovered(formula, worksheet.id, answer.length / width, false, tableCells.typedIn(worksheet, start, end));
			}
			return answer;
		},
		// The table on screen looks its own columns up; another's are its cells,
		// or stand for themselves when it has too many rows.
		sheetLookup: (sheet, start, end) => {
			if (isThisBlankSheet(sheet)) return thisSheetRange(start, end, stack, formula);
			if (isThisSheet(sheet) && !isBlankSheetSource(state.source)) return { wholeColumns: { start: start.replaceAll("$", "").toUpperCase(), end: end.replaceAll("$", "").toUpperCase() } };
			return readSheet(sheet, (reader) => reader.lookupColumns(sheet, start, end, stack));
		},
		sheetRows: (sheet, start, end, want) => (loadedHere(sheet, start, end) ? resolveFormulaRange(start, end, stack, formula) : sheetRowsTotal(formula, sheet, start, end, stack, want)),
		list: (argument, want) => {
			readElsewhere();
			return listHooks.figures(argument, {
				formulas: state.formulas, record: formula, blank: isBlankSheetSource(state.source), spills: screenSpills,
				scalar: (text) => {
					const value = asWritten(() => holdingRows(() => workedOut({ expression: `=${text}` }, new Set())));
					if (typeof value === "string" && value.startsWith("#")) throw new Error(value);
					return value;
				},
			}, want);
		},
		pivotData: (sheet, valueName, pairs) => {
			readElsewhere();
			return cellSheetReader().pivotData(sheet, valueName, pairs);
		},
	});
	const before = hiddenMet();
	if (reading) delete reading.asked;
	const worked = noting(() => whileWorkingOut(formula.expression, () => evaluateFormulaExpression(formula.expression, resolvers)));
	const hidden = hiddenMet() !== before;
	// A criterion read from a hidden cell is no name of a group.
	if (reading && hiddenMet() !== before + 1) delete reading.asked;
	const result = hidden && worked.result !== "#BUSY!" ? "hidden" : worked.result;
	const notes = hidden ? [...worked.notes, hiddenNote] : worked.notes;
	if (reading) reading.notes = notes;
	sheetNotes.set(formula, { result, reason: reason(result), notes: approximate ? [estimateNote, ...notes] : notes, approximate });
	return result;
}

// refusedConditional is the conditional a cell's formula was refused under
// hiding, once the cell has been worked out, or null.
export const refusedConditional = (row, column) => state.formulaValueCache.get(formulaCellKey(row, column))?.asked || null;

// listValue is what a list formula's own cell shows: the first value of its
// list, or why there is none.
function listValue(formula) {
	const own = reading?.at ? listAt(reading.at.row, reading.at.column) : null;
	readElsewhere();
	if (!own) {
		const reason = { code: "#VALUE!", summary: "gives a list, which goes on a blank sheet.", detail: "Add a sheet and type it there." };
		sheetNotes.set(formula, { result: "#VALUE!", reason, notes: [] });
		return "#VALUE!";
	}
	if (own.value === hiddenRefusal) noteHidden();
	sheetNotes.set(formula, { result: own.value, reason: own.reason, notes: own.notes });
	return own.value;
}

// What each formula's last working out had to say of the other sheets it read,
// and whether its answer is an estimate.
const sheetNotes = new WeakMap();
const estimateNote = "Approximate: Snowflake's estimate over all the rows, without sorting the whole column. Column statistics gives the same kind of figure";

// isEstimate says whether a formula's answer is Snowflake's estimate, which
// its cell marks with ≈.
export const isEstimate = (formula) => sheetNotes.get(formula)?.approximate === true;

// sheetCellNotes is that as lines for the formula's tooltip: "" for none.
export const sheetCellNotes = (formula) => (sheetNotes.get(formula)?.notes || []).join("\n");

// errorReason says why a formula shows `value`, an error, when more is known
// than the error itself says: see errorExplanation.
export function errorReason(value, formula) {
	const known = formula ? sheetNotes.get(formula) : null;
	const why = known && known.result === value ? known.reason : null;
	if (value !== "#REF!") return why || formulaProblem(value, formula?.expression);
	return hiddenColumnReason(formula) || why || "";
}

// resolveLookupColumns answers XLOOKUP and VLOOKUP over whole columns:
// Snowflake finds the first row, in the order on screen, whose column equals
// the value. Only where the loaded rows are the whole result are they handed
// back for the formula to search itself: a value that is not among part of the
// rows may still be in the table, so where Snowflake cannot look, the formula
// says that and never #N/A.
function resolveLookupColumns({ column, value, returns, position = false, last = false }, stack, formula) {
	const page = state.page;
	const indexes = [column, ...returns].map(columnLettersToIndex);
	if (indexes.some((index) => index < 0 || index >= formulaColumns().length) || !page.rows.length) throw new Error("#REF!");
	const loaded = () => {
		const read = (letters) => resolveFormulaRange(`${letters}${state.pageRowNumbers[0]}`, `${letters}${state.pageRowNumbers.at(-1)}`, stack, formula);
		return { cells: read(column), returns: returns.map(read) };
	};
	if (!(page.nextCursor || page.previousCursor)) return loaded();
	const warehouse = page.supportsWarehouseFormulas === true;
	if (indexes.some((index) => formulaColumns()[index].calculated && !warehouse)) throw notSearched("this table's calculated columns are worked out for the loaded rows only");
	// A number is looked for as a number, as the loaded cells compare it.
	const question = { column: formulaColumns()[indexes[0]].key, value: lookedUp(value), returns: indexes.slice(1).map((index) => formulaColumns()[index].key), ...(position ? { position } : {}), ...(last ? { last } : {}) };
	const whole = wholeColumnLookup(question, () => { state.formulaValueCache.clear(); actions.renderVirtualRows(true); });
	unanswered(whole);
	if (whole?.status === "ready") return whole.totals;
	throw notSearched(whole?.reason || whole?.error);
}

// unanswered throws what a formula shows while a whole-column question has no
// answer: it is on its way, was not agreed to, or was stopped.
function unanswered(whole) {
	if (whole?.status === "loading") throw new Error("#BUSY!");
	if (whole?.status === "blocked") throw new Error("#BLOCKED!");
	if (whole?.status === "stopped") throw stoppedError();
}

// resolveConditionalColumns answers COUNTIF, SUMIFS and the rest over whole
// columns: Snowflake totals the sum column over the rows whose columns meet
// every criterion, in the filters and search on screen. Where this view cannot
// be totalled (or the loaded rows are the whole result), the loaded cells of
// each column are handed back for the formula to match itself; a read that
// failed says so.
function resolveConditionalColumns({ conditions, sum, sheet, want = null }, stack, formula) {
	if (sheet && sheet !== state.activeWorksheetId) return otherSheetConditional({ sheet, conditions, sum, want, everyRow: !inSubtotal() });
	const page = state.page;
	const times = want?.times || [];
	const letters = [...conditions.map((condition) => condition.column), sum, ...times];
	const indexes = letters.map(columnLettersToIndex);
	if (indexes.some((index) => index < 0 || index >= formulaColumns().length) || !page.rows.length) throw new Error("#REF!");
	const sumIndex = indexes[conditions.length];
	const loaded = () => {
		const read = (column) => resolveFormulaRange(`${column}${state.pageRowNumbers[0]}`, `${column}${state.pageRowNumbers.at(-1)}`, stack, formula);
		return { cells: conditions.map((condition) => read(condition.column)), sums: read(sum), ...(times.length ? { factors: times.map(read) } : {}) };
	};
	if (!(page.nextCursor || page.previousCursor)) return loaded();
	const warehouse = page.supportsWarehouseFormulas === true;
	if (indexes.some((index) => formulaColumns()[index].calculated && !warehouse)) return loaded();
	const when = conditions.map((condition, position) => ({ column: formulaColumns()[indexes[position]].key, criterion: condition.criterion }));
	const asked = times.length ? { times: indexes.slice(-times.length).map((index) => formulaColumns()[index].key) } : want;
	const whole = wholeColumnTotals([formulaColumns()[sumIndex].key], () => { state.formulaValueCache.clear(); actions.renderVirtualRows(true); }, { summary: false, when, want: asked });
	unanswered(whole);
	if (whole?.status === "ready") return whole.totals;
	// A count of 0 among the loaded rows would read as "not in the table".
	if (whole?.status === "failed") throw notTotalled(whole.error);
	if (isPlace(want)) throw notWorkedOut();
	return loaded();
}

const notTotalled = (error) => sheetError("#VALUE!", { summary: `got no answer from Snowflake${error ? `: ${String(error).replace(/[.!?]$/, "")}` : ""}.`, detail: "Press F2 then Enter to ask again." });

function columnLettersToIndex(letters) {
	return [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

// notWorkedOut is why a median or percentile has no answer where a total would
// fall back on the loaded rows: it would be of those rows alone.
const notWorkedOut = () => sheetError("#VALUE!", { summary: "could not be worked out over all the rows of this view.", detail: "Column statistics shows the median, smallest, largest and different values of a whole column." });

// resolveFormulaRows answers a range in SUM, COUNT and the other aggregates. The
// loaded cells are read where they hold it; a range that runs past the loaded
// rows (F2:F5000000, or a name for a long selection) is totalled by Snowflake
// over those rows of the result, in its sort, filters and search.
function resolveFormulaRows(startReference, endReference, stack, formula, want = null) {
	const rangeKey = `${normalizeReference(startReference)}:${normalizeReference(endReference)}`;
	const start = parseCellReference(startReference);
	const end = parseCellReference(endReference);
	const from = Math.min(start.globalRow, end.globalRow);
	const to = Math.max(start.globalRow, end.globalRow);
	const loaded = state.pageRowNumbers.includes(from) && state.pageRowNumbers.includes(to);
	const page = state.page;
	if (formula.ranges?.[rangeKey] || loaded || !(page.nextCursor || page.previousCursor)) return resolveFormulaRange(startReference, endReference, stack, formula);
	const [first, last] = [start.column, end.column].sort((left, right) => left - right);
	if (first < 0 || last >= formulaColumns().length) throw new Error("#REF!");
	if (isPlace(want) && first !== last) throw oneColumnAtATime();
	const columns = totalsColumns({ mode: "columns", startColumn: first, endColumn: last, columns: formulaColumns(), supportsWarehouseFormulas: page.supportsWarehouseFormulas === true });
	const whole = columns ? wholeColumnTotals(columns, () => { state.formulaValueCache.clear(); actions.renderVirtualRows(true); }, { summary: false, rows: { from, to }, want }) : null;
	unanswered(whole);
	if (whole?.status === "ready") return { totals: whole.totals };
	// The loaded rows alone would read as the whole total.
	if (whole?.status === "failed") throw notTotalled(whole.error);
	throw new Error("#REF!");
}

// resolveWholeColumns answers F:F in SUM, COUNT and the other aggregates. When the
// table has more rows than the browser holds, Snowflake totals every row, in
// the filters and search on screen (the cell shows #BUSY! meanwhile). When the
// loaded rows are the whole result, or Snowflake cannot say, the loaded rows
// are read, as a range would be.
function resolveWholeColumns(startLetters, endLetters, stack, formula, want = null) {
	const page = state.page;
	const [first, last] = [columnLettersToIndex(startLetters), columnLettersToIndex(endLetters)].sort((left, right) => left - right);
	if (first < 0 || last >= formulaColumns().length || !page.rows.length) throw new Error("#REF!");
	const cut = cutListUnder({ top: 1, bottom: Infinity, left: first, right: last });
	if (cut) throw cutListError(cut);
	const loaded = () => resolveFormulaRange(`${startLetters}${state.pageRowNumbers[0]}`, `${endLetters}${state.pageRowNumbers.at(-1)}`, stack, formula);
	if (!(page.nextCursor || page.previousCursor)) return loaded();
	if (isPlace(want) && first !== last) throw oneColumnAtATime();
	const columns = totalsColumns({ mode: "columns", startColumn: first, endColumn: last, columns: formulaColumns(), supportsWarehouseFormulas: page.supportsWarehouseFormulas === true });
	const whole = columns ? wholeColumnTotals(columns, () => { state.formulaValueCache.clear(); actions.renderVirtualRows(true); }, { summary: false, want }) : null;
	unanswered(whole);
	if (whole?.status === "ready") return { totals: whole.totals };
	// The loaded rows alone would read as the whole total.
	if (whole?.status === "failed") throw notTotalled(whole.error);
	if (isPlace(want)) throw notWorkedOut();
	return loaded();
}

function formulaReferenceContext() {
	return {
		parseCellReference,
		pageRowNumbers: state.pageRowNumbers,
		columnCount: formulaColumns().length,
		rowCount: state.page.rows.length,
		boundRow,
		getCellValue,
	};
}

export function localFormulaCoordinates(reference) {
	return localCoordinates(reference, formulaReferenceContext());
}

export function coordinatesForBinding(binding) {
	return bindingCoordinates(binding, formulaReferenceContext(), formulaColumns());
}

// cellHoldsNumber answers ISNUMBER for one cell. The warehouse sends numbers as
// text ("2593.00"), so a table value counts as a number when its column holds
// numbers; a typed value or a formula's result is a number only when it is one.
function cellHoldsNumber(reference, stack, formula) {
	let value;
	try {
		value = resolveFormulaReference(reference, stack, formula);
	} catch {
		return false;
	}
	if (typeof value === "number") return Number.isFinite(value);
	if (typeof value !== "string" || value.trim() === "" || !Number.isFinite(Number(value))) return false;
	const { row, column } = referenceCoordinates(reference, formula, formulaReferenceContext(), formulaColumns());
	return ["number", "currency", "percent"].includes(formulaColumns()[column]?.type) && !overlayForCell(row, column) && !formulaForCell(row, column);
}

function resolveFormulaReference(reference, stack, formula) {
	if (reading && isBlankSheetSource(state.source)) {
		const { column, globalRow } = parseCellReference(reference);
		reading.reads.push({ top: globalRow - 1, bottom: globalRow - 1, left: column, right: column });
	}
	return resolveReference(reference, stack, formula, formulaReferenceContext(), formulaColumns());
}

// resolveFormulaRange is the values of a range, read once for all the formulas
// that name it until one of its cells changes. They are shared: not to be changed.
function resolveFormulaRange(startReference, endReference, stack, formula) {
	const text = `${normalizeReference(startReference)}:${normalizeReference(endReference)}`;
	// Cells typed on rows since sorted are pinned to them, whatever the range says now.
	const pinned = formula.ranges?.[text];
	const key = inSubtotal() ? `subtotal\u001f${text}` : pinned || `range\u001f${text}`;
	const [start, end] = [startReference, endReference].map(parseCellReference);
	const block = { top: Math.min(start.globalRow, end.globalRow) - 1, bottom: Math.max(start.globalRow, end.globalRow) - 1, left: Math.min(start.column, end.column), right: Math.max(start.column, end.column) };
	reading?.reads.push(block);
	const cut = cutListUnder({ ...block, top: block.top + 1, bottom: block.bottom + 1 });
	if (cut) throw cutListError(cut);
	const kept = state.formulaValueCache.get(key);
	if (kept) {
		noteRead(kept);
		return kept.values;
	}
	const frame = { reads: [block], elsewhere: false, notes: [] };
	const [outer, cyclesBefore] = [reading, cyclesMet];
	reading = frame;
	try {
		frame.values = resolveRange(startReference, endReference, stack, formula, formulaReferenceContext(), formulaColumns());
	} finally {
		reading = outer;
		if (frame.elsewhere) readElsewhere();
	}
	if (cyclesMet === cyclesBefore) state.formulaValueCache.set(key, frame);
	return frame.values;
}
