// The Query history panel: this session's views of the table on screen, and
// the other questions asked of Snowflake about it (counts, statistics,
// whole-column totals), newest first, each with when it ran, how long it took,
// its estimated credits, how many rows came back and its Snowflake query ID. Returning to a view asks Snowflake again, and Ctrl+Z
// puts back the sort, filters and search. Only definitions are kept, in memory, per connected table; they
// are not saved with the workbook. On a person's own computer the server also
// keeps what ran, in words (history-store.js), so an earlier session's queries,
// and the changes a data steward asks about (change-log.js), are listed too.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { openDocked } from "./docked-panels.js";
import { activeConnectedTable } from "./workbook-access.js";
import { definitionOf } from "./query-history.js";
import { queryHistoryLink } from "./query-info.js";
import { joinedQueryIds, byTime, describeRun, runFacts, runKey, scheduledRuns, keptRun, keptRuns, onlyChanges, withRows, withRun, workbookRuns } from "./run-history-model.js";
import { columnIndexToLetters, connectedTableForWorksheet } from "./globals.js";
import { updateSearchScope } from "./search-scope-view.js";
import { openPivotSettings, returnToPivotView } from "./pivot-panel.js";
import { registerPanel } from "./panels.js";
import { creditsFor, describedSource, describeSource, formatCredits } from "./freshness.js";
import { questionHooks } from "./warehouse-questions.js";
import { dimensionLabel } from "./field-keys.js";
import { clearHistory, keepEntry, loadHistory, sendHistory, startKeepingHistory } from "./history-store.js";
import { changeHooks } from "./change-log.js";
import { scopeFor } from "./connection-scope.js";
import { renderConnectedTableHeader } from "./connected-table-header.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { isCalculatedColumnKey } from "./paging.js";

let account = null;
// The scheduled exports, with their latest runs, read once per opening.
let schedules = [];
// What the server keeps from this person's earlier sessions, read once per
// opening, and who it says they are.
let earlier = [];
let person = "";

const tableId = () => activeConnectedTable()?.id || "";
const listFor = (id = tableId()) => state.runHistory.get(id) || [];
// withCalculated is a table's columns with the calculated ones, by the names
// people gave them.
const withCalculated = (columns, calculated) => [...columns, ...(calculated || []).filter((column) => !columns.some((each) => each.key === column.key)).map((column) => ({ ...column, label: column.label || column.name || "a calculated column" }))];
const columnsHere = () => withCalculated(state.availableColumns, state.calculatedColumns);
// A date field by month reads "Business date (month)", as on the pivot's chips.
// A calculated column removed since has no name left.
const labelIn = (columns) => (key) => {
	const label = dimensionLabel(columns, key);
	return isCalculatedColumnKey(label) ? "a calculated column since removed" : label;
};
const columnIn = (columns) => (key) => columns.find((column) => column.key === key) || null;

// readsOf is a column with the columns it is worked out from, all the way down.
function readsOf(key, calculated = state.calculatedColumns) {
	const reads = new Set();
	const visit = (each) => {
		if (reads.has(each)) return;
		reads.add(each);
		for (const dependency of (calculated || []).find((column) => column.key === each)?.dependencies || []) visit(dependency);
	};
	// A pivot's date field is its column with a grouping: business_date@month.
	visit(String(key).split("@")[0]);
	return [...reads];
}

// describeRead names a formula's read by the columns of the table it read.
export function describeRead(run) {
	const columns = run.of?.columns || columnsHere();
	return describeRun(run, labelIn(columns), columnIn(columns));
}

// keep has the server keep a run of the table on screen, as it now stands.
function keep(run) {
	// A formula's read of another worksheet's table is kept under that table.
	const { of } = run || {};
	const source = of?.source || run?.source || state.source;
	if (!run?.id || isBlankSheetSource(source)) return;
	let connection = "";
	try {
		connection = of ? scopeFor(of.connection) : scopeFor();
	} catch { /* its connection was closed: the server names nobody */ }
	const layout = of ? of.layout : state.columnLayout;
	const withheld = new Set([...(layout?.hidden || []), ...(layout?.restricted || [])]);
	const columns = of ? of.columns : columnsHere();
	keepEntry(keptRun(run, { source, sheet: run.sheet ?? state.worksheetName, connection, labelFor: labelIn(columns), columnFor: columnIn(columns), withheld, readsOf: (key) => readsOf(key, of ? of.calculated : state.calculatedColumns) }));
}

