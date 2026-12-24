// Cell notes: a few lines of text attached to a cell of the worksheet, kept
// with the workbook beside typed values and formats. The governed table is
// never changed.
//
// A note may also name who follows it up, by when (`due`, a date as
// YYYY-MM-DD) and whether that is done. A note with none of these is kept as
// its text alone, as notes always were; otherwise it is { text, owner,
// status, due }. A note also keeps, when it
// is written, which row it is about in words (`about`: "Order ID ORD-1 ·
// Region Central"), the sort, filters and search on screen (`view`) and the
// row's number in them (`at`), so the list can name the row and go back to it
// after the filters change.

// Longest note, in characters.
export const noteLimit = 2000;

// Longest owner name, in characters.
export const ownerLimit = 60;

// The states a note can be in, in the order they are offered.
export const noteStatuses = [
	{ value: "open", label: "Open" },
	{ value: "done", label: "Done" },
];

// cleanNote is the note to keep for typed text: trimmed, or "" for none.
export function cleanNote(text) {
	return String(text ?? "").replace(/\r\n?/g, "\n").trim().slice(0, noteLimit);
}

// cleanOwner is an owner's name on one line, trimmed and cut to the limit.
export function cleanOwner(owner) {
	return String(owner ?? "").replace(/\s+/g, " ").trim().slice(0, ownerLimit);
}

// noteText, noteOwner and noteStatus read a stored note of either shape.
export function noteText(note) {
	if (typeof note === "string") return cleanNote(note);
	return note && typeof note === "object" ? cleanNote(note.text) : "";
}

export function noteOwner(note) {
	return note && typeof note === "object" ? cleanOwner(note.owner) : "";
}

export function noteStatus(note) {
	return note && typeof note === "object" && note.status === "done" ? "done" : "open";
}

