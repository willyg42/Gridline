// The selection summary of whole columns. When a column heading is selected
// and the table has more rows than the browser holds, Snowflake works out the
// count, sum, average, minimum and maximum over every row, in the filters and
// search on screen. On a very large table this waits until the person has
// agreed to read the whole table once (the same question as other whole-table
// actions); until then the summary covers the loaded rows and says so. A
// formula asks that question itself, and shows #BLOCKED! if it is declined.
import { state } from "./state.js";
import { columnLookup, columnTotals } from "./page-loading.js";
import { agreedLargeScan, askLargeScan, largeScanQuestion } from "./scan-guard.js";
import { showToast } from "./toast.js";
import { scanStep } from "./column-totals-model.js";
import { currentMatchingKey, matchingFiltered, noteKnownMatching } from "./row-count.js";

const settleMs = 200;
const maximumPending = 8;
const remembered = new Map();
// Requests on their way, by key; the selection summary keeps only its latest.
const pending = new Map();
let summaryKey = null;
// Whether the whole-table question is open for a formula.
let asking = false;

const keyFor = (columns, when) => JSON.stringify([state.requestEpoch, state.source, columns, when || null]);

// wholeColumnTotals is { status: "ready", totals } once known, { status:
// "loading" } while Snowflake works, or null when the loaded rows are all
// there is to show. `rerender` is called when an answer arrives. The
// selection summary (`summary`) replaces its own earlier question; formula
// cells ask side by side.
export function wholeColumnTotals(columns, rerender, { summary = true, when = null, rows = null } = {}) {
	if (!columns) return null;
	// A total over every matching row counts them too: the Matching rows tile
	// shows that count rather than Not counted, at no further cost.
	const matching = !when && !rows && matchingFiltered() ? currentMatchingKey() : "";
	const ask = (signal) => columnTotals(columns, signal, when, rows).then((totals) => {
		if (matching && totals && !totals.unavailable && Number.isFinite(Number(totals.rows))) noteKnownMatching(matching, Number(totals.rows), "from a whole-column total");
		return totals;
	});
	return askWhole(keyFor(columns, rows ? { when, rows } : when), ask, rerender, summary);
}

// expectWholeColumnTotals lets another whole-column read (the column
// statistics behind Total all rows) answer the selection summary, so the
// summary shows "totalling all rows…" while it runs, then its figures, and
// selecting the column again asks Snowflake nothing more. The key is taken
// now: an answer for a query that has since changed is not used. `settle`
// takes the totals, or null when there are none to share.
export function expectWholeColumnTotals(columns, rerender) {
	if (!columns) return { settle() {} };
	const key = keyFor(columns, null);
	if (remembered.has(key) || pending.has(key)) return { settle() {} };
	let open = true;
	pending.set(key, { cancel: () => { open = false; pending.delete(key); } });
	return {
		settle(totals) {
			if (!open) return;
			open = false;
			pending.delete(key);
			if (totals) remember(key, { status: "ready", totals });
			rerender();
		},
	};
}

// wholeColumnTotalKnown says the whole-column totals of `columns` (under the
// filters and search on screen) are known, so the summary shows them and
// Total all rows has nothing left to add.
export function wholeColumnTotalKnown(columns) {
	return Boolean(columns) && remembered.get(keyFor(columns, null))?.status === "ready";
}

// wholeColumnLookup is the same for XLOOKUP and VLOOKUP over whole columns:
// { status: "ready", totals } carries { found, values } once Snowflake has
// looked the value up.
export function wholeColumnLookup(question, rerender) {
	return askWhole(keyFor(["lookup", question.column, question.returns], question.value), (signal) => columnLookup(question, signal), rerender, false, "Looking values up across the table");
}

function askWhole(key, ask, rerender, summary, action = "Totalling whole columns") {
	const known = remembered.get(key);
	if (known) return known.status === "unsupported" ? null : known;
	// A selection's summary is a read of the selected columns, not a formula.
	const question = largeScanQuestion(summary ? "Totalling the selection" : action);
	if (question) return scanAnswer(question, rerender, summary);
	if (pending.has(key)) return { status: "loading" };
	if (summary) {
		if (summaryKey && summaryKey !== key) pending.get(summaryKey)?.cancel();
		summaryKey = key;
	}
	if (pending.size >= maximumPending) return { status: "loading" };
	// A formula agreed to earlier reads the whole table again when its data or
	// definition changes; say so rather than spend credits without a word.
	if (!summary && agreedLargeScan(action)) noteRerun(action);
	const controller = new AbortController();
	const timer = setTimeout(() => {
		ask(controller.signal)
			.then((totals) => {
				if (totals === undefined || controller.signal.aborted) return;
				remember(key, totals && !totals.unavailable ? { status: "ready", totals } : { status: "unsupported" });
			})
			.catch((error) => {
				if (error.name === "AbortError") return;
				remember(key, { status: "failed", error: error.message });
			})
			.finally(() => {
				if (!pending.has(key) || controller.signal.aborted) return;
				pending.delete(key);
				rerender();
			});
	}, settleMs);
	pending.set(key, { cancel: () => { clearTimeout(timer); controller.abort(); pending.delete(key); } });
	return { status: "loading" };
}

// scanAnswer is a whole-column answer while reading the whole table needs agreeing to.
function scanAnswer(question, rerender, summary) {
	state.scanDeclined ||= new Set();
	const step = scanStep({ summary, declined: state.scanDeclined.has(state.source), asking });
	if (step === "loaded") return null;
	if (step === "blocked") return { status: "blocked" };
	if (step === "ask") {
		asking = true;
		const source = state.source;
		// Asked after this render, so the cell shows #BUSY! behind the question.
		queueMicrotask(() => askLargeScan(question)
			.then((agreed) => {
				if (!agreed) state.scanDeclined.add(source);
				// The reads that follow are the ones just agreed to: nothing to point out.
				else lastNote = Date.now();
			})
			.finally(() => { asking = false; state.formulaValueCache?.clear(); rerender(); }));
	}
	return { status: "loading" };
}

// allowScanQuestion lets formulas ask about reading the whole table again
// after it was declined, as when a formula is typed in again.
export function allowScanQuestion(rerender) {
	if (!state.scanDeclined?.delete(state.source)) return;
	// The same formula typed in again changes nothing, so its #BLOCKED! is dropped here.
	state.formulaValueCache?.clear();
	queueMicrotask(rerender);
}

// noteRerun tells the person once for each burst of formula reads.
let lastNote = 0;
function noteRerun(action) {
	const now = Date.now();
	if (now - lastNote < 2000) return;
	lastNote = now;
	showToast(`${action} in Snowflake over the whole table, as agreed for this tab`);
}

function remember(key, answer) {
	remembered.set(key, answer);
	if (remembered.size > 50) remembered.delete(remembered.keys().next().value);
}

// forgetColumnTotals drops what is known, for tests.
export function forgetColumnTotals() {
	for (const request of [...pending.values()]) request.cancel();
	summaryKey = null;
	remembered.clear();
}