// addRun lists a run of the table on screen and has it kept.
function addRun(id, run) {
	const next = withRun(listFor(id), { id: crypto.randomUUID(), ...run });
	state.runHistory.set(id, next);
	keep(next[0]);
	if (elements.runHistoryDialog?.open) renderRunHistory();
	// A blank sheet's header gives the time of its latest read.
	if (id === tableId() && isBlankSheetSource(state.source)) renderConnectedTableHeader();
}

// recordChange lists a change a data steward asks about. One made to another
// sheet's table (`source`) is kept under that table, not listed under this.
function recordChange({ action, text, columns, source, sheet }) {
	const id = tableId();
	const run = { kind: "change", action, text, at: new Date().toISOString(), who: person, ...(columns?.length ? { columns } : {}), ...(sheet === undefined ? {} : { sheet }) };
	if (source && source !== state.source) keep({ ...run, id: crypto.randomUUID(), source });
	else if (id) addRun(id, run);
}

// columnsOfRun are the columns of the table a run read: another sheet's runs
// are named by its own fields (Target sales, not target_sales).
function columnsOfRun(run) {
	if (run.of) return run.of.columns;
	if (!run.tableId || run.tableId === tableId()) return columnsHere();
	const table = state.worksheets.map((sheet) => connectedTableForWorksheet(sheet)).find((candidate) => candidate?.id === run.tableId);
	const columns = table?.runtime?.availableColumns;
	return columns?.length ? withCalculated(columns, table.calculatedColumns) : columnsHere();
}

// builtOver is the view a pivot's numbers were read with, which is not the
// one on screen while the pivot is out of date.
function builtOver(result) {
	const { search, searchColumns, filters } = result?.builtOver || {};
	return definitionOf({ ...state, ...(result?.builtOver ? { search, searchColumns, filters } : {}) });
}

// currentRun is the view on screen, as a run without its results.
function currentRun() {
	const pivot = state.pivotResult && state.pivot?.measures?.length ? state.pivot : null;
	return pivot ? { kind: "pivot", definition: builtOver(state.pivotResult), pivot: structuredClone(pivot) } : { kind: "rows", definition: definitionOf(state) };
}

// recordFailure lists a read of the view on screen that Snowflake refused or
// that failed, with its message, so the history shows every query asked.
export function recordFailure(kind, message, { cancelled = false } = {}) {
	const id = tableId();
	if (!id || (!message && !cancelled)) return;
	// A pivot that failed has no result, so it is named from its fields.
	const view = kind === "pivot" && state.pivot?.measures?.length ? { kind: "pivot", definition: definitionOf(state), pivot: structuredClone(state.pivot) } : { kind: "rows", definition: definitionOf(state) };
	// A query stopped by Cancel or Esc is listed as cancelled, not failed.
	const outcome = cancelled ? { cancelled: true } : { failed: String(message).slice(0, 300) };
	addRun(id, { ...view, at: new Date().toISOString(), ...outcome, queryId: "" });
}

// recordRun adds what just came back. result is a page or a pivot's leaf result.
export function recordRun(kind, result, { cached = false, rows, cells, elapsedMs } = {}) {
	const id = tableId();
	if (!id || !result) return;
	const time = Number.isFinite(elapsedMs) ? elapsedMs : result.elapsedMs;
	const run = {
		...(kind === "pivot" ? currentRun() : { kind: "rows", definition: definitionOf(state) }),
		at: new Date().toISOString(),
		elapsedMs: Number.isFinite(time) ? time : undefined,
		queryId: cached ? "" : result.queryId || "",
		cached,
		rows,
		...(cells ? { cells } : {}),
	};
	addRun(id, run);
}

