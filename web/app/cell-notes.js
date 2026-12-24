// Cell notes: Shift+F2 (or New note… in the right-click menu) writes a note on
// the active cell, with who follows it up and whether that is done; an amber
// corner marks cells with an open note (grey once done), and pointing at such
// a cell shows it. All notes… lists the table's notes, filtered by status and
// owner, to go to or mark done. Notes are undoable and saved with the
// workbook. The rules are in cell-notes-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { formulaCellKey, noteColumnLabel, noteLocation, storedNoteForCell } from "./cell-values.js";
import { definitionOf, showQueryDefinition } from "./query-history.js";
import { activeFormulaTarget, commitEditAction } from "./cell-edits.js";
import { currentSelectionReference, selectCell } from "./grid-selection.js";
import { nameBoxEntry } from "./name-manager.js";
import { indexToLetters } from "./formula-columns.js";
import {
	dueText, workbookNoteEntries, noteAbout, noteAt, noteCounts, noteDue, noteEntries, noteLimit, noteMeta, noteOwner, noteOwners, notePreview, noteStatus, noteStatuses, noteText, noteView, rowAbout, storedNote,
} from "./cell-notes-model.js";
import { refuseEdit } from "./protection.js";
import { connectedTableForWorksheet } from "./globals.js";
import { onClosed } from "./dialog-close.js";

// The cell whose note the editor is open on.
let editing = null;

// saveKeyedNote keeps `note` under `key`, as one undoable step.
function saveKeyedNote(key, note, label) {
	const previous = storedNote(state.notes[key]);
	const next = storedNote(note);
	if (!commitEditAction(label, [{ key, previous, next }], "note")) return false;
	actions.persistWorkbook();
	actions.render();
	return true;
}

export function openNoteEditor() {
	if (!state.page?.rows.length || state.pivotResult) {
		showToast("Notes go on the cells of a connected table");
		return;
	}
	if (refuseEdit("note")) return;
	const { row, column } = activeFormulaTarget();
	editing = { row, column };
	const note = storedNoteForCell(row, column);
	const text = noteText(note);
	elements.noteTitle.textContent = `${text ? "Edit note" : "New note"} on ${currentSelectionReference().split(":")[0]}`;
	elements.noteText.value = text;
	elements.noteText.maxLength = noteLimit;
	if (elements.noteOwner) elements.noteOwner.value = noteOwner(note);
	if (elements.noteStatus) elements.noteStatus.value = noteStatus(note);
	if (elements.noteDue) elements.noteDue.value = noteDue(note);
	renderOwnerOptions();
	elements.noteDelete.hidden = !text;
	renderNoteCount();
	hideNotePopover();
	elements.noteDialog.showModal();
	elements.noteText.focus();
	elements.noteText.setSelectionRange(text.length, text.length);
}

// The owners already named, offered as the owner is typed.
function renderOwnerOptions() {
	elements.noteOwnerOptions?.replaceChildren(...noteOwners(state.notes).map((owner) => {
		const option = document.createElement("option");
		option.value = owner;
		return option;
	}));
}

function renderNoteCount() {
	const length = elements.noteText.value.length;
	elements.noteHint.textContent = length > noteLimit - 200 ? `${length.toLocaleString("en-US")} of ${noteLimit.toLocaleString("en-US")} characters` : "Saved with the workbook. The table in Snowflake is not changed.";
}

function submitNote(event) {
	event.preventDefault();
	if (!editing) return;
	const { row, column } = editing;
	const before = storedNoteForCell(row, column);
	const next = storedNote({ text: elements.noteText.value, owner: elements.noteOwner?.value, status: elements.noteStatus?.value, due: elements.noteDue?.value || "", ...rowContext(row) });
	elements.noteDialog.close();
	const key = formulaCellKey(row, column);
	if (saveKeyedNote(key, next, next ? "Note" : "Delete note")) showToast(savedMessage(before, next));
	elements.grid.focus({ preventScroll: true });
}

// rowContext is what a note keeps about its row when written: the row in
// words, the sort, filters and search on screen, and the row's number in them.
function rowContext(row) {
	const about = rowAbout(state.page.columns, state.page.rows[row]);
	return { ...(about ? { about } : {}), view: definitionOf(state), at: actions.globalRowNumber(row) };
}

// sameView is whether two sorts, filters and searches show the same rows.
const sameView = (a, b) => JSON.stringify(definitionOf(a)) === JSON.stringify(definitionOf(b));

function savedMessage(before, next) {
	if (!next) return "Note deleted";
	if (!before) return "Note added";
	if (noteStatus(before) !== noteStatus(next)) return noteStatus(next) === "done" ? "Note marked done" : "Note reopened";
	return "Note changed";
}

