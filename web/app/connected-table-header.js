// The strip above the grid: the connected table's name, source and refresh status.
import { elements } from "./elements.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { state } from "./state.js";
import { shownRead } from "./pivot-steps.js";
import { activeConnectedTable } from "./workbook-access.js";
import { isOpen } from "./connection-scope.js";
import { renderAsOf } from "./as-of.js";
import { renderFrozenBar } from "./frozen-pack.js";
import { renderAutoRefresh } from "./auto-refresh.js";
import { noteTableShown } from "./table-rules.js";
import { agoText } from "./format.js";
import { latestDataNote } from "./freshness.js";
import { knownTableSpans } from "./partial-periods.js";
import { sheetNamesIn } from "./report-schedule-model.js";
import { findWorksheet, isPivotWorksheet } from "./sheet-references.js";
import { connectedTableForWorksheet } from "./globals.js";

// connectionBadge says which connection a table is on, when it is not the main
// one: its name, and whether it is signed in.
export function connectionBadge(label, open) {
	if (!label) return { hidden: true, text: "", title: "", error: false };
	return open
		? { hidden: false, text: label, title: `Reading from ${label}`, error: false }
		: { hidden: false, text: `${label} · not signed in`, title: "This connection is closed. Select to sign in to it again.", error: true };
}

// statusStrip says what the strip under the title shows: nothing before a
// table is chosen (the title says so), one line while the first page is read,
// and then its tiles.
// refreshFailureLabel puts the reason next to "Refresh failed" so it can be read
// without hovering; a long reason is cut short here and kept whole in the tooltip.
export function refreshFailureLabel(message, limit = 70) {
	const reason = String(message || "").replace(/\s+/g, " ").trim();
	if (!reason) return "Refresh failed";
	return `Refresh failed: ${reason.length > limit ? `${reason.slice(0, limit - 1).trimEnd()}…` : reason}`;
}

export function statusStrip({ source, page }) {
	if (!source) return { hidden: true, message: "" };
	if (!page) return { hidden: false, message: "Reading the table…" };
	return { hidden: false, message: "" };
}

function renderStatusStrip(table) {
	if (!elements.datasetMetrics) return;
	const strip = statusStrip({ source: table?.source, page: state.page });
	elements.datasetMetrics.hidden = strip.hidden;
	elements.datasetMetrics.classList.toggle("empty", Boolean(strip.message));
	if (elements.metricsEmpty) elements.metricsEmpty.textContent = strip.message;
}

// readLabel is when what is on screen was read (shownRead), short enough for
// the toolbar; its tooltip says that figures were reused, and whether all were.
export function readLabel({ at, before }, queryId = "", every = 0) {
	const read = new Date(at);
	const text = `${before ? "Cached" : "Refreshed"} ${read.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${autoRefreshText(every)}`;
	const reused = before ? [`${before === "some" ? "Some figures" : "The figures"} were read earlier and reused; Refresh reads them again`] : [];
	return { text, title: [text, ...reused, queryId ? `Snowflake query ${queryId}` : read.toLocaleString()].join("\n") };
}

// headingText heads a sheet whose pivot was cleared without its "pivot": it
// shows the table's rows again. Undo brings the pivot and the word back.
export function headingText(table, pivot) {
	const name = String(table.name || "");
	const cleared = table.pivotSheet === false && !pivot?.rows?.length && !pivot?.columns?.length && !pivot?.measures?.length;
	return cleared ? name.replace(/(?<=\S)\s+pivot$/i, "") : name;
}

