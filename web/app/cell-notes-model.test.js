import test from "node:test";
import assert from "node:assert/strict";
import { applyNoteChanges, cleanNote, dueText, isPivotNoteKey, noteDue, noteOverdue, pivotNoteKey, workbookNoteEntries, cleanOwner, noteCounts, noteEntries, noteLimit, noteMeta, noteOwners, notePreview, noteStatus, noteText, ownerLimit, sameNote, storedNote } from "./cell-notes-model.js";

test("a note is trimmed, keeps its lines, and is cut at the limit", () => {
	assert.equal(cleanNote("  Checked with finance \r\n refund pending  "), "Checked with finance \n refund pending");
	assert.equal(cleanNote("   "), "");
	assert.equal(cleanNote(null), "");
	assert.equal(cleanNote("x".repeat(noteLimit + 50)).length, noteLimit);
});

test("note changes go either way, and an empty note removes the entry", () => {
	const notes = { a: "old" };
	const changes = [{ key: "a", previous: "old", next: "new" }, { key: "b", previous: null, next: "added" }, { key: "c", previous: "gone", next: "" }];
	applyNoteChanges(notes, changes, "next");
	assert.deepEqual(notes, { a: "new", b: "added" });
	applyNoteChanges(notes, changes, "previous");
	assert.deepEqual(notes, { a: "old", c: "gone" });
});

test("a preview is the first line, shortened", () => {
	assert.equal(notePreview("First line\nsecond"), "First line");
	assert.equal(notePreview("abcdefghij", 5), "abcd…");
});


test("a note with no owner, still open, is kept as its text alone", () => {
	assert.equal(storedNote("  Call the store  "), "Call the store");
	assert.equal(storedNote({ text: "Call the store", owner: " ", status: "open" }), "Call the store");
	assert.deepEqual(storedNote({ text: "Call the store", owner: "  Priya   Shah ", status: "open" }), { text: "Call the store", owner: "Priya Shah", status: "open" });
	assert.deepEqual(storedNote({ text: "Call the store", status: "done" }), { text: "Call the store", owner: "", status: "done" });
	assert.equal(storedNote({ text: "  ", owner: "Priya" }), null, "no text, no note, whoever owns it");
	assert.equal(storedNote(null), null);
	assert.equal(cleanOwner("x".repeat(ownerLimit + 5)).length, ownerLimit);
	assert.equal(noteStatus({ text: "a", status: "closed" }), "open", "an unknown state reads as open");
});

test("either shape reads the same way, and changes between them undo cleanly", () => {
	assert.equal(noteText("plain"), "plain");
	assert.equal(noteText({ text: "kept" }), "kept");
	assert.equal(noteText(42), "");
	assert.ok(sameNote("a", { text: "a", owner: "", status: "open" }));
	assert.ok(!sameNote("a", { text: "a", status: "done" }));
	const notes = { a: "Check refund" };
	const changes = [{ key: "a", previous: "Check refund", next: { text: "Check refund", owner: "Sam", status: "done" } }];
	applyNoteChanges(notes, changes, "next");
	assert.deepEqual(notes.a, { text: "Check refund", owner: "Sam", status: "done" });
	applyNoteChanges(notes, changes, "previous");
	assert.equal(notes.a, "Check refund");
	assert.equal(notePreview({ text: "First\nsecond", owner: "Sam" }), "First");
});

test("the owner and state read in a few words", () => {
	assert.equal(noteMeta("plain"), "");
	assert.equal(noteMeta({ text: "a", owner: "Priya", status: "open" }), "Priya · Open");
	assert.equal(noteMeta({ text: "a", owner: "", status: "done" }), "Done");
});

test("the notes list keeps open notes first and filters by state and owner", () => {
	const notes = {
		k1: { text: "Recount stock", owner: "sam", status: "done" },
		k2: "No owner yet",
		k3: { text: "Call the DM", owner: "Priya", status: "open" },
		k4: { text: "Price check", owner: "Sam", status: "open" },
		k5: "   ",
	};
	assert.deepEqual(noteEntries(notes).map((entry) => entry.key), ["k2", "k3", "k4", "k1"]);
	assert.deepEqual(noteEntries(notes, { status: "open" }).map((entry) => entry.key), ["k2", "k3", "k4"]);
	assert.deepEqual(noteEntries(notes, { status: "done" }).map((entry) => entry.key), ["k1"]);
	assert.deepEqual(noteEntries(notes, { owner: "SAM" }).map((entry) => entry.key), ["k4", "k1"], "an owner matches ignoring case");
	assert.deepEqual(noteEntries(notes, { owner: "none" }).map((entry) => entry.key), ["k2"]);
	assert.deepEqual(noteOwners(notes), ["Priya", "sam"], "each owner once, as first written");
	assert.deepEqual(noteCounts(notes), { open: 3, done: 1, overdue: 0 });
});

