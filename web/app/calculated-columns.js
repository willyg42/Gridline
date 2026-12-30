// The calculated column dialog: adding, editing, and deleting a column defined
// by a formula. The rules are in calculated-column-model.js and the formula
// assistant is in formula-assistant.js; this file reads and writes the live
// state and the DOM.
import { calculatedColumnMetadata, compileCalculatedExpression, createCalculatedColumn, evaluateCalculatedExpression, returnsText, textFormatSupported } from "./globals.js";
import { elements } from "./elements.js";
import { openDocked } from "./docked-panels.js";
import { refreshFormulaHighlight } from "./formula-highlight.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { announce } from "./announce.js";
import { normalizeColumnLayout } from "./columns-panel.js";
import { withheldKeys } from "./table-rules.js";
import { authoringColumns, handleFormulaAssistantKey, onSuggestionAccepted, overrideDiagnostic, renderFormulaAssistant } from "./formula-assistant.js";
import { calculatedFormulaHint, splitAloneProblem, textFormatProblem, wholeTableNote } from "./formula-assistant-model.js";
import { calculatedState, collectOverlays, recordCalculatedChange } from "./calculated-history.js";
import { columnFormatFor, columnFormatKey } from "./cell-values.js";
import { presetCodes, presetFor } from "./number-format-code.js";
import { mergeCellFormat } from "./globals.js";
import { buildCalculatedColumn, calculatedColumnTexts, columnLayoutWithout, formulaPlaceholder, guessedCalculatedType, inheritedCalculatedType, overlayKeysOfColumn } from "./calculated-column-model.js";
import { editRefusal, refuseEdit } from "./protection.js";
import { cellsAsColumnNames } from "./formula-columns.js";
import { bareColumnHint } from "./bare-columns.js";
import { isColumnTotal, ownExamples, readsByLetter, wholeColumnsAsNames } from "./column-total.js";
import { blankSheetFormula } from "./blank-sheet-formula.js";
import { sheetRangeProblem } from "./calculated-specs.js";
import { rangeNumberFormat, sheetReader } from "./sheet-references.js";
import { restrictedFormulaNote, restrictedReached } from "./restricted-columns.js";
import { restrictedExposure } from "./formula-exposure.js";
import { noteChange } from "./change-log.js";
import { leaveOutOfViews } from "./saved-views.js";
import { withRestriction } from "./column-layout.js";
import { askLargeScan, largeScanQuestion, onDemoData } from "./scan-guard.js";

const demoLookup = "LOOKUP from another Snowflake table runs once you connect to Snowflake; in the demo, look values up in a blank sheet's range with XLOOKUP, such as XLOOKUP([Region], Targets!A2:A10, Targets!B2:B10)";

// compileWithSheets also checks that the blank-sheet ranges a formula reads
// can be sent with it.
function compileWithSheets(expression, columns) {
	try {
		return compileChecked(expression, columns);
	} catch (error) {
		// An example of how to write it names columns this table has.
		error.message = ownExamples(error.message, expression, columns, state.columnLayout?.restricted);
		throw error;
	}
}