// recordExport lists a file made in the browser from the sheet, such as its
// typed values, so an export of data that never came from Snowflake is
// recorded too: what it held and the file's name.
export function recordExport(text, file) {
	const id = tableId();
	if (!id || !text) return;
	addRun(id, { kind: "export", text, file, definition: definitionOf(state), at: new Date().toISOString() });
}

// recordQuestion lists a question asked of Snowflake about the table on
// screen, with the search and filters it was asked under.
// A question that failed carries its message in `failed`; `asked` is the
// search and filters its own request named, when it named them.
export function recordQuestion({ question, elapsedMs, queryId, cached, failed, basis, countedAt, columns, range, asked, when, share, spread, nth, distinct, several, by, of, pages, gathered, cancelled }) {
	const id = tableId();
	if (!id || !question) return;
	// A question with a search and filters of its own (a whole-table total asked
	// for beside the search's) is listed under those, not the view's.
	const view = of ? definitionOf(of.view) : definitionOf(state);
	const definition = asked ? { ...view, ...asked } : view;
	const wholeTable = Boolean(asked) && !asked.search && !asked.filters.length && Boolean(view.search || view.filters.length);
	const run = { kind: "question", question, definition, ...(wholeTable ? { wholeTable } : {}), at: new Date().toISOString(), elapsedMs, queryId: cached ? "" : queryId, cached, ...(basis ? { basis } : {}), ...(countedAt ? { countedAt } : {}), ...(failed ? { failed: String(failed).slice(0, 300) } : {}), ...(columns?.length ? { columns: [...columns] } : {}), ...(range ? { range: of ? range : rangeAsked(range, columns) } : {}), ...(when ? { when } : {}), ...(share === undefined ? {} : { share }), ...(spread ? { spread } : {}), ...(nth ? { nth } : {}), ...(distinct ? { distinct } : {}), ...(several ? { several } : {}), ...(by?.length ? { by } : {}), ...(of ? { of } : {}), ...(pages ? { pages } : {}), ...(gathered ? { gathered } : {}), ...(cancelled ? { cancelled } : {}) };
	addRun(id, run);
}

// rangeAsked is a stretch of rows with its reference as the grid shows it now
// (F5000:F6987), where its columns stand side by side.
function rangeAsked({ from, to }, columns = []) {
	const at = columns.map((key) => (state.page?.columns || []).findIndex((column) => column.key === key));
	// A request of five columns or more names only its first five.
	const together = at.length > 0 && at.length < 5 && at.every((index, place) => index >= 0 && index === at[0] + place);
	return { from, to, ...(together ? { reference: `${columnIndexToLetters(at[0])}${from}:${columnIndexToLetters(at.at(-1))}${to}` } : {}) };
}

// recordCopy lists a copy that read rows from Snowflake: one entry, however
// many pages it took, with the time and the queries of all of them.
export function recordCopy(rows, reads, { failed, cancelled } = {}) {
	if (!reads.length) return;
	const timed = reads.map((read) => read.elapsedMs).filter(Number.isFinite);
	const text = `${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}`;
	recordQuestion({
		question: failed || cancelled ? `Copy of ${text}` : `Copied ${text}`, pages: reads.length, queryId: joinedQueryIds(reads.map((read) => read.queryId)), failed, cancelled,
		elapsedMs: timed.length ? timed.reduce((sum, ms) => sum + ms, 0) : undefined,
	});
}

// recordJump lists the page read for a jump to a row that was not loaded: in
// a sorted table Snowflake works through every row before it, so it can be the
// slowest read of all.
export function recordJump(row, { elapsedMs, queryId = "", failed, cancelled } = {}) {
	const id = tableId();
	if (!id) return;
	addRun(id, { kind: "question", question: "Jump to row", row, definition: definitionOf(state), at: new Date().toISOString(), elapsedMs, queryId, ...(failed ? { failed: String(failed).slice(0, 300) } : {}), ...(cancelled ? { cancelled: true } : {}) });
}

// creditsText estimates a query's credits from the warehouse size, when known.
function creditsText(elapsedMs, words, info = state.sourceInfo?.source === state.source ? state.sourceInfo.info : null) {
	return formatCredits(creditsFor(elapsedMs, info?.creditsPerHour || 0), words);
}