export function renderConnectedTableHeader() {
	const table = activeConnectedTable();
	renderStatusStrip(table);
	renderAsOf();
	renderFrozenBar();
	renderAutoRefresh();
	noteTableShown();
	if (!table) return;
	// Before a table is chosen the title is empty and says so, rather than
	// showing a made-up name; it can be renamed once there is a table.
	const chosen = Boolean(table.source);
	elements.connectedTableName.readOnly = !chosen;
	elements.connectedTableName.placeholder = "No table chosen";
	// A blank sheet is headed by its worksheet's name, as the tab reads.
	const heading = isBlankSheetSource(table.source) ? state.worksheetName || table.name : headingText(table, state.pivot);
	if (document.activeElement !== elements.connectedTableName) elements.connectedTableName.value = chosen ? heading : "";
	// The page's heading holds only the name box, so it is named after the
	// table too: a screen reader's list of headings says what is open.
	elements.connectedTableName.closest?.("h1")?.setAttribute("aria-label", chosen ? heading : "No table chosen");
	// A blank sheet's source is a marker, not a table name; say what it is.
	const sourceText = isBlankSheetSource(table.source) ? blankSheetSourceText(sheetReads(state.formulas, state.worksheets), Date.now()) : table.source || "";
	elements.connectedTableSource.textContent = sourceText;
	elements.connectedTableSource.title = sourceText;
	// A blank sheet's line names where its figures come from and how old they
	// are, so it wraps rather than being cut off.
	elements.connectedTableSource.classList?.toggle("wraps", isBlankSheetSource(table.source));
	elements.connectedTableSource.hidden = !chosen;
	const badge = connectionBadge(chosen ? table.connection : "", isOpen(table.connection));
	elements.connectedTableConnection.hidden = badge.hidden;
	elements.connectedTableConnection.textContent = badge.text;
	elements.connectedTableConnection.title = badge.title;
	elements.connectedTableConnection.classList.toggle("error", badge.error);
	// A closed connection can be signed in to again from here.
	elements.connectedTableConnection.tabIndex = badge.error ? 0 : -1;
	elements.connectedTableConnection.role = badge.error ? "button" : null;
	elements.connectedTableRefreshState.className = state.connectedTableError ? "error" : "";
	if (state.connectedTableError) {
		// The line has room for "Refresh failed" and no more: the reason is read
		// out with it, and shown over the grid, in the tooltip and in Query history.
		const reason = document.createElement("span");
		reason.className = "visually-hidden";
		reason.textContent = refreshFailureLabel(state.connectedTableError).slice(refreshFailureLabel("").length);
		elements.connectedTableRefreshState.textContent = refreshFailureLabel("");
		elements.connectedTableRefreshState.append?.(reason);
		elements.connectedTableRefreshState.title = refreshFailureLabel(state.connectedTableError, Infinity);
		return;
	}
	if (isBlankSheetSource(table?.source)) {
		// A blank sheet has no table to query: its formulas may read others.
		const { text, title } = blankSheetReads(state.runHistory.get(table.id));
		elements.connectedTableRefreshState.textContent = text;
		// As on a table's sheet, a wide window shows the button by its name.
		elements.connectedTableRefreshState.className = "resting";
		elements.connectedTableRefreshState.title = title;
		return;
	}
	const read = shownRead(table);
	if (!read.at) {
		elements.connectedTableRefreshState.textContent = "Not queried yet";
		elements.connectedTableRefreshState.className = "resting";
		elements.connectedTableRefreshState.title = "";
		return;
	}
	// Refreshing by itself, it says how often in queries, so the cost stays in view.
	const every = table.asOf ? 0 : Number(table.autoRefreshMinutes) || 0;
	const { text, title } = readLabel(read, table.lastQueryId, every);
	elements.connectedTableRefreshState.textContent = text;
	// A plain read time is already said by Data freshness above the grid, so a
	// wide window shows the button by its name alone.
	if (!read.before && !every) elements.connectedTableRefreshState.className = "resting";
	// The line may be cut short in the toolbar; its tooltip has all of it.
	elements.connectedTableRefreshState.title = title;
}

// sheetReads are the tables a blank sheet's formulas read, through the
// worksheets they name: { source, asOf }.
export function sheetReads(formulas, worksheets) {
	const found = new Map();
	for (const formula of Object.values(formulas || {})) {
		for (const name of sheetNamesIn(formula?.expression)) {
			const worksheet = findWorksheet(worksheets, name);
			const table = worksheet && !isPivotWorksheet(worksheet) ? connectedTableForWorksheet(worksheet) : null;
			if (table?.source && !isBlankSheetSource(table.source)) found.set(table.source, { source: table.source, asOf: table.asOf || "" });
		}
	}
	return [...found.values()];
}

// blankSheetSourceText says what a blank sheet holds: typed cells, or figures
// read from tables too, after where the oldest of their data ends when that is
// long ago: first, so that a narrow window cuts the table names and not it.
export function blankSheetSourceText(reads, nowMs) {
	if (!reads.length) return "Typed in, kept with this workbook";
	const ends = reads.map(({ source, asOf }) => latestDataNote(knownTableSpans(JSON.stringify([source, asOf])), nowMs)).find(Boolean);
	return `${ends ? `${ends} · ` : ""}Formulas read ${reads.map((each) => each.source).join(", ")}`;
}

// blankSheetReads says how long the latest reads of a blank sheet's formulas
// took, from the sheet's Query history.
export function blankSheetReads(runs = [], nowMs = Date.now()) {
	const timed = (runs || []).filter((run) => run.kind === "question" && Number.isFinite(run.elapsedMs));
	if (!timed.length) return { text: "", title: "This sheet has read nothing from Snowflake yet" };
	const [{ elapsedMs, pages, at, queryId }] = timed;
	const time = `${elapsedMs.toLocaleString("en-US")} ms`;
	const read = Date.parse(at || "");
	// The line is short: when it was read is what fits; the time is in the tooltip.
	const when = Number.isFinite(read) ? `Read ${agoText(nowMs, read)}` : "";
	return { text: when || `Query ${time}`, title: `The latest read by this sheet's formulas${Number.isFinite(read) ? `, at ${new Date(read).toLocaleString()},` : ""} took ${time}${pages > 1 ? ` in ${pages} reads` : ""}.${queryId ? ` Query ID ${queryId}.` : ""} Query history lists every one.` };
}

// autoRefreshText is what the refresh time adds while the table refreshes
// by itself: " · 12 queries an hour".
export function autoRefreshText(minutes) {
	if (!(minutes > 0)) return "";
	const perHour = 60 / minutes;
	return ` · ${perHour} ${perHour === 1 ? "query" : "queries"} an hour`;
}
