// The question before an action that reads a very large table. Agreeing covers
// that kind of read of that table until the browser tab is closed (a reload
// keeps it); "Don't ask again" covers every kind, as Continue does on demo
// data, where nothing is charged. Only the table's name and the
// kind are kept, in the tab's session storage. Callers ask only when there is a question, so the common case (a table
// that is not large) stays synchronous.
import { elements } from "./elements.js";
import { nextClose } from "./dialog-close.js";
import { state } from "./state.js";
import { activeConnectedTable } from "./workbook-access.js";
import { demoCostLine, demoCovers, scanApprovalKey, scanApprovedFor, scanConfirmation, scanReadRows, storedApprovals } from "./scan-rules.js";
import { actions } from "./actions.js";
import { currentMatching, currentMatchingKey } from "./row-count.js";

const storageKey = "gridline:scan-approved";
let loaded = false;

function approvals() {
	state.scanApproved ||= new Set();
	if (!loaded) {
		loaded = true;
		try {
			for (const key of storedApprovals(globalThis.sessionStorage?.getItem(storageKey))) state.scanApproved.add(key);
		} catch {
			// Storage may be off; agreements then last until the page is reloaded.
		}
	}
	return state.scanApproved;
}

function keepApprovals() {
	try {
		globalThis.sessionStorage?.setItem(storageKey, JSON.stringify([...state.scanApproved].slice(-200)));
	} catch {
		// As above.
	}
}

// readOf is what a read of the sheet on screen covers. With wholeTable the
// action reads every row whatever the search and filters. A list of values for
// a filter being edited is read under the other filters alone (`filters`).
function readOf(what, { wholeTable = false, filters = state.filters } = {}) {
	const rows = state.exactCount ?? state.page?.approximateRows;
	const narrowed = !wholeTable && Boolean(state.search || filters?.length);
	const matching = narrowed && (filters?.length || 0) === (state.filters?.length || 0) ? currentMatching() : null;
	return { rows, what, narrowed, wholeTable, matching: matching?.status === "ready" ? matching.rows : null, scope: narrowed ? currentMatchingKey() : "" };
}

// An agreement to read the whole table covers any narrower read of it. A read
// that costs nothing needs none.
function approvedRead(what, options) {
	if (freeToRead(activeConnectedTable()?.connection)) return true;
	const read = readOf(what, options);
	return scanApprovedFor(approvals(), state.source, what, scanReadRows(read)) || scanApprovedFor(approvals(), state.source, what, Number(read.rows ?? Number.NaN));
}

// onDemoData says the app is showing the demo's tables, which cost nothing:
// the demo marks what it reports of its tables as sample figures.
export const onDemoData = () => state.sourceInfo?.info?.sample === true;

// freeToRead says a read costs nothing, so it is not asked about: a table of
// the demo, as the server itself says of the one on screen. Everything else is
// asked about, and so is any doubt: a table of an added connection, one not
// described yet, or a tab left open on the demo while another connected.
// `info` is what the server said of a table that is not on screen.
function freeToRead(connection = "", info = null) {
	let connected = "";
	try {
		connected = globalThis.localStorage?.getItem("gridline:connection-id") || "";
	} catch {
		// Storage may be off: the server's word stands.
	}
	const sample = info ? info.sample === true : onDemoData() && state.sourceInfo.source === state.source && !activeConnectedTable()?.connection;
	return sample && !connection && ["", "demo"].includes(connected);
}

// agreedScanNoted says a very large table is read because of an earlier
// agreement, which the caller then mentions; a free read goes unmentioned.
export const agreedScanNoted = (what, options) => !freeToRead(activeConnectedTable()?.connection) && agreedLargeScan(what, options);

function questionFor(what, approved, options = {}) {
	const info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null;
	const warehouse = (state.pivotResult?.leaf || state.page)?.warehouse || "";
	return scanConfirmation({ ...readOf(what, options), what, approved, warehouse, info });
}