function compileChecked(expression, columns) {
	const compiled = compileCalculatedExpression(expression, columns);
	const problem = sheetRangeProblem(expression, state.worksheets) || splitAloneProblem(expression, "[Campaign]") || textFormatProblem(expression, textFormatSupported) || (onDemoData() && /(?<![A-Z])LOOKUP\s*\(/i.test(expression.replace(/"[^"]*"|\[[^\]]*\]/g, "")) ? demoLookup : "");
	if (problem) throw new Error(problem);
	return compiled;
}

// readSheetRange reads a blank sheet's range for a formula worked out here.
export const readSheetRange = (sheet, start, end) => sheetReader(state.worksheets).range(sheet, start, end);

const engine = { createCalculatedColumn, compileCalculatedExpression: compileWithSheets, calculatedColumnMetadata };

// typeChosen is whether the Type box was set by hand (or the column is being
// edited); until then a new column's type follows what its formula returns.
let typeChosen = false;

// sampleResults works the formula out on the first loaded rows, for its type.
function sampleResults(expression) {
	try {
		const compiled = compileCalculatedExpression(expression, authoringColumns());
		return (state.page?.rows || []).slice(0, 25).map((row) => evaluateCalculatedExpression(compiled, (key) => row[key], readSheetRange));
	} catch {
		return [];
	}
}

// alwaysText says whether the formula's answer is text on every row.
function alwaysText(expression) {
	try {
		return returnsText(compileCalculatedExpression(expression, authoringColumns()));
	} catch {
		return false;
	}
}

// calculatedColumnDefinition finds a saved column by its key or id.
export function calculatedColumnDefinition(identifier) {
	return state.calculatedColumns.find((column) => column.key === identifier || column.id === identifier);
}

// calculatedMetadata describes the calculated columns a view has: none that
// reads a column its table's rules keep out, which would be worked out from
// nothing.
export function calculatedMetadata(columns, source, page) {
	const out = withheldKeys(source, columns, page);
	return (columns || []).filter((column) => !out.has(column.key)).map(warehouseCalculatedColumnMetadata);
}

// warehouseCalculatedColumnMetadata describes a calculated column to the grid;
// it can be sorted only when the source evaluates formulas in the warehouse.
export function warehouseCalculatedColumnMetadata(column) {
	return { ...calculatedColumnMetadata(column), sortable: Boolean(state.page?.supportsWarehouseFormulas) };
}

function setHint(hint) {
	elements.calculatedColumnHint.className = `calculated-column-hint${hint.error ? " error" : hint.warning ? " warning" : ""}`;
	elements.calculatedColumnHint.textContent = hint.message;
	// The formula field is described by the hint, and marked when it is wrong.
	elements.calculatedColumnFormula?.setAttribute("aria-invalid", hint.error ? "true" : "false");
}

// restrictedLabels names the restricted columns a formula reads, directly or
// through another calculated column; none when it cannot be compiled.
function restrictedLabels(expression) {
	if (!state.columnLayout?.restricted?.length) return [];
	let references;
	try {
		references = compileWithSheets(expression, authoringColumns()).references || {};
	} catch {
		return [];
	}
	const dependencies = [...new Set(Object.values(references).map((binding) => binding.columnKey))];
	const editing = state.editingCalculatedColumnId;
	const others = (state.calculatedColumns || []).filter((column) => column.id !== editing);
	const label = (key) => state.availableColumns?.find((column) => column.key === key)?.label || key;
	return restrictedReached(dependencies, others, state.columnLayout).map(label);
}

// restrictedNote words what a formula shows of the restricted columns it
// reads (`labels`), or "" when it reads none.
function restrictedNote(expression, labels = restrictedLabels(expression)) {
	if (!labels.length) return "";
	const others = state.calculatedColumns.filter((column) => column.id !== state.editingCalculatedColumnId);
	return restrictedFormulaNote(labels, restrictedExposure(expression, authoringColumns(), others, new Set(state.columnLayout.restricted)));
}

// rowCells is the formula being typed with any cells named by letter (=E2/F2)
// read as this row's columns, by the letters on screen (see formula-columns.js),
// and a whole column (=SUM(E:E)) as the column it is.
const shownColumns = () => (state.pivotResult ? [] : state.page?.columns || []);
function rowCells() {
	const whole = wholeColumnsAsNames(elements.calculatedColumnFormula.value, shownColumns());
	return { ...cellsAsColumnNames(whole.expression, shownColumns()), whole: whole.changed };
}

// The formula Put it on a blank sheet would type there.
let toBlankSheet = "";

// validateCalculatedFormulaDraft shows the assistant and the hint for the
// formula being typed, and returns whether it can be saved.
function validateCalculatedFormulaDraft() {
	const diagnostic = renderFormulaAssistant(elements.calculatedColumnFormula, elements.calculatedFormulaAssistant, "calculated");
	const cells = rowCells();
	const hint = calculatedFormulaHint(diagnostic, () => compileWithSheets(cells.expression, authoringColumns()));
	// =E*G names columns by letter alone: say how to write them, with the formula put right.
	if (hint.error && /\(#NAME\?\)/.test(hint.message)) {
		const compiles = (expression) => {
			try {
				return Boolean(compileWithSheets(expression, authoringColumns()));
			} catch {
				return false;
			}
		};
		hint.message = bareColumnHint(elements.calculatedColumnFormula.value, state.pivotResult ? [] : state.page?.columns || [], authoringColumns(), compiles);
	}
	if (diagnostic.state === "ready" && hint.error) overrideDiagnostic(elements.calculatedFormulaAssistant, { state: "error", message: hint.message });
	if (hint.valid && cells.changed.length) {
		const named = [...new Map(cells.changed.map((cell) => [cell.reference, cell])).values()];
		hint.message = `Each row reads its own ${named.map((cell) => `${cell.label} (${cell.reference.replace(/\d+$/, "")})`).join(", ")}. Saved as ${cells.expression}`;
	} else if (hint.valid && cells.whole.length) hint.message = `${[...new Set(cells.whole.map((column) => `${column.reference.toUpperCase()} is all of ${column.label}`))].join(", ")}. Saved as ${cells.expression}`;
	// One figure for a whole column is no column of the table: it is said, with
	// where it belongs, whether or not a calculated column could hold it.
	const moved = !state.editingCalculatedColumnId && diagnostic.state !== "incomplete" && isColumnTotal(cells.expression) ? blankSheetFormula(elements.calculatedColumnFormula.value) : "";
	if (moved) {
		// MAX(E:E) has no form by name: MAX([Net sales]) is each row's own value.
		if (readsByLetter(cells.expression)) Object.assign(hint, { valid: false, error: true });
		hint.message = hint.valid
			? `This is one total for the whole column, so every row would show the same figure. To see it once, put it on a blank sheet: ${moved}`
			: `This works out one figure, not one for each row, so it belongs on a blank sheet: ${moved}`;
		if (hint.valid) hint.warning = true;
	}
	if (elements.calculatedToBlankSheet) {
		elements.calculatedToBlankSheet.hidden = !moved;
		toBlankSheet = moved;
	}
	// A formula over a restricted column works, but says so: it shows the
	// restricted values again, worked out.
	if (hint.valid) {
		const note = restrictedNote(cells.expression);
		if (note) {
			hint.message = moved ? `${hint.message}. ${note}` : note;
			hint.warning = true;
		}
		const covers = readsWholeColumns(cells.expression) ? wholeTableNote(cells.expression, state) : "";
		if (covers) hint.message = `${hint.message.replace(/[^.]$/, "$&.")} ${covers}`;
	}
	// A name already used is said by the name until it changes, whatever the
	// formula's own check says after it.
	markName(nameProblem());
	setHint(hint);
	refreshFormulaHighlight();
	return hint.valid;
}

// The name last refused, and why: said until another name is typed.
let refusedName = { name: "", message: "" };
const nameProblem = () => (refusedName.message && elements.calculatedColumnName.value.trim() === refusedName.name ? refusedName.message : "");

function markName(message) {
	elements.calculatedColumnNameError.textContent = message;
	elements.calculatedColumnNameError.hidden = !message;
	elements.calculatedColumnName.setAttribute?.("aria-invalid", message ? "true" : "false");
}

// refuseName says why the name cannot be used, and goes to it.
function refuseName(message) {
	refusedName = { name: elements.calculatedColumnName.value.trim(), message };
	markName(message);
	announce(message);
	elements.calculatedColumnName.focus();
	elements.calculatedColumnName.select();
}

// Formulas typed and not saved when another panel took the dialog's place, by
// worksheet and column ("" for a new one): opening it there again brings them
// back. Runtime only, and gone once saved, cancelled or discarded.
const keptDrafts = new Map();
let draftKey = "";
const draftKeyFor = (column) => JSON.stringify([state.activeWorksheetId, column?.id || column?.calculatedColumnId || ""]);

// keepDraft puts what was typed aside as something else closes the dialog.
function keepDraft() {
	if (!draftKey || draftTexts() === openedDraft) return;
	keptDrafts.set(draftKey, { name: elements.calculatedColumnName.value, formula: elements.calculatedColumnFormula.value, type: elements.calculatedColumnType.value, typeChosen });
	actions.showToast?.("The calculated column you were typing is kept: open it again to go on with it");
}

// openCalculatedColumnDialog opens the panel for a new column, or `column` to
// change it. `formula` is one already typed elsewhere: for a new column only a
// name is missing; for `column` it is its formula changed, not saved yet.
export function openCalculatedColumnDialog(column = null, { formula = "" } = {}) {
	if (refuseEdit("calculated")) return;
	// Opened for another column with one half typed.
	if (elements.calculatedColumnDialog.open) keepDraft();
	draftKey = draftKeyFor(column);
	state.editingCalculatedColumnId = column?.id || column?.calculatedColumnId || "";
	const texts = calculatedColumnTexts(Boolean(column));
	elements.calculatedColumnDialogTitle.textContent = texts.title;
	elements.calculatedColumnName.value = column?.name || column?.label || "";
	elements.calculatedColumnFormula.value = column?.expression || "";
	elements.calculatedColumnFormula.placeholder = formulaPlaceholder(state.availableColumns, state.columnLayout?.restricted);
	elements.calculatedColumnType.value = column ? shownType(column) : "number";
	typeChosen = Boolean(column);
	refusedName = { name: "", message: "" };
	markName("");
	elements.deleteCalculatedColumn.hidden = !column;
	elements.calculatedColumnHint.className = "calculated-column-hint";
	elements.calculatedColumnHint.textContent = texts.hint;
	elements.calculatedColumnFormula.setAttribute("aria-invalid", "false");
	if (elements.calculatedToBlankSheet) elements.calculatedToBlankSheet.hidden = true;
	openDocked(elements.calculatedColumnDialog, "calculated-column", { onReplaced: keepDraft });
	(column && formula ? elements.calculatedColumnFormula : elements.calculatedColumnName).focus();
	if (column) openedDraft = draftTexts();
	// Whole columns typed by letter are shown by name, as they are saved.
	if (formula) elements.calculatedColumnFormula.value = wholeColumnsAsNames(formula, shownColumns()).expression;
	if (!column) openedDraft = draftTexts();
	escapeWarned = false;
	resetSaveButton();
	if (formula) {
		// Just typed: it comes before a draft put aside earlier, which waits.
		elements.calculatedColumnFormula.dispatchEvent(new Event("input", { bubbles: true }));
		return;
	}
	const kept = keptDrafts.get(draftKey);
	if (!kept) return;
	keptDrafts.delete(draftKey);
	elements.calculatedColumnName.value = kept.name;
	elements.calculatedColumnFormula.value = kept.formula;
	elements.calculatedColumnType.value = kept.type;
	typeChosen = kept.typeChosen;
	elements.calculatedColumnHint.textContent = keptDraftHint;
	announce(keptDraftHint);
}

const keptDraftHint = "What you typed before is still here. Save to keep it, or Cancel to discard it.";

// oneLine is a formula with its line breaks as spaces.
export const oneLine = (text) => String(text).replace(/\r?\n|\r/g, " ");

// What the dialog held when it opened, so Escape can tell whether closing it
// would throw typing away.
let openedDraft = "";
let escapeWarned = false;
const draftTexts = () => JSON.stringify([elements.calculatedColumnName.value, elements.calculatedColumnFormula.value]);

// keepTypedDraft is Escape in the dialog: with nothing changed it closes, as
// before; with a name or formula typed the first Escape says what a second
// will do, so a formula is not lost to one key.
function keepTypedDraft(event) {
	if (event.key !== "Escape" || event.defaultPrevented) return;
	if (escapeWarned || draftTexts() === openedDraft) return;
	event.preventDefault();
	escapeWarned = true;
	elements.calculatedColumnHint.className = "calculated-column-hint error";
	const warning = "Press Esc again to discard this formula, or Save to keep it.";
	elements.calculatedColumnHint.textContent = warning;
	announce(warning);
}

function calculatedColumnDraft() {
	const existing = state.calculatedColumns.find((column) => column.id === state.editingCalculatedColumnId);
	return buildCalculatedColumn({
		id: existing?.id || crypto.randomUUID(),
		name: elements.calculatedColumnName.value,
		expression: rowCells().expression,
		type: elements.calculatedColumnType.value === "accounting" ? "currency" : elements.calculatedColumnType.value,
	}, {
		sourceColumns: state.availableColumns.filter((column) => !column.calculated),
		calculatedColumns: state.calculatedColumns,
	}, engine);
}

// refreshCalculatedColumnMetadata rebuilds the column list after a calculated
// column is added, changed, or removed.
function refreshCalculatedColumnMetadata() {
	const sourceColumns = state.page?.availableColumns?.length
		? state.page.availableColumns.filter((column) => !column.calculated)
		: state.availableColumns.filter((column) => !column.calculated);
	state.availableColumns = [...sourceColumns, ...calculatedMetadata(state.calculatedColumns, state.source, state.page)];
	state.calculatedColumnCache.clear();
	normalizeColumnLayout();
}

// Accounting is a currency column shown the accounting way, (1,234) and a dash
// for zero: the column's own number format, as Format › Accounting sets it.
const isAccounting = (key) => presetFor(columnFormatFor(key)?.code) === "accounting";
const shownType = (column) => (column.type === "currency" && isAccounting(column.key) ? "accounting" : column.type || "number");

// setAccounting turns it on, or off for a column that was shown as Accounting
// (a format set from the toolbar on a Number column stays).
function setAccounting(key, on, wasAccounting) {
	if (on === isAccounting(key) || (!on && !wasAccounting)) return;
	const formatKey = columnFormatKey(key);
	const own = { ...(state.formats[formatKey] || {}) };
	delete own.numberFormat;
	delete own.code;
	const next = on ? mergeCellFormat(own, { numberFormat: "custom", code: presetCodes.accounting }) : own;
	if (next && Object.keys(next).length) state.formats[formatKey] = next;
	else delete state.formats[formatKey];
}

// readsWholeColumns says whether a formula has whole-column functions (RANK([Pay]),
// [Pay] / SUM([Pay])), which read every row of the table each time a page loads.
function readsWholeColumns(expression) {
	try {
		return compileCalculatedExpression(expression, state.availableColumns).whole === true;
	} catch {
		return false;
	}
}

// confirmedRestricted is the formula whose use of a restricted column the
// person was asked about; any edit asks again.
let confirmedRestricted = null;


function resetSaveButton() {
	confirmedRestricted = null;
	if (elements.saveCalculatedColumn) elements.saveCalculatedColumn.textContent = "Save column";
	if (elements.saveAnywayCalculatedColumn) elements.saveAnywayCalculatedColumn.hidden = true;
}

// asksAboutRestricted is true when Save must first say that the column shows
// values worked out from a restricted column: a new column, or an edit that
// reads a restricted column the saved one did not. Save then restricts the new
// column too, the safer of the two answers and the one Enter gives, and Save
// anyway leaves it showing.
function asksAboutRestricted(column, index) {
	const labels = restrictedLabels(column.expression);
	if (!labels.length || confirmedRestricted === column.expression) return false;
	const saved = index >= 0 ? state.calculatedColumns[index] : null;
	const had = new Set(saved ? restrictedLabels(saved.expression) : []);
	if (labels.every((label) => had.has(label))) return false;
	setHint({ warning: true, message: `${restrictedNote(column.expression, labels)} Save and restrict adds it hidden and left out of files; Save anyway shows it to anyone who sees this sheet.` });
	confirmedRestricted = column.expression;
	elements.saveCalculatedColumn.textContent = "Save and restrict";
	elements.saveAnywayCalculatedColumn.hidden = false;
	elements.saveCalculatedColumn.focus();
	return true;
}

// noteShownAnyway records that a column built from a restricted one was saved
// showing, or its formula changed since (`before`, the one it had). The
// formula is not kept: it can hold a value.
function noteShownAnyway(column, before = "") {
	const labels = before === column.expression || state.columnLayout.restricted?.includes(column.key) ? [] : restrictedLabels(column.expression);
	if (labels.length) noteChange({ action: "anyway", text: `${before ? "Changed" : "Saved anyway"}, left showing: ${column.name}, a calculated column built from ${labels.join(", ")} (restricted)` });
}

async function saveCalculatedColumn(event, { anyway = false } = {}) {
	event.preventDefault();
	try {
		if (!validateCalculatedFormulaDraft()) throw new Error(elements.calculatedColumnHint.textContent);
		const column = calculatedColumnDraft();
		const existing = state.calculatedColumns.findIndex((candidate) => candidate.id === column.id);
		if (confirmedRestricted !== column.expression && asksAboutRestricted(column, existing)) return;
		// A very large table is read whole for such a column, so it asks first, once.
		if (readsWholeColumns(column.expression)) {
			const question = largeScanQuestion("A whole-column formula such as RANK or SUM", { wholeTable: true });
			if (question && !(await askLargeScan(question))) return;
		}
		// Asked, and not told to show it anyway: it is restricted as it is saved.
		const restrict = confirmedRestricted === column.expression && !anyway;
		if (restrict && !withRestriction({ ...state.columnLayout, order: [...new Set([...state.columnLayout.order, column.key])] }, column.key)) throw new Error("At least one column must stay visible, so this one can't be restricted");
		const index = state.calculatedColumns.findIndex((candidate) => candidate.id === column.id);
		const before = calculatedState();
		const wasAccounting = index >= 0 && shownType(state.calculatedColumns[index]) === "accounting";
		if (index >= 0) state.calculatedColumns[index] = column;
		else state.calculatedColumns.push(column);
		setAccounting(column.key, elements.calculatedColumnType.value === "accounting", wasAccounting);
		refreshCalculatedColumnMetadata();
		if (restrict) {
			Object.assign(state.columnLayout, withRestriction(state.columnLayout, column.key));
		}
		recordCalculatedChange(before);
		if (!restrict) noteShownAnyway(column, before.columns?.find((candidate) => candidate.id === column.id)?.expression);
		if (restrict) noteChange({ action: "restrict", text: `Restricted ${column.name}, a calculated column, as it was saved`, columns: [column.key] });
		const views = index < 0 ? leaveOutOfViews([column.key], [column.name]) : "";
		actions.persistWorkbook();
		const typed = { name: elements.calculatedColumnName.value, formula: elements.calculatedColumnFormula.value, type: elements.calculatedColumnType.value };
		elements.calculatedColumnDialog.close();
		state.editingCalculatedColumnId = "";
		state.connectedTableError = "";
		// A new column lands at the far right: scroll to it and select it so it is seen.
		const loading = actions.resetPaging(index >= 0 ? `Updating ${column.name}…` : `Adding ${column.name}…`, { ...(index >= 0 ? { sameRows: true } : restrict ? {} : { focusColumnKey: column.key }), quietFailure: true });
		if (restrict) actions.showToast(`${column.name} was saved and restricted: lift it in the Columns panel to show it`);
		else if (views) actions.showToast?.(views);
		Promise.resolve(loading).then(() => putBackIfItFailed(before, column, typed, index >= 0));
	} catch (error) {
		if (error.field === "name") return refuseName(error.message);
		setHint({ error: true, message: error.message });
		// The keyboard may be in the formula already, so it is said as well.
		announce(error.message);
		// Save goes back to the formula, whose description says what is wrong.
		elements.calculatedColumnFormula?.focus();
	}
}

// putBackIfItFailed answers a column Snowflake could not work out (a lookup
// the table cannot make, a type it cannot add): rather than leave the sheet
// unable to load, it puts the columns back as they were, reads the rows
// again, and opens the column's dialog with what was typed and why it failed,
// as a spreadsheet keeps a formula it cannot accept in the cell being edited.
function putBackIfItFailed(before, column, typed, editing) {
	const problem = state.connectedTableError;
	if (!problem || !state.calculatedColumns.some((candidate) => candidate.id === column.id && candidate.expression === column.expression)) return;
	const top = state.editUndo.at(-1);
	if (top?.domain === "calculated" && top.next?.columns?.some((candidate) => candidate.id === column.id)) state.editUndo.pop();
	restoreCalculatedColumns(before, null, false);
	actions.resetPaging(`${column.name} could not be worked out; putting the sheet back…`, { recordHistory: false, sameRows: true });
	openCalculatedColumnDialog(editing ? calculatedColumnDefinition(column.id) || null : null);
	elements.calculatedColumnName.value = typed.name;
	elements.calculatedColumnFormula.value = typed.formula;
	elements.calculatedColumnType.value = typed.type;
	typeChosen = true;
	// Focus checks the formula again, which would hide why it failed: say so after.
	elements.calculatedColumnFormula.focus();
	elements.calculatedFormulaAssistant.hidden = true;
	setHint({ error: true, message: `Snowflake could not work out this column, so it was not added: ${problem}` });
}

// addCalculatedColumns adds several calculated columns as one change, at the
// right end as any new calculated column is (placing them in between would
// move the letters that formulas such as =SUM(F:F) refer to), and shows the
// first. It throws, adding nothing, if any of them cannot be made.
export function addCalculatedColumns(drafts) {
	if (refuseEdit("calculated")) return [];
	const added = [];
	for (const draft of drafts) {
		added.push(buildCalculatedColumn({ id: crypto.randomUUID(), ...draft }, {
			sourceColumns: state.availableColumns.filter((column) => !column.calculated),
			calculatedColumns: [...state.calculatedColumns, ...added],
		}, engine));
	}
	const before = calculatedState();
	state.calculatedColumns.push(...added);
	for (const column of added) noteShownAnyway(column);
	refreshCalculatedColumnMetadata();
	recordCalculatedChange(before);
	const views = leaveOutOfViews(added.map((column) => column.key), added.map((column) => column.name));
	if (views) actions.showToast?.(views);
	actions.persistWorkbook();
	actions.resetPaging(`Adding ${added.map((column) => column.name).join(", ")}…`, { focusColumnKey: added[0].key });
	return added;
}

function deleteCalculatedColumn() {
	const index = state.calculatedColumns.findIndex((column) => column.id === state.editingCalculatedColumnId);
	if (index < 0) return;
	// Deleting the column also deletes what was typed, formatted or noted in it,
	// which a protected sheet keeps even when calculated columns are allowed.
	const removed = collectOverlays(overlayKeysOfColumn, state.calculatedColumns[index].key);
	const kindOf = { formulas: "content", values: "content", notes: "note", formats: "format" };
	const refused = Object.keys(kindOf).filter((name) => Object.keys(removed[name] || {}).length).map((name) => kindOf[name]).find((kind) => editRefusal(kind));
	if (refused) {
		refuseEdit(refused);
		return;
	}
	const before = calculatedState();
	const [column] = state.calculatedColumns.splice(index, 1);
	Object.assign(state.columnLayout, columnLayoutWithout(state.columnLayout, column.key));
	for (const overlay of [state.formulas, state.values, state.formats, state.notes]) {
		for (const key of overlayKeysOfColumn(overlay, column.key)) delete overlay[key];
	}
	refreshCalculatedColumnMetadata();
	recordCalculatedChange(before, removed);
	actions.persistWorkbook();
	elements.calculatedColumnDialog.close();
	state.editingCalculatedColumnId = "";
	actions.resetPaging(`Removing ${column.name}…`, { sameRows: true });
}

// restoreCalculatedColumns puts a remembered set of calculated columns and layout
// back (undo and redo). `removed` is the overlays a removal took away: they come
// back when `bringBack` is true and go again otherwise.
export function restoreCalculatedColumns(snapshot, removed, bringBack) {
	if (snapshot.formats) {
		for (const column of [...state.calculatedColumns, ...snapshot.columns]) delete state.formats[columnFormatKey(column.key)];
		Object.assign(state.formats, structuredClone(snapshot.formats));
	}
	state.calculatedColumns = structuredClone(snapshot.columns);
	state.columnLayout.order = [...snapshot.layout.order];
	state.columnLayout.hidden = [...snapshot.layout.hidden];
	state.columnLayout.pinned = [...snapshot.layout.pinned];
	state.columnLayout.widths = { ...snapshot.layout.widths };
	if (snapshot.layout.groups?.length) state.columnLayout.groups = structuredClone(snapshot.layout.groups);
	else delete state.columnLayout.groups;
	// A calculated column that comes back comes back restricted, if it was. Undo
	// lifts no restriction.
	if (snapshot.restricted) state.columnLayout.restricted = [...new Set([...(state.columnLayout.restricted || []), ...snapshot.restricted])];
	for (const [name, entries] of Object.entries(removed || {})) {
		for (const [key, value] of Object.entries(entries)) {
			if (bringBack) state[name][key] = structuredClone(value);
			else delete state[name][key];
		}
	}
	state.formulaValueCache?.clear();
	refreshCalculatedColumnMetadata();
	actions.persistWorkbook();
	// Said once the rows are read: "Undid the calculated column: Rows 1–23".
	actions.resetPaging(`${bringBack ? "Undoing" : "Restoring"} the calculated column…`, { recordHistory: false, sameRows: true });
}

export function registerCalculatedColumnEvents() {
	onSuggestionAccepted("calculated", validateCalculatedFormulaDraft);
	elements.calculatedColumnForm.addEventListener("submit", saveCalculatedColumn);
	elements.saveAnywayCalculatedColumn?.addEventListener("click", (event) => saveCalculatedColumn(event, { anyway: true }));
	elements.cancelCalculatedColumn.addEventListener("click", () => {
		elements.calculatedColumnDialog.close();
		state.editingCalculatedColumnId = "";
	});
	elements.deleteCalculatedColumn.addEventListener("click", deleteCalculatedColumn);
	elements.calculatedToBlankSheet?.addEventListener("click", () => {
		const formula = toBlankSheet;
		elements.calculatedColumnDialog.close();
		state.editingCalculatedColumnId = "";
		actions.addBlankSheet(formula);
	});
	elements.calculatedColumnDialog.addEventListener("keydown", keepTypedDraft);
	elements.calculatedColumnDialog.addEventListener("input", () => { escapeWarned = false; });
	elements.calculatedColumnDialog.addEventListener("close", refreshFormulaHighlight);
	// Several lines tall, but one line of text: a pasted line break is a space.
	elements.calculatedColumnFormula.addEventListener("input", () => {
		const field = elements.calculatedColumnFormula;
		if (!/[\r\n]/.test(field.value)) return;
		const caret = field.value.slice(0, field.selectionStart).replace(/\r?\n|\r/g, " ").length;
		field.value = oneLine(field.value);
		field.setSelectionRange(caret, caret);
	});
	elements.calculatedColumnFormula.addEventListener("input", validateCalculatedFormulaDraft);
	elements.calculatedColumnFormula.addEventListener("input", resetSaveButton);
	// Only typing moves the type; saving re-checks the formula but keeps the type shown.
	elements.calculatedColumnFormula.addEventListener("input", () => {
		if (typeChosen || state.pivotResult || elements.calculatedColumnHint.classList.contains("error")) return;
		const { expression } = rowCells();
		elements.calculatedColumnType.value = guessedCalculatedType(sampleResults(expression), inheritedCalculatedType(expression, authoringColumns(), (sheet, start, end) => rangeNumberFormat(state.worksheets, sheet, start, end)), alwaysText(expression));
	});
	elements.calculatedColumnName.addEventListener("input", () => markName(nameProblem()));
	elements.calculatedColumnType.addEventListener("change", () => { typeChosen = true; });
	elements.calculatedColumnFormula.addEventListener("focus", validateCalculatedFormulaDraft);
	elements.calculatedColumnFormula.addEventListener("keydown", (event) => {
		if (handleFormulaAssistantKey(event, elements.calculatedColumnFormula) || event.key !== "Enter" || event.isComposing) return;
		// Enter saves, as in any one-line field of the form.
		event.preventDefault();
		elements.calculatedColumnForm.requestSubmit();
	});
	elements.calculatedColumnFormula.addEventListener("blur", () => { setTimeout(() => { elements.calculatedFormulaAssistant.hidden = true; }, 80); });
}
