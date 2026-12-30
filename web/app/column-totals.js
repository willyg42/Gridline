// The selection summary of whole columns. When a column heading is selected
// and the table has more rows than the browser holds, Snowflake works out the
// count, sum, average, minimum and maximum over every row, in the filters and
// search on screen. On a very large table this waits until the person has
// agreed to read the whole table once (the same question as other whole-table
// actions); until then the summary covers the loaded rows and says so. A
// formula asks that question itself, and shows #BLOCKED! if it is declined.
import { state } from "./state.js";
import { createAnswerCache, tooManyAnswers } from "./answer-cache.js";
import { columnLookup, columnTotals } from "./page-loading.js";
import { askingAhead, createQuestionQueue } from "./question-queue.js";
import { lookupBatch, totalsBatch } from "./question-batches.js";
import { mayNotAsk } from "./formula-stop.js";
import { agreedLargeScan, agreedScanNoted, askWhenIdle, largeScanQuestion } from "./scan-guard.js";
import { showToast } from "./toast.js";
import { scanStep } from "./column-totals-model.js";
import { countReadsCalculated, currentMatchingKey, currentResultSize, matchingFiltered, noteKnownMatching } from "./row-count.js";
import { calculatedColumnSpecs } from "./calculated-specs.js";
import { activeConnectedTable } from "./workbook-access.js";

const settleMs = 200;
const maximumPending = 8;
const remembered = createAnswerCache();
// Requests on their way; the selection summary keeps only its latest.
const queue = createQuestionQueue({ settleMs, maximumPending });
let summaryKey = null;
// Whether the whole-table question is open for a formula.
let asking = false;

// keyFor names a whole-column question by what its answer depends on: the
// table (its connection and as-of time), the search and filters, unique rows,
// and the calculated columns where one is read. A sort changes no total, so
// it is part of the key only where the order matters (`ordered`: a stretch of
// rows, or a lookup's first match). Sorting, or coming back to the sheet,
// therefore reuses the total; Refresh forgets it (forgetColumnTotals).
function keyFor(columns, when, { ordered = false, reads = columns } = {}) {
	const table = activeConnectedTable();
	const calculatedKeys = (state.calculatedColumns || []).map((column) => column.key);
	const keys = [...reads, ...(when || []).map((condition) => condition.column)];
	const calculated = calculatedKeys.length > 0 && (ordered || keys.some((key) => calculatedKeys.includes(key))
		|| countReadsCalculated({ filters: state.filters, search: state.search, searchColumns: state.searchColumns, unique: state.unique === true, calculatedKeys }));
	return JSON.stringify([
		state.source, table?.connection || "", table?.asOf || "", columns, when || null,
		state.search || "", state.search ? state.searchColumns || [] : [], state.filters || [],
		state.unique ? (state.page?.columns || []).map((column) => column.key) : null,
		calculated ? calculatedColumnSpecs(state.calculatedColumns, state.worksheets) : null,
		ordered ? [state.sort || "", state.direction || "asc", state.thenBy || []] : null,
	]);
}

// wholeColumnTotals is { status: "ready", totals } once known, { status:
// "loading" } while Snowflake works, or null when the loaded rows are all
// there is to show. `rerender` is called when an answer arrives. The
// selection summary (`summary`) replaces its own earlier question; formula
// cells ask side by side. `want` asks for the value that part of one column's
// numbers are at or below too (0.5 is its median), for how spread out they are
// ({ spread }), or for only the nth of them from an end ({ nth, largest }).
export function wholeColumnTotals(columns, rerender, { summary = true, when = null, rows = null, want = null } = {}) {
	if (!columns) return null;
	rows = stretchOf(rows);
	if (rows && state.page?.unfixedOrder) return null;
	// A total over every matching row counts them too: the Matching rows tile
	// shows that count rather than Not counted, at no further cost.
	const matching = !when && !rows && !want?.nth && matchingFiltered() ? currentMatchingKey() : "";
	const ask = (signal) => columnTotals(columns, signal, when, rows, want).then((totals) => {
		if (matching && totals && !totals.unavailable && Number.isFinite(Number(totals.rows))) noteKnownMatching(matching, Number(totals.rows), "from a whole-column total");
		return totals;
	});
	const key = () => (want === null ? totalsKey(columns, when, rows) : JSON.stringify(["want", want, totalsKey(columns, when, rows)]));
	const batch = when?.length && !rows && !want && !summary
		? totalsBatch(() => keyFor(columns, null, { reads: [...columns, ...when.map((condition) => condition.column)] }), when, (each, signal) => columnTotals(columns, signal, null, null, { each }))
		: null;
	return askWhole(key, ask, rerender, { summary, batch });
}