test("a note keeps which row it is about, and the rows its place is counted in", async () => {
	const { noteAbout, noteAt, noteView, rowAbout, storedNote, sameNote } = await import("./cell-notes-model.js");
	const columns = [
		{ key: "order_id", label: "Order ID", type: "text" }, { key: "net_sales", label: "Net sales", type: "currency" },
		{ key: "business_date", label: "Business date", type: "date" }, { key: "margin", label: "Margin", type: "text", calculated: true },
		{ key: "region", label: "Region", type: "text" }, { key: "restaurant", label: "Restaurant", type: "text" },
	];
	const values = { order_id: "ORD-1", net_sales: 18500, business_date: "2026-10-27", margin: "x", region: "Central", restaurant: "R1001" };
	assert.equal(rowAbout(columns, values), "Order ID ORD-1 · Business date 2026-10-27 · Region Central", "names, not amounts or calculated columns, three at most");
	assert.equal(rowAbout(columns, { region: " " }), "", "blank values are skipped");
	assert.equal(rowAbout(columns, values, "restaurant"), "Restaurant R1001 · Order ID ORD-1 · Business date 2026-10-27", "a note on a restaurant names it first");
	assert.equal(rowAbout(columns, values, "net_sales"), "Order ID ORD-1 · Business date 2026-10-27 · Region Central", "an amount still does not name the row");
	const view = { sort: "net_sales", direction: "desc", thenBy: [], search: "", searchColumns: [], filters: [{ column: "labor_pct", operator: "greater_than", value: "0.32" }], unique: false };
	const note = storedNote({ text: "Check", about: "Order ID ORD-1", view, at: 5 });
	assert.deepEqual(note, { text: "Check", owner: "", status: "open", about: "Order ID ORD-1", view, at: 5 });
	assert.equal(noteAt(note), 5);
	assert.equal(noteAt({ text: "x", at: 0 }), 0);
	assert.equal(noteAt({ text: "x", at: 2.5 }), 0);
	assert.notEqual(note.view, view, "a copy, so later changes to the filters do not touch it");
	assert.equal(noteAbout(note), "Order ID ORD-1");
	assert.deepEqual(noteView(note), view);
	assert.equal(storedNote({ text: "Plain" }), "Plain", "a note with nothing more is still its text alone");
	assert.equal(noteAbout("Plain"), "");
	assert.equal(noteView("Plain"), null);
	assert.ok(sameNote(note, "Check"), "the row it is about is not part of what the note says");
});

test("a note can be due on a date, and an open one past it is overdue", () => {
	const today = "2026-12-24";
	assert.equal(noteDue({ text: "a", due: "2026-12-31" }), "2026-12-31");
	for (const bad of ["2026-02-30", "31/12/2026", "", 20261231, "2026-13-01"]) assert.equal(noteDue({ text: "a", due: bad }), "", `${bad} is no date`);
	assert.equal(dueText("2026-12-31"), "Dec 31, 2026");
	const due = storedNote({ text: "Chase the refund", due: "2026-12-31" });
	assert.deepEqual(due, { text: "Chase the refund", owner: "", status: "open", due: "2026-12-31" }, "a due date alone keeps the note's fields");
	assert.equal(sameNote(due, "Chase the refund"), false, "a changed due date is a change");
	assert.equal(noteOverdue({ text: "a", due: "2026-12-23" }, today), true);
	assert.equal(noteOverdue({ text: "a", due: "2026-12-24" }, today), false, "due today is not yet overdue");
	assert.equal(noteOverdue({ text: "a", due: "2026-12-01", status: "done" }, today), false, "a done note is never overdue");
	assert.equal(noteMeta({ text: "a", owner: "Priya", due: "2026-12-31" }, today), "Priya · Open · Due Dec 31, 2026");
	assert.equal(noteMeta({ text: "a", due: "2026-12-01" }, today), "Overdue since Dec 1, 2026");
	assert.equal(noteMeta({ text: "a", due: "2026-12-01", status: "done" }, today), "Done");
	const notes = {
		later: { text: "b", owner: "Sam", due: "2027-01-15" },
		none: { text: "c", owner: "Ann" },
		late: { text: "d", owner: "Sam", due: "2026-12-01" },
		soon: { text: "e", owner: "Zoe", due: "2026-12-28" },
		done: { text: "f", due: "2026-11-01", status: "done" },
	};
	assert.deepEqual(noteEntries(notes, { today }).map((entry) => entry.key), ["late", "soon", "later", "none", "done"], "open notes soonest due first, undated after");
	assert.deepEqual(noteEntries(notes, { status: "overdue", today }).map((entry) => entry.key), ["late"]);
	assert.deepEqual(noteCounts(notes, today), { open: 4, done: 1, overdue: 1 });
});

test("the workbook's notes are listed together, each with its worksheet", () => {
	const today = "2026-12-24";
	const sheets = [
		{ sheetId: "s1", name: "Orders", notes: { a: { text: "Later", due: "2027-02-01" }, b: { text: "Done", status: "done" } } },
		{ sheetId: "s2", name: "Targets", notes: { c: { text: "Soon", owner: "Sam", due: "2026-12-30" }, d: "Plain" } },
		{ sheetId: "s3", name: "Empty", notes: {} },
	];
	const entries = workbookNoteEntries(sheets, { today });
	assert.deepEqual(entries.map((entry) => `${entry.sheetName}:${entry.key}`), ["Targets:c", "Orders:a", "Targets:d", "Orders:b"]);
	assert.deepEqual(workbookNoteEntries(sheets, { status: "done", today }).map((entry) => entry.sheetId), ["s1"]);
	assert.deepEqual(workbookNoteEntries([], {}), []);
});

test("a pivot value's note is keyed by the value and its field items", () => {
	const west = pivotNoteKey("pivot:sum_net_sales", [{ dimension: "region", value: "West" }]);
	assert.equal(isPivotNoteKey(west), true);
	assert.equal(isPivotNoteKey("row-1\u001fregion"), false, "a table cell's key is not a pivot's");
	assert.equal(west, pivotNoteKey("pivot:sum_net_sales", [{ dimension: "region", value: "West" }]), "the same cell gives the same key when the pivot is drawn again");
	assert.notEqual(west, pivotNoteKey("pivot:sum_net_sales", [{ dimension: "region", value: "East" }]));
	assert.notEqual(west, pivotNoteKey("pivot:sum_net_sales#a1", [{ dimension: "region", value: "West" }]), "another value of the same field is another cell");
	assert.notEqual(pivotNoteKey("pivot:count", []), pivotNoteKey("pivot:count", [{ dimension: "region", value: null }]), "the grand total is not the blank region");
});