// largeScanQuestionFor is the question before reading another worksheet's
// whole table, from what is known of it ({ source, rows, warehouse, narrowed,
// connection } and `info`, the server's word on it), or null. Agreeing covers
// that table, as for the one on screen.
export function largeScanQuestionFor({ source, rows, warehouse, narrowed, connection, info = null }, what) {
	if (!elements.scanDialog?.showModal || freeToRead(connection, info)) return null;
	const sample = info ? info.sample === true : onDemoData();
	rows ??= info?.approximateRows || null;
	const approved = scanApprovedFor(approvals(), source, what);
	// Its size is known once it has been shown; until then it is asked about
	// as a table that may be large, rather than read without a word.
	if (!approved && !Number.isFinite(Number(rows ?? NaN))) {
		return {
			title: narrowed ? "Read the matching rows?" : "Read the whole table?",
			text: `${what} reads ${source} in Snowflake, which may be a very large table: it can take a while${sample ? `. ${demoCostLine} ${demoCovers}.` : " and uses warehouse credits. Continue covers formulas like this one on that table until this tab is closed."}`,
			confirm: "Continue",
			what,
			source,
		};
	}
	const question = scanConfirmation({ rows, what, approved, warehouse, info, narrowed, matching: null, demo: sample });
	return question ? { ...question, source } : null;
}

// largeScanQuestion is the question to put to the person, or null.
export function largeScanQuestion(what, options = {}) {
	const dialog = elements.scanDialog;
	if (!dialog?.showModal) return null;
	return questionFor(what, approvedRead(what, options), options);
}

// agreedLargeScan says whether `what` reads a very large table that the person
// already agreed to read, so it may run without asking but should say so.
export function agreedLargeScan(what, options = {}) {
	return Boolean(questionFor(what, false, options)) && approvedRead(what, options);
}

// When a key was last pressed: a question that opens by itself waits for a pause.
let lastKey = Number.NEGATIVE_INFINITY;
const pauseMs = 700;
document.addEventListener?.("keydown", () => { lastKey = Date.now(); }, true);

const typing = () => (state.formulaEditing && document.activeElement === elements.formula) || Date.now() - lastKey < pauseMs;

// askWhenIdle is askLargeScan for a question nobody pressed a button for, as a
// formula's: what is being typed goes to the cell, and the question comes once
// the edit is finished.
export async function askWhenIdle(question) {
	while (typing()) await new Promise((resolve) => { setTimeout(resolve, 100); });
	return askLargeScan(question);
}

// askLargeScan shows the question and resolves true when the action may go ahead.
export async function askLargeScan(question) {
	const dialog = elements.scanDialog;
	elements.scanDialogTitle.textContent = question.title;
	// The read and its cost first; the rest under Details, for whoever wants it.
	const folded = Boolean(question.lead && elements.scanDialogDetails);
	elements.scanDialogText.textContent = folded ? question.lead : question.text;
	if (elements.scanDialogDetails) {
		elements.scanDialogDetails.hidden = !folded;
		elements.scanDialogDetails.open = false;
		if (elements.scanDialogDetailsText) elements.scanDialogDetailsText.textContent = folded ? question.details : "";
	}
	elements.scanDialogConfirm.textContent = question.confirm;
	if (elements.scanDialogAll) {
		elements.scanDialogAll.checked = false;
		// On demo data Continue covers every kind of read already.
		const line = elements.scanDialogAll.closest?.("label");
		if (line) line.hidden = onDemoData();
	}
	// Asked again right after a Cancel, the first question's close is still to
	// come; it is not this one's answer.
	dialog.returnValue = "";
	const closed = nextClose(dialog);
	dialog.showModal();
	// A key pressed on as the question opens (Enter after typing a formula)
	// must not agree to read a billion rows: Cancel takes the focus.
	(dialog.querySelector("button[value=cancel]") || elements.scanDialogConfirm).focus();
	await closed;
	const answer = dialog.returnValue === "confirm";
	if (answer) {
		approvals().add(scanApprovalKey(question.source || state.source, question.what, onDemoData() || Boolean(elements.scanDialogAll?.checked), question.reads));
		keepApprovals();
		// Colors that rank the whole table, and whole-column formulas, can now ask for it.
		state.formulaValueCache?.clear();
		actions.renderVirtualRows?.(true);
	}
	return answer;
}
