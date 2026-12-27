// The changes a data steward asks about, for the Query history: a column
// restricted, its restriction lifted or a column built from it left showing,
// values typed over cells, notes, and scheduled exports. An entry says what was
// done and where, never the value typed, the note's text or whom a file goes to.
// The Query history sets the hook; this module holds no state of its own.
import { isPivotNoteKey } from "./cell-notes-model.js";
import { describeSort } from "./sort-model.js";

export const changeHooks = { onChange: null };

// noteChange records one change: { action, text, columns, source, sheet },
// where `action` is restrict, lift, anyway, typed, note or schedule.
export function noteChange(change) {
	if (change?.text) changeHooks.onChange?.(change);
}

// noteSchedule records a change to a scheduled export, under the table it reads
// (`source` when that is another, as for a sheet added to it). It belongs to
// the table, not to one worksheet.
export function noteSchedule(text, schedule, source = schedule?.request?.pivot?.source || schedule?.request?.source || "") {
	noteChange({ action: "schedule", text, source, sheet: "" });
}

const counted = (count, one, many) => (count === 1 ? one : many);

function typedText(changes, place) {
	const kinds = new Set(changes.map((change) => change.next?.kind).filter(Boolean));
	if (!kinds.size) return `Cleared what was typed in ${place}`;
	if (changes.every((change) => change.next?.kind === "value" && change.next.value === "")) return `Blanked ${place}`;
	const values = counted(changes.length, "a value", "values");
	const formulas = counted(changes.length, "a formula", "formulas");
	const what = kinds.size > 1 ? "values and formulas" : kinds.has("formula") ? formulas : values;
	return `Typed ${what} in ${place}`;
}

function noteTextFor(changes, place) {
	const notes = counted(changes.length, "the note", "the notes");
	if (changes.every((change) => !change.next)) return `Deleted ${notes} on ${place}`;
	if (changes.every((change) => !change.previous)) return `Added ${counted(changes.length, "a note", "notes")} on ${place}`;
	return `Changed ${notes} on ${place}`;
}

const maximumNamed = 5;

// cellChange is the entry for an edit's `changes` (as the undo stack holds
// them) at `place` ("C3"), or null for one a steward does not ask about, such
// as a format. `step` is "undone" or "redone" for one taken back or put again,
// and `view` how the rows were arranged then (viewWords), as C3 is another row
// under another sort.
export function cellChange({ domain, changes, place, labelOf = (key) => key, step = "", view = "" }) {
	if (!["content", "note"].includes(domain) || !changes?.length) return null;
	const done = step === "undone" ? changes.map((change) => ({ ...change, previous: change.next, next: change.previous })) : changes;
	const text = domain === "note" ? noteTextFor(done, place) : typedText(done, place);
	// A cell's key ends in its column's; a pivot value's has no column.
	const keys = [...new Set(done.map((change) => change.key).filter((key) => !isPivotNoteKey(key)).map((key) => key.slice(key.lastIndexOf("\u001f") + 1)))];
	const named = keys.slice(0, maximumNamed).map(labelOf);
	if (keys.length > maximumNamed) named.push(`${keys.length - maximumNamed} more`);
	const how = step === "undone" ? ", by undo" : step === "redone" ? ", by redo" : "";
	return { action: domain === "note" ? "note" : "typed", text: `${text}${named.length ? ` (${named.join(", ")})` : ""}${how}${view ? ` · ${view}` : ""}` };
}

// viewWords is how a sheet's rows are arranged, which a cell's row number
// depends on: its sort, and the columns it is filtered by. The value of a
// filter and the search text are not kept.
export function viewWords(view, labelOf = (key) => key) {
	const filtered = [...new Set((view.filters || []).map((filter) => filter.column))].map(labelOf);
	const sort = describeSort(view, labelOf);
	return [sort ? `sorted by ${sort}` : "not sorted", filtered.length ? `filtered by ${filtered.join(", ")}` : "", view.search ? "with a search" : ""].filter(Boolean).join(" · ");
}