// creditsOf is that for a run: a read of another worksheet's table by a
// formula ran on that table's warehouse, which is asked about the first time.
function creditsOf(run) {
	// A run the server kept has only its table's name, and after a reload that
	// table's warehouse may not have been asked about yet.
	const source = run.of?.source || (run.kept ? run.source : "");
	if (!source || (!run.of && state.sourceInfo?.source === source)) return creditsText;
	const connection = run.of ? run.of.connection : state.worksheets.map((sheet) => connectedTableForWorksheet(sheet)).find((table) => table?.source === source)?.connection || "";
	const info = describedSource(source, connection);
	if (info === undefined) describeSource(source, connection).then((found) => { if (found && elements.runHistoryDialog?.open) renderRunHistory(); });
	return (elapsedMs, words) => creditsText(elapsedMs, words, info || null);
}

// noteRunRows adds the row count to the latest run once the count arrives.
export function noteRunRows(rows) {
	const id = tableId();
	if (!id || !Number.isFinite(rows)) return;
	const current = currentRun();
	if (current.kind === "pivot") return;
	const list = listFor(id);
	const next = withRows(list, runKey(current), rows);
	if (next === list) return;
	state.runHistory.set(id, next);
	keep(next[0]);
	if (elements.runHistoryDialog?.open) renderRunHistory();
}

function copyQueryId(queryId, button) {
	navigator.clipboard?.writeText(queryId).then(
		() => { button.textContent = "Copied"; setTimeout(() => { button.textContent = "Copy query ID"; }, 1200); },
		() => showToast("Could not copy the query ID"),
	);
}

// returnToRun makes a run's view current and reads it again.
function returnToRun(run) {
	if (run.kind === "pivot" && run.pivot) {
		returnToPivotView(run.pivot, run.definition);
		return;
	}
	const target = definitionOf(run.definition);
	Object.assign(state, { sort: target.sort, direction: target.direction, thenBy: target.thenBy, search: target.search, searchColumns: target.searchColumns, filters: target.filters, unique: target.unique });
	if (elements.search) {
		elements.search.value = target.search;
		updateSearchScope();
	}
	actions.resetPaging("Returning to an earlier view…");
}

// The panel lists this worksheet's runs, or every worksheet's together.
let scope = "sheet";

function entryFor(run, current) {
	const item = document.createElement("li");
	item.className = "run-history-entry";
	if (run.sheetName !== undefined) {
		const sheet = document.createElement("span");
		sheet.className = "run-history-sheet";
		sheet.textContent = run.sheetName;
		item.append(sheet);
	}
	const name = document.createElement("strong");
	const columns = columnsOfRun(run);
	name.textContent = describeRun(run, labelIn(columns), columnIn(columns));
	name.title = name.textContent;
	const facts = document.createElement("span");
	facts.className = "run-history-facts";
	const listed = runFacts(run.kind === "change" ? { ...run, who: run.who || person } : run, creditsOf(run));
	// A file not emailed reads in red, as on its schedule.
	const notEmailed = run.kind === "scheduled" && String(run.emailed || "").startsWith("Not emailed") && listed.at(-1) === run.emailed;
	facts.textContent = (notEmailed ? listed.slice(0, -1) : listed).join(" · ");
	if (notEmailed) {
		const problem = document.createElement("span");
		problem.className = "run-history-problem";
		problem.textContent = run.emailed;
		facts.append(...(listed.length > 1 ? [" · "] : []), problem);
	}
	const tools = document.createElement("div");
	tools.className = "run-history-tools";
	const elsewhere = run.tableId !== undefined && run.tableId !== tableId();
	if (elsewhere) {
		const go = document.createElement("button");
		go.type = "button";
		go.className = "button ghost";
		go.textContent = "Go to worksheet";
		go.addEventListener("click", () => actions.switchWorksheet(run.sheetId));
		tools.append(go);
	} else if (run.kept || !isView(run)) {
		// A question, a file, a change or an earlier session's entry is not a view to return to.
	} else if (current) {
		const badge = document.createElement("span");
		badge.className = "run-history-current";
		badge.textContent = "On screen";
		tools.append(badge);
	} else {
		const back = document.createElement("button");
		back.type = "button";
		back.className = "button ghost run-history-return";
		back.textContent = "Return to this";
		back.addEventListener("click", () => returnToRun(run));
		tools.append(back);
	}
	if (run.queryId) {
		const copy = document.createElement("button");
		copy.type = "button";
		copy.className = "button ghost";
		copy.textContent = "Copy query ID";
		copy.title = run.queryId;
		copy.addEventListener("click", () => copyQueryId(run.queryId, copy));
		tools.append(copy);
		// A pack's runs read several queries: copied together, opened one at a time in Snowflake.
		const link = account && !run.queryId.includes(",") ? queryHistoryLink(account, run.queryId) : "";
		if (link) {
			const open = document.createElement("a");
			open.href = link;
			open.target = "_blank";
			open.rel = "noopener noreferrer";
			open.textContent = "Open in Snowflake";
			tools.append(open);
		}
	}
	item.append(name, facts, tools);
	return item;
}