export function deleteActiveNote() {
	const { row, column } = activeFormulaTarget();
	if (!storedNoteForCell(row, column)) {
		showToast("This cell has no note");
		return;
	}
	if (saveKeyedNote(formulaCellKey(row, column), null, "Delete note")) showToast("Note deleted");
}

// The note shown beside a cell while the pointer is over it, with its owner
// and status under the text.
function showNotePopover(cell) {
	const row = Number(cell.dataset.row);
	const column = Number(cell.dataset.column);
	const note = storedNoteForCell(row, column);
	if (!noteText(note)) return;
	const popover = elements.notePopover;
	const meta = noteMeta(note);
	const text = document.createElement("span");
	text.textContent = noteText(note);
	const parts = [text];
	if (meta) {
		const line = document.createElement("span");
		line.className = "note-popover-meta";
		line.textContent = meta;
		parts.push(line);
	}
	popover.replaceChildren(...parts);
	popover.hidden = false;
	const box = cell.getBoundingClientRect();
	const width = popover.offsetWidth;
	const left = box.right + 6 + width > window.innerWidth ? Math.max(4, box.left - width - 6) : box.right + 6;
	popover.style.left = `${left}px`;
	popover.style.top = `${Math.max(4, Math.min(box.top, window.innerHeight - popover.offsetHeight - 4))}px`;
}

export function hideNotePopover() {
	if (elements.notePopover) elements.notePopover.hidden = true;
}

// --- All notes -------------------------------------------------------------

export function openNoteList() {
	if (!state.page?.rows.length || state.pivotResult) {
		showToast("Notes go on the cells of a connected table");
		return;
	}
	if (elements.noteDialog.open) elements.noteDialog.close();
	hideNotePopover();
	elements.noteListStatus.value = "open";
	elements.noteListOwner.value = "";
	renderNoteList();
	elements.noteListDialog.showModal();
	elements.noteListStatus.focus();
}

// The worksheets whose notes the list shows: this one, or every worksheet on a
// connected table (the one on screen reads its live notes; the others the
// notes they were left with).
const workbookScope = () => elements.noteListScope?.value === "workbook";
function listedSheets() {
	if (!workbookScope()) return [{ sheetId: state.activeWorksheetId, name: state.worksheetName, notes: state.notes }];
	return state.worksheets.map((sheet) => {
		if (sheet.id === state.activeWorksheetId) return { sheetId: sheet.id, name: sheet.name, notes: state.notes };
		const table = connectedTableForWorksheet(sheet);
		return table ? { sheetId: sheet.id, name: sheet.name, notes: table.runtime?.notes || table.notes || {}, table } : null;
	}).filter(Boolean);
}
const listedNotes = () => Object.assign({}, ...listedSheets().map((sheet) => Object.fromEntries(Object.entries(sheet.notes || {}).map(([key, note]) => [`${sheet.sheetId}\u001d${key}`, note]))));

function renderOwnerFilter() {
	const chosen = elements.noteListOwner.value;
	const options = [["", "Anyone"], ...noteOwners(listedNotes()).map((owner) => [owner, owner]), ["none", "No owner"]];
	elements.noteListOwner.replaceChildren(...options.map(([value, label]) => {
		const option = document.createElement("option");
		option.value = value;
		option.textContent = label;
		return option;
	}));
	elements.noteListOwner.value = options.some(([value]) => value === chosen) ? chosen : "";
}

export function renderNoteList() {
	if (!elements.noteListDialog) return;
	renderOwnerFilter();
	const workbook = workbookScope();
	const sheets = listedSheets();
	const { open, done, overdue } = noteCounts(listedNotes());
	const plural = (count, word) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
	elements.noteListSummary.textContent = open + done
		? `${plural(open, "open note")}${overdue ? ` (${overdue.toLocaleString("en-US")} overdue)` : ""} and ${done.toLocaleString("en-US")} done ${workbook ? "in this workbook" : "on this table"}. Notes are saved with the workbook.`
		: "";
	const entries = workbookNoteEntries(sheets, { status: elements.noteListStatus.value, owner: elements.noteListOwner.value });
	if (elements.noteListSheetHeading) elements.noteListSheetHeading.hidden = !workbook;
	elements.noteListEmpty.hidden = entries.length > 0;
	elements.noteListTable.hidden = entries.length === 0;
	elements.noteListEmpty.textContent = open + done
		? elements.noteListStatus.value === "overdue" ? "No open note is past its due date." : "No notes match. Choose another status or owner."
		: workbook ? "This workbook has no notes yet. Press Shift+F2 on a cell to write one." : "This table has no notes yet. Press Shift+F2 on a cell to write one.";
	elements.noteListRows.replaceChildren(...entries.map((entry) => (entry.sheetId === state.activeWorksheetId ? noteListRow(entry, workbook) : otherSheetRow(entry, sheets.find((sheet) => sheet.sheetId === entry.sheetId)))));
}