// stretchOf is the rows a total covers, or null when they are every row of the
// result: then their order does not matter.
function stretchOf(rows) {
	const size = rows?.from === 1 ? currentResultSize() : null;
	return size?.exact && rows.to >= size.rows ? null : rows;
}

// unfixedOrderReason is said where nothing settles which row is at which
// position (the server's page.unfixedOrder), so a total of "rows 500 to 900"
// could be of other rows than the grid shows there.
export const unfixedOrderReason = "the rows have no fixed order until you sort, search or filter";

// whyNoTotal says why wholeColumnTotals has nothing for a stretch of rows, in
// words that follow "No exact total: ", or "" while it waits to be agreed to.
export function whyNoTotal(columns, rows) {
	const stretch = stretchOf(rows);
	if (stretch && state.page?.unfixedOrder) return unfixedOrderReason;
	const known = knownAnswer(totalsKey(columns, null, stretch));
	return known?.status === "unsupported" ? known.reason || "Snowflake cannot total the rows of this view" : "";
}

const totalsKey = (columns, when, rows) => (rows ? JSON.stringify([keyFor(columns, when, { ordered: true }), rows]) : keyFor(columns, when));

// expectWholeColumnTotals lets another whole-column read (the column
// statistics behind Total all rows) answer the selection summary, so the
// summary shows "totalling all rows…" while it runs, then its figures, and
// selecting the column again asks Snowflake nothing more. The key is taken
// now: an answer for a query that has since changed is not used. `settle`
// takes the totals, or null when there are none to share.
export function expectWholeColumnTotals(columns, rerender) {
	if (!columns) return { settle() {} };
	const key = keyFor(columns, null);
	if (knownAnswer(key) || queue.has(key)) return { settle() {} };
	let open = true;
	const release = queue.hold(key, () => { open = false; });
	return {
		settle(totals) {
			if (!open) return;
			open = false;
			release();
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
// looked the value up. Where it cannot be, the answer says so ({ status:
// "unsupported", reason }): the loaded rows alone cannot say a value is not
// in the table, nor which match comes first.
export function wholeColumnLookup(question, rerender) {
	const key = () => JSON.stringify(["lookup", question.value, Boolean(question.position), Boolean(question.last), keyFor([question.column, ...question.returns], null, { ordered: true })]);
	const batch = lookupBatch(() => keyFor([question.column, ...question.returns], null, { ordered: true }), question, columnLookup);
	return askWhole(key, (signal) => columnLookup(question, signal), rerender, { action: "Looking values up across the table", refusals: true, batch });
}

function askWhole(currentKey, ask, rerender, { summary = false, action = "Totalling whole columns", refusals = false, batch = null } = {}) {
	const key = currentKey();
	const known = knownAnswer(key);
	if (known) return known.status === "unsupported" && !refusals ? null : known;
	if (!summary && mayNotAsk()) return { status: "stopped" };
	// A selection's summary is a read of the selected columns, not a formula.
	const question = largeScanQuestion(summary ? "Totalling the selection" : action);
	if (question) return scanAnswer(question, rerender, summary);
	if (queue.has(key)) return { status: "loading" };
	if (summary) {
		if (summaryKey && summaryKey !== key) queue.cancel(summaryKey);
		summaryKey = key;
	}
	if (!summary && remembered.isFull()) return { status: "failed", error: `${tooManyAnswers}. A pivot answers many totals in one query` };
	const asked = {
		ask, rerender, batch, summary,
		moved: () => currentKey() !== key,
		answered: (totals) => remember(key, totals && !totals.unavailable ? { status: "ready", totals } : { status: "unsupported", reason: totals?.reason || "" }),
		failed: (error) => remember(key, { status: "failed", error: error.message }),
	};
	if (queue.join(key, asked) || askingAhead() || queue.isFull()) return { status: "loading" };
	// A formula agreed to earlier reads the whole table again when its data or
	// definition changes; say so rather than spend credits without a word.
	if (!summary && agreedScanNoted(action)) noteRerun(action);
	queue.ask(key, asked);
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
		queueMicrotask(() => askWhenIdle(question)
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
// after it was declined, or got no answer, as when a formula is typed in again.
export function allowScanQuestion(rerender) {
	const unanswered = remembered.forgetUnanswered();
	if (!state.scanDeclined?.delete(state.source) && !unanswered) return;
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

// A question that failed, or that this view could not answer, is asked again
// once the rows have been read again; a total is kept.
function knownAnswer(key) {
	const answer = remembered.get(key);
	return answer && (answer.status === "ready" || answer.epoch === state.requestEpoch) ? answer : null;
}

function remember(key, answer) {
	remembered.set(key, answer.status === "ready" ? answer : { ...answer, epoch: state.requestEpoch });
}

// forgetColumnTotals drops what is known: Refresh reads the data again.
export function forgetColumnTotals() {
	queue.cancelAll();
	summaryKey = null;
	remembered.clear();
}