const isView = (run) => run.kind === "rows" || run.kind === "pivot";
const hasQuery = (run) => run.kind !== "change";

// listRuns draws the entries, or only the changes among them.
function listRuns(runs, nothing, isCurrent) {
	const changesOnly = elements.runHistoryChanges?.checked === true;
	const list = byTime(changesOnly ? runs.filter((run) => !hasQuery(run)) : runs);
	elements.runHistoryList.replaceChildren(...list.map((run) => entryFor(run, isCurrent(run))));
	elements.runHistoryEmpty.textContent = changesOnly ? "No column was restricted, value typed, note written or schedule changed yet." : nothing;
	elements.runHistoryEmpty.hidden = list.length > 0;
}

export function renderRunHistory() {
	const currentKey = runKey(currentRun());
	if (scope === "workbook") {
		const sheets = state.worksheets.map((sheet) => ({ name: sheet.name, sheetId: sheet.id, tableId: connectedTableForWorksheet(sheet)?.id || "" })).filter((sheet) => sheet.tableId);
		const sheetOf = new Map(sheets.map((sheet) => [sheet.tableId, sheet.sheetId]));
		const own = workbookRuns(state.runHistory, sheets).map((run) => ({ ...run, sheetId: sheetOf.get(run.tableId) }));
		const newestHere = own.find((run) => run.tableId === tableId() && isView(run));
		const sources = state.worksheets.map((sheet) => connectedTableForWorksheet(sheet)?.source);
		const kept = keptRuns(earlier, sources, state.runHistory).map((run) => ({ ...run, sheetName: run.sheet || "" }));
		const list = [...own, ...kept, ...scheduledRuns(schedules, sources).map((run) => ({ ...run, sheetName: "Scheduled" }))];
		listRuns(list, "Nothing has run in this workbook yet.", (run) => run === newestHere && runKey(run) === currentKey);
		return;
	}
	const own = listFor();
	// The newest view is the one on screen, if it is still what is shown;
	// questions asked since then do not change that.
	const newestView = own.find(isView);
	// Formulas here may read other worksheets' tables: those are listed too.
	const sources = [state.source, ...state.worksheets.map((sheet) => connectedTableForWorksheet(sheet)?.source)];
	const kept = keptRuns(earlier, sources, state.runHistory, state.worksheetName).filter((run) => !run.source || run.source === state.source || run.sheet === state.worksheetName);
	// Scheduled exports of this table are listed with the session's own reads.
	listRuns([...own, ...kept, ...scheduledRuns(schedules, [state.source])], isBlankSheetSource(state.source) ? "Nothing has been read from Snowflake for this sheet yet. Formulas that read a table are listed here." : "Nothing has run on this table yet.", (run) => run === newestView && runKey(run) === currentKey);
}

// The account names Snowflake's history page; it is read once per opening.
async function loadAccount() {
	try {
		const payload = await (await fetch("/api/v1/connection")).json();
		const connection = payload.connection || payload;
		account = connection.state === "connected" ? connection.account || null : null;
	} catch {
		account = null;
	}
	if (elements.runHistoryDialog.open) renderRunHistory();
}

