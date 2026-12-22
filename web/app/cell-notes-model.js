// Cell notes: a few lines of text attached to a cell of the worksheet, kept
// with the workbook beside typed values and formats. The governed table is
// never changed.

// Longest note, in characters.
export const noteLimit = 2000;

// cleanNote is the note to keep for typed text: trimmed, or "" for none.
export function cleanNote(text) {
	return String(text ?? "").replace(/\r\n?/g, "\n").trim().slice(0, noteLimit);
}

// applyNoteChanges moves `notes` to each change's `property` side ("previous"
// or "next"); an empty note removes the entry.
export function applyNoteChanges(notes, changes, property) {
	for (const change of changes) {
		const note = cleanNote(change[property]);
		if (note) notes[change.key] = note;
		else delete notes[change.key];
	}
}

// notePreview is a note cut to one short line, for a toast or a summary.
export function notePreview(note, length = 60) {
	const line = String(note || "").split("\n")[0];
	return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}