const listCell = (text, className) => {
	const td = document.createElement("td");
	if (className) td.className = className;
	td.textContent = text;
	return td;
};

// The columns every row of the list shares after the cell: the row, column,
// note, owner, due date and status.
function noteFacts(entry, note, columnLabel) {
	const status = entry.overdue ? "Overdue" : noteStatuses.find((option) => option.value === entry.status).label;
	const textCell = listCell(notePreview(entry.text, 80), "note-list-text");
	textCell.title = entry.text;
	return [listCell(noteAbout(note) || "—", "note-list-row"), listCell(columnLabel), textCell, listCell(entry.owner || "—"), listCell(dueText(entry.due) || "—", entry.overdue ? "note-list-due overdue" : "note-list-due"), listCell(status, `note-list-status ${entry.overdue ? "overdue" : entry.status}`)];
}

// otherSheetRow lists a note on another worksheet: Go to opens that worksheet
// and then goes to the note, as from its own list.
function otherSheetRow(entry, sheet) {
	const row = document.createElement("tr");
	row.dataset.key = entry.key;
	row.dataset.sheet = entry.sheetId;
	const note = sheet?.notes?.[entry.key];
	const columnKey = entry.key.slice(entry.key.lastIndexOf("\u001f") + 1);
	const columns = sheet?.table?.runtime?.page?.columns || sheet?.table?.runtime?.availableColumns || [];
	const reference = listCell("—", "note-list-cell");
	const where = document.createElement("small");
	where.textContent = "On another worksheet";
	reference.append(where);
	row.append(listCell(entry.sheetName, "note-list-sheet"), reference, ...noteFacts(entry, note, columns.find((column) => column.key === columnKey)?.label || columnKey));
	const actionsCell = document.createElement("td");
	actionsCell.className = "note-list-actions";
	const goTo = document.createElement("button");
	goTo.type = "button";
	goTo.className = "name-manager-pick note-list-go";
	goTo.textContent = "Go to";
	goTo.title = `Opens ${entry.sheetName}, then goes to the note`;
	goTo.addEventListener("click", () => goToNoteOnSheet(entry.sheetId, entry.key));
	actionsCell.append(goTo);
	row.append(actionsCell);
	return row;
}