let clears = 0;

// clearQueries deletes this person's queries, here and on the server; the
// changes they made stay. Nothing goes here when the server's could not.
async function clearQueries() {
	elements.confirmClearHistory.disabled = true;
	let kept;
	try {
		kept = await clearHistory();
	} catch (error) {
		showToast(`History not cleared: ${error.message}`);
		return;
	} finally {
		elements.confirmClearHistory.disabled = false;
		elements.clearHistoryDialog.close();
	}
	clears += 1;
	state.runHistory = onlyChanges(state.runHistory);
	earlier = earlier.filter((entry) => entry.kind === "change");
	// The server's own list says it was cleared; without one, this one does.
	if (kept) await loadEarlier();
	else recordChange({ action: "cleared", text: "Cleared the query history", sheet: "" });
	renderRunHistory();
	showToast("Query history cleared. The list of changes is kept, and says so.");
}

// loadEarlier reads what the server keeps for the person signed in.
async function loadEarlier() {
	const asked = clears;
	const history = await loadHistory();
	// Read before a clear that has happened since: what it holds is gone.
	if (asked !== clears) return;
	earlier = history.entries;
	person = history.who || person;
	if (elements.runHistoryDialog.open) renderRunHistory();
}

// loadSchedules reads the scheduled exports and their runs; where schedules
// are off (a hosted deployment) the list is empty.
async function loadSchedules() {
	try {
		const response = await fetch("/api/v1/export-schedules");
		// A deleted schedule's runs are listed too, named as deleted.
		const list = response.ok ? await response.json() : {};
		schedules = [...(list.schedules || []), ...(list.ended || []).map((ended) => ({ ...ended, name: `${ended.name} (deleted)` }))];
	} catch {
		schedules = [];
	}
	if (elements.runHistoryDialog.open) renderRunHistory();
}

// The worksheet whose Pivot panel gave way to the history, to have it back
// when the history closes; "" when there was none, or another panel took over.
let pivotPanelOf = "";

export function openRunHistory() {
	renderRunHistory();
	const gaveWay = elements.pivotPanel?.hidden === false ? state.activeWorksheetId : "";
	openDocked(elements.runHistoryDialog, "run-history", { returnTo: () => elements.runHistoryButton });
	pivotPanelOf = gaveWay;
	// Opening another panel closes this one for it, not to go back to the pivot's.
	registerPanel("run-history", () => {
		pivotPanelOf = "";
		if (elements.runHistoryDialog.open) elements.runHistoryDialog.close();
	});
	loadAccount();
	loadSchedules();
	loadEarlier();
}

export function registerRunHistoryEvents() {
	questionHooks.onQuestion = recordQuestion;
	changeHooks.onChange = recordChange;
	startKeepingHistory();
	globalThis.addEventListener?.("pagehide", () => sendHistory({ closing: true }));
	elements.runHistoryChanges?.addEventListener("change", renderRunHistory);
	elements.runHistoryButton.addEventListener("click", () => {
		if (elements.runHistoryDialog.open) elements.runHistoryDialog.close();
		else openRunHistory();
	});
	elements.runHistoryClear?.addEventListener("click", () => {
		elements.clearHistoryDialog.showModal();
		elements.cancelClearHistory.focus();
	});
	elements.cancelClearHistory?.addEventListener("click", () => elements.clearHistoryDialog.close());
	elements.confirmClearHistory?.addEventListener("click", clearQueries);
	elements.runHistoryClose.addEventListener("click", () => elements.runHistoryDialog.close());
	elements.runHistoryDialog.addEventListener("close", () => {
		const back = pivotPanelOf && pivotPanelOf === state.activeWorksheetId && !elements.runHistoryDialog.open;
		pivotPanelOf = "";
		if (!back) return;
		openPivotSettings();
		// The keyboard stays where the history was opened from.
		elements.runHistoryButton.focus({ preventScroll: true });
	});
	for (const input of elements.runHistoryScope || []) {
		input.addEventListener("change", () => {
			if (!input.checked) return;
			scope = input.value === "workbook" ? "workbook" : "sheet";
			renderRunHistory();
		});
	}
}