// noteDue is the date a note is due, as YYYY-MM-DD, or "" for none.
export function noteDue(note) {
	const due = note && typeof note === "object" && typeof note.due === "string" ? note.due.trim() : "";
	if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return "";
	const date = new Date(`${due}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === due ? due : "";
}

// todayISO is the local date as YYYY-MM-DD, the day a note falls overdue after.
export function todayISO(now = new Date()) {
	const pad = (number) => String(number).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// noteOverdue is whether an open note's due date has passed.
export function noteOverdue(note, today = todayISO()) {
	const due = noteDue(note);
	return Boolean(due) && noteStatus(note) === "open" && due < today;
}

// dueText writes a due date the way people read one: "Dec 31, 2026".
export function dueText(due) {
	if (!due) return "";
	return new Date(`${due}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// Longest description of a note's row, in characters.
export const aboutLimit = 160;

// noteAbout is the words naming a note's row, or "".
export function noteAbout(note) {
	return note && typeof note === "object" && typeof note.about === "string" ? note.about.replace(/\s+/g, " ").trim().slice(0, aboutLimit) : "";
}

// noteView is the sort, filters and search on screen when a note was
// written, or null for a note kept before notes kept them.
export function noteView(note) {
	return note && typeof note === "object" && note.view && typeof note.view === "object" && !Array.isArray(note.view) ? note.view : null;
}

// noteAt is the number of a note's row in its view, or 0 when not known.
export function noteAt(note) {
	const at = note && typeof note === "object" ? Number(note.at) : NaN;
	return Number.isInteger(at) && at >= 1 ? at : 0;
}

// storedNote is the note to keep: null for none, its text alone when it has
// no owner or due date, is open and keeps nothing about its row, or { text,
// owner, status } with `due`, `about`, `view` and `at` when it has them.
export function storedNote(note) {
	const text = noteText(note);
	if (!text) return null;
	const owner = noteOwner(note);
	const status = noteStatus(note);
	const about = noteAbout(note);
	const view = noteView(note);
	const at = noteAt(note);
	const due = noteDue(note);
	if (!owner && status === "open" && !due && !about && !view && !at) return text;
	return { text, owner, status, ...(due ? { due } : {}), ...(about ? { about } : {}), ...(view ? { view: structuredClone(view) } : {}), ...(at ? { at } : {}) };
}

// A note on a pivot value is kept under a key made of the value (its colour
// rule key, which tells apart two values of one field) and the field items
// the cell is for, so it stays on that cell when the pivot is rebuilt,
// re-sorted or filtered. It starts with \u001e, which no cell key does.
const pivotNotePrefix = "\u001epivot\u001f";

// pivotNoteKey is the key of the note on a pivot value: `valueKey` names the
// value, `path` is the cell's field items [{ dimension, value }].
export function pivotNoteKey(valueKey, path) {
	return `${pivotNotePrefix}${JSON.stringify([String(valueKey), (path || []).map(({ dimension, value }) => [dimension, value ?? null])])}`;
}

// isPivotNoteKey is whether a note key is for a pivot value.
export function isPivotNoteKey(key) {
	return String(key).startsWith(pivotNotePrefix);
}

// Column types that measure rather than name a row.
const measureTypes = new Set(["number", "currency", "percent"]);

// rowAbout names a row by up to three of its columns that say what it is (text
// and dates, left to right, not amounts): "Order ID ORD-1 · Business date
// 2026-10-27 · Region Central". `columns` are the shown columns, each
// { key, label, type }; `values` the row's values by key; `ownKey` the
// column of the note's own cell, named first when it says what the row is.
export function rowAbout(columns, values, ownKey = "") {
	const parts = [];
	// The note's own cell comes first, so a note on a restaurant names it.
	const own = (columns || []).find((column) => column.key === ownKey);
	const ordered = own ? [own, ...columns.filter((column) => column !== own)] : columns || [];
	for (const column of ordered) {
		if (parts.length === 3) break;
		if (measureTypes.has(column.type) || column.calculated) continue;
		const value = values?.[column.key];
		if (value === null || value === undefined || String(value).trim() === "") continue;
		parts.push(`${column.label || column.key} ${String(value).replace(/\s+/g, " ").trim()}`);
	}
	return parts.join(" · ").slice(0, aboutLimit);
}

// sameNote is whether two stored notes say the same thing.
export function sameNote(a, b) {
	return noteText(a) === noteText(b) && noteOwner(a) === noteOwner(b) && noteStatus(a) === noteStatus(b) && noteDue(a) === noteDue(b);
}

// applyNoteChanges moves `notes` to each change's `property` side ("previous"
// or "next"); an empty note removes the entry.
export function applyNoteChanges(notes, changes, property) {
	for (const change of changes) {
		const note = storedNote(change[property]);
		if (note) notes[change.key] = note;
		else delete notes[change.key];
	}
}

// notePreview is a note cut to one short line, for a toast or a summary.
export function notePreview(note, length = 60) {
	const line = noteText(note).split("\n")[0];
	return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

// noteMeta is the owner, state and due date of a note in a few words, as the
// pointer shows them under its text: "Priya · Open · Due Dec 31, 2026",
// "Overdue since Dec 1, 2026", "Done", or "" for a plain note.
export function noteMeta(note, today = todayISO()) {
	const owner = noteOwner(note);
	const status = noteStatus(note);
	const due = noteDue(note);
	if (!owner && status === "open" && !due) return "";
	const label = noteStatuses.find((entry) => entry.value === status).label;
	const parts = [owner, noteOverdue(note, today) ? `Overdue since ${dueText(due)}` : label];
	if (due && !noteOverdue(note, today) && status === "open") parts.push(`Due ${dueText(due)}`);
	return parts.filter(Boolean).join(" · ");
}

// noteOwners is every owner named in `notes`, in alphabetical order.
export function noteOwners(notes) {
	const owners = new Map();
	for (const note of Object.values(notes || {})) {
		const owner = noteOwner(note);
		if (owner && !owners.has(owner.toLowerCase())) owners.set(owner.toLowerCase(), owner);
	}
	return [...owners.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

// noteEntries lists `notes` for the notes list: open ones first, the soonest
// due first (those without a date after), then by owner, keeping those that
// match `filter` ({ status: "open" | "overdue" | "done" | "all", owner: a
// name, "none" for notes without one, or "" for any }).
export function noteEntries(notes, filter = {}) {
	const status = filter.status || "all";
	const owner = String(filter.owner || "").toLowerCase();
	const entries = [];
	for (const [key, note] of Object.entries(notes || {})) {
		const entry = { key, text: noteText(note), owner: noteOwner(note), status: noteStatus(note), due: noteDue(note), overdue: noteOverdue(note, filter.today) };
		if (!entry.text) continue;
		if (status === "overdue" ? !entry.overdue : status !== "all" && entry.status !== status) continue;
		if (owner === "none" ? entry.owner : owner && entry.owner.toLowerCase() !== owner) continue;
		entries.push(entry);
	}
	return entries.sort(compareEntries);
}

// compareEntries orders the notes list: open first, the soonest due first
// (undated after), then by owner.
function compareEntries(a, b) {
	const rank = (entry) => (entry.status === "open" ? 0 : 1);
	const byDue = a.status === "open" && (a.due || b.due) ? (a.due || "9999").localeCompare(b.due || "9999") : 0;
	return rank(a) - rank(b) || byDue || a.owner.localeCompare(b.owner, undefined, { sensitivity: "base" });
}

// workbookNoteEntries lists the notes of every worksheet together, in the
// same order, each entry naming its worksheet. `sheets` are { sheetId, name,
// notes } in tab order; a tie keeps that order.
export function workbookNoteEntries(sheets, filter = {}) {
	const entries = [];
	for (const [order, sheet] of (sheets || []).entries()) {
		for (const entry of noteEntries(sheet.notes, filter)) entries.push({ ...entry, sheetId: sheet.sheetId, sheetName: sheet.name, order });
	}
	return entries.sort((a, b) => compareEntries(a, b) || a.order - b.order);
}

// noteCounts is how many notes are open and done, for the list's heading.
export function noteCounts(notes, today = todayISO()) {
	let open = 0;
	let done = 0;
	let overdue = 0;
	for (const note of Object.values(notes || {})) {
		if (!noteText(note)) continue;
		if (noteStatus(note) === "done") done += 1;
		else open += 1;
		if (noteOverdue(note, today)) overdue += 1;
	}
	return { open, done, overdue };
}
