// Cell notes: Shift+F2 (or New note… in the right-click menu) writes a note on
// the active cell; an amber corner marks cells with one, and pointing at such
// a cell shows it. Notes are undoable and saved with the workbook. The rules
// are in cell-notes-model.js.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { formulaCellKey, noteForCell } from "./cell-values.js";
import { activeFormulaTarget, commitEditAction } from "./cell-edits.js";
import { currentSelectionReference } from "./grid-selection.js";
import { cleanNote, noteLimit, notePreview } from "./cell-notes-model.js";
import { refuseEdit } from "./protection.js";

// The cell whose note the editor is open on.
let editing = null;

function saveNote(row, column, text, label) {
	const key = formulaCellKey(row, column);
	const previous = noteForCell(row, column);
	const next = cleanNote(text);
	if (!commitEditAction(label, [{ key, previous: previous || null, next: next || null }], "note")) return false;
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
	const note = noteForCell(row, column);
	elements.noteTitle.textContent = `${note ? "Edit note" : "New note"} on ${currentSelectionReference().split(":")[0]}`;
	elements.noteText.value = note;
	elements.noteText.maxLength = noteLimit;
	elements.noteDelete.hidden = !note;
	renderNoteCount();
	hideNotePopover();
	elements.noteDialog.showModal();
	elements.noteText.focus();
	elements.noteText.setSelectionRange(note.length, note.length);
}

function renderNoteCount() {
	const length = elements.noteText.value.length;
	elements.noteHint.textContent = length > noteLimit - 200 ? `${length.toLocaleString("en-US")} of ${noteLimit.toLocaleString("en-US")} characters` : "Saved with the workbook. The table in Snowflake is not changed.";
}

function submitNote(event) {
	event.preventDefault();
	if (!editing) return;
	const { row, column } = editing;
	const had = Boolean(noteForCell(row, column));
	const next = cleanNote(elements.noteText.value);
	elements.noteDialog.close();
	if (saveNote(row, column, next, next ? "Note" : "Delete note")) showToast(next ? (had ? "Note changed" : "Note added") : "Note deleted");
	elements.grid.focus({ preventScroll: true });
}

export function deleteActiveNote() {
	const { row, column } = activeFormulaTarget();
	if (!noteForCell(row, column)) {
		showToast("This cell has no note");
		return;
	}
	if (saveNote(row, column, "", "Delete note")) showToast("Note deleted");
}

// The note shown beside a cell while the pointer is over it.
function showNotePopover(cell) {
	const row = Number(cell.dataset.row);
	const column = Number(cell.dataset.column);
	const note = noteForCell(row, column);
	if (!note) return;
	const popover = elements.notePopover;
	popover.textContent = note;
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

export function registerCellNotes() {
	if (!elements.noteForm) return;
	elements.noteForm.addEventListener("submit", submitNote);
	elements.noteCancel.addEventListener("click", () => elements.noteDialog.close());
	elements.noteDelete.addEventListener("click", () => {
		elements.noteText.value = "";
		elements.noteForm.requestSubmit();
	});
	elements.noteText.addEventListener("input", renderNoteCount);
	// Ctrl+Enter saves, as Enter starts a new line.
	elements.noteText.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			elements.noteForm.requestSubmit();
		}
	});
	elements.noteDialog.addEventListener("close", () => { editing = null; });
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
