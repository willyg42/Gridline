// The Query history panel: this session's views of the table on screen, newest
// first, each with when it ran, how long it took, how many rows came back and
// its Snowflake query ID. Returning to a view asks Snowflake again, and Ctrl+Z
// puts back the sort, filters and search. Only definitions are kept, in memory, per connected table; they
// are not saved with the workbook.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { showToast } from "./toast.js";
import { openDocked } from "./docked-panels.js";
import { activeConnectedTable } from "./workbook-access.js";
import { definitionOf } from "./query-history.js";
import { queryHistoryLink } from "./query-info.js";
import { describeRun, runFacts, runKey, withRows, withRun } from "./run-history-model.js";
import { updateSearchScope } from "./search-scope-view.js";
import { adoptPivot } from "./pivot-panel.js";

let account = null;

const tableId = () => activeConnectedTable()?.id || "";
const listFor = (id = tableId()) => state.runHistory.get(id) || [];
const labelFor = (key) => state.availableColumns.find((column) => column.key === key)?.label || key;
const columnFor = (key) => state.availableColumns.find((column) => column.key === key) || null;

// currentRun is the view on screen, as a run without its results.
function currentRun() {
	const pivot = state.pivotResult && state.pivot?.measures?.length ? state.pivot : null;
	return pivot ? { kind: "pivot", definition: definitionOf(state), pivot: structuredClone(pivot) } : { kind: "rows", definition: definitionOf(state) };
}

// recordRun adds what just came back. result is a page or a pivot's leaf result.
export function recordRun(kind, result, { cached = false, rows } = {}) {
	const id = tableId();
	if (!id || !result) return;
	const run = {
		...(kind === "pivot" ? currentRun() : { kind: "rows", definition: definitionOf(state) }),
		at: new Date().toISOString(),
		elapsedMs: Number.isFinite(result.elapsedMs) ? result.elapsedMs : undefined,
		queryId: cached ? "" : result.queryId || "",
		cached,
		rows,
	};
	state.runHistory.set(id, withRun(listFor(id), run));
	if (elements.runHistoryDialog?.open) renderRunHistory();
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
	const target = definitionOf(run.definition);
	Object.assign(state, { sort: target.sort, direction: target.direction, thenBy: target.thenBy, search: target.search, searchColumns: target.searchColumns, filters: target.filters, unique: target.unique });
	if (elements.search) {
		elements.search.value = target.search;
		updateSearchScope();
	}
	if (run.kind === "pivot" && run.pivot) adoptPivot(run.pivot);
	actions.resetPaging("Returning to an earlier view…");
}

function entryFor(run, current) {
	const item = document.createElement("li");
	item.className = "run-history-entry";
	const name = document.createElement("strong");
	name.textContent = describeRun(run, labelFor, columnFor);
	const facts = document.createElement("span");
	facts.className = "run-history-facts";
	facts.textContent = runFacts(run).join(" · ");
	const tools = document.createElement("div");
	tools.className = "run-history-tools";
	if (current) {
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
		const link = account ? queryHistoryLink(account, run.queryId) : "";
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

export function renderRunHistory() {
	const list = listFor();
	const currentKey = runKey(currentRun());
	elements.runHistoryList.replaceChildren(...list.map((run, index) => entryFor(run, index === 0 && runKey(run) === currentKey)));
	elements.runHistoryEmpty.hidden = list.length > 0;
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

export function openRunHistory() {
	renderRunHistory();
	openDocked(elements.runHistoryDialog, "run-history", { returnTo: () => elements.runHistoryButton });
	loadAccount();
}

export function registerRunHistoryEvents() {
	elements.runHistoryButton.addEventListener("click", () => {
		if (elements.runHistoryDialog.open) elements.runHistoryDialog.close();
		else openRunHistory();
	});
	elements.runHistoryClose.addEventListener("click", () => elements.runHistoryDialog.close());
}
