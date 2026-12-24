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
import { activeFormulaTarget, commitEditAction } from "./cell-edits.js";
import { currentSelectionReference, selectCell } from "./grid-selection.js";
import { nameBoxEntry } from "./name-manager.js";
import { indexToLetters } from "./formula-columns.js";
import {
	noteCounts, noteEntries, noteLimit, noteMeta, noteOwner, noteOwners, notePreview, noteStatus, noteStatuses, noteText, storedNote,
} from "./cell-notes-model.js";
import { refuseEdit } from "./protection.js";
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
	const next = storedNote({ text: elements.noteText.value, owner: elements.noteOwner?.value, status: elements.noteStatus?.value });
	elements.noteDialog.close();
	const key = formulaCellKey(row, column);
	if (saveKeyedNote(key, next, next ? "Note" : "Delete note")) showToast(savedMessage(before, next));
	elements.grid.focus({ preventScroll: true });
}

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

function renderOwnerFilter() {
	const chosen = elements.noteListOwner.value;
	const options = [["", "Anyone"], ...noteOwners(state.notes).map((owner) => [owner, owner]), ["none", "No owner"]];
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
	const { open, done } = noteCounts(state.notes);
	const plural = (count, word) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
	elements.noteListSummary.textContent = open + done
		? `${plural(open, "open note")} and ${done.toLocaleString("en-US")} done on this table. Notes are saved with the workbook.`
		: "";
	const entries = noteEntries(state.notes, { status: elements.noteListStatus.value, owner: elements.noteListOwner.value });
	elements.noteListEmpty.hidden = entries.length > 0;
	elements.noteListTable.hidden = entries.length === 0;
	elements.noteListEmpty.textContent = open + done
		? "No notes match. Choose another status or owner."
		: "This table has no notes yet. Press Shift+F2 on a cell to write one.";
	elements.noteListRows.replaceChildren(...entries.map(noteListRow));
}

function noteListRow(entry) {
	const row = document.createElement("tr");
	row.dataset.key = entry.key;
	const cell = (text, className) => {
		const td = document.createElement("td");
		if (className) td.className = className;
		td.textContent = text;
		return td;
	};
	const status = noteStatuses.find((option) => option.value === entry.status).label;
	const textCell = cell(notePreview(entry.text, 80), "note-list-text");
	textCell.title = entry.text;
	const location = noteLocation(entry.key);
	const reference = cell(noteReference(location), "note-list-cell");
	if (location.reason) reference.title = location.reason;
	row.append(reference, cell(noteColumnLabel(entry.key)), textCell, cell(entry.owner || "—"), cell(status, `note-list-status ${entry.status}`));
	const actionsCell = document.createElement("td");
	actionsCell.className = "note-list-actions";
	const goTo = document.createElement("button");
	goTo.type = "button";
	goTo.className = "name-manager-pick note-list-go";
	goTo.textContent = "Go to";
	if (location.reason) {
		goTo.disabled = true;
		goTo.title = location.reason;
	}
	goTo.addEventListener("click", () => goToNote(location));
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

async function goToNote(location) {
	elements.noteListDialog.close();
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
	const next = { text: noteText(note), owner: noteOwner(note), status: done ? "done" : "open" };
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