// goToNoteOnSheet opens a worksheet and, once its rows are read, goes to one
// of its notes the way that worksheet's own list would.
async function goToNoteOnSheet(sheetId, key) {
	elements.noteListDialog.close();
	actions.switchWorksheet(sheetId);
	for (let waited = 0; waited < 20000 && (!state.page?.rows?.length || state.activeWorksheetId !== sheetId); waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
	if (state.activeWorksheetId !== sheetId || !state.page?.rows?.length) {
		showToast("The worksheet's rows did not load, so the note could not be reached");
		return;
	}
	const note = state.notes[key];
	const location = noteLocation(key);
	if (!location.reason) await goToNote(location, false);
	else if (noteView(note)) await goToNoteInItsView(key, noteView(note), noteAt(note));
	else showToast(`Could not reach the note: ${location.reason.toLowerCase()}`);
}

function noteListRow(entry, workbook = false) {
	const row = document.createElement("tr");
	row.dataset.key = entry.key;
	const cell = listCell;
	const location = noteLocation(entry.key);
	const note = state.notes[entry.key];
	const view = noteView(note);
	// A note whose row is not on screen can still be reached: Go to shows the
	// rows it was written in, if they are not the ones on screen (Ctrl+Z goes
	// back), then its row.
	const elsewhere = [otherViewReason, notLoadedReason].includes(location.reason);
	const reachable = !location.reason || (view && elsewhere && (noteAt(note) || location.reason === otherViewReason));
	const reference = cell(noteReference(location), "note-list-cell");
	if (location.reason) {
		const why = document.createElement("small");
		why.textContent = !reachable ? location.reason : sameView(view, state) ? `Row ${noteAt(note).toLocaleString("en-US")}, not on this page` : "Under another sort, filter or search";
		reference.append(why);
	}
	if (workbook) row.append(cell(state.worksheetName, "note-list-sheet"));
	row.append(reference, ...noteFacts(entry, state.notes[entry.key], noteColumnLabel(entry.key)));
	const actionsCell = document.createElement("td");
	actionsCell.className = "note-list-actions";
	const goTo = document.createElement("button");
	goTo.type = "button";
	goTo.className = "name-manager-pick note-list-go";
	goTo.textContent = "Go to";
	if (!reachable) {
		goTo.disabled = true;
		goTo.title = location.reason;
	} else if (location.reason) goTo.title = sameView(view, state) ? "Goes to its row" : "Shows the rows with the sort, filters and search the note was written under, then goes to its row";
	goTo.addEventListener("click", () => (location.reason ? goToNoteInItsView(entry.key, view, noteAt(note)) : goToNote(location)));
	const toggle = document.createElement("button");
	toggle.type = "button";
	toggle.className = "name-manager-pick note-list-toggle";
	toggle.textContent = entry.status === "done" ? "Reopen" : "Mark done";
	toggle.addEventListener("click", () => toggleNoteStatus(entry.key));
	actionsCell.append(goTo, toggle);
	row.append(actionsCell);
	return row;
}

// The cell a note is on, as the name box writes it (D14), or — when it cannot
// be reached from here.
function noteReference(location) {
	if (location.reason) return "—";
	const row = Number.isInteger(location.row) ? actions.globalRowNumber(location.row) : location.globalRow;
	return `${indexToLetters(location.column)}${row}`;
}

// The reasons noteLocation gives for a note whose row is not on screen.
const otherViewReason = "Written with another sort, filter or search";
const notLoadedReason = "Its row is not loaded";

// goToNoteInItsView shows the rows a note was written in, if they are not the
// ones on screen, then goes to its row number there and checks the row is the
// note's (the table may have changed since).
async function goToNoteInItsView(key, view, at) {
	elements.noteListDialog.close();
	try {
		if (!sameView(view, state)) await showQueryDefinition(view, "Showing the rows this note was written in…");
		let location = noteLocation(key);
		if (location.reason === notLoadedReason && at) {
			const column = state.page.columns.findIndex((entry) => entry.key === key.slice(key.lastIndexOf("\u001f") + 1));
			await nameBoxEntry(`${indexToLetters(Math.max(0, column))}${at}`);
			location = noteLocation(key);
		}
		if (location.reason) {
			showToast(location.reason === notLoadedReason ? "Its row is no longer where the note was written; the table may have changed" : `Could not reach the note: ${location.reason.toLowerCase()}`);
			return;
		}
		await goToNote(location, false);
	} catch (error) {
		showToast(error.message);
	}
}

async function goToNote(location, closeList = true) {
	if (closeList) elements.noteListDialog.close();
	try {
		if (Number.isInteger(location.row)) selectCell(location.row, location.column);
		else await nameBoxEntry(`${indexToLetters(location.column)}${location.globalRow}`);
		elements.grid.focus({ preventScroll: true });
	} catch (error) {
		showToast(error.message);
	}
}

function toggleNoteStatus(key) {
	const note = state.notes[key];
	if (!noteText(note)) return;
	const done = noteStatus(note) !== "done";
	const next = { ...(typeof note === "object" ? note : {}), text: noteText(note), owner: noteOwner(note), status: done ? "done" : "open" };
	if (saveKeyedNote(key, next, done ? "Mark note done" : "Reopen note")) showToast(done ? "Note marked done" : "Note reopened");
	renderNoteList();
}

export function registerCellNotes() {
	if (!elements.noteForm) return;
	elements.noteForm.addEventListener("submit", submitNote);
	elements.noteCancel.addEventListener("click", () => elements.noteDialog.close());
	elements.noteDelete.addEventListener("click", () => {
		elements.noteText.value = "";
		elements.noteForm.requestSubmit();
	});
	elements.noteListOpen?.addEventListener("click", openNoteList);
	elements.noteText.addEventListener("input", renderNoteCount);
	// Ctrl+Enter saves, as Enter starts a new line.
	elements.noteText.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			elements.noteForm.requestSubmit();
		}
	});
	// Not on a late close of the last note, once the next one is open.
	onClosed(elements.noteDialog, () => { editing = null; });
	elements.noteListStatus?.addEventListener("change", renderNoteList);
	elements.noteListOwner?.addEventListener("change", renderNoteList);
	elements.noteListScope?.addEventListener("change", renderNoteList);
	elements.body.addEventListener?.("mouseover", (event) => {
		const cell = event.target.closest?.("td.has-note");
		if (cell) showNotePopover(cell);
	});
	elements.body.addEventListener?.("mouseout", (event) => {
		if (event.target.closest?.("td.has-note") && !event.relatedTarget?.closest?.("td.has-note")) hideNotePopover();
	});
	// The note gives way to whatever the pointer or keyboard does next.
	elements.grid.addEventListener?.("scroll", hideNotePopover, { passive: true });
	for (const type of ["pointerdown", "contextmenu", "keydown"]) elements.grid.addEventListener?.(type, hideNotePopover, true);
}

export { notePreview };
