// "Show the SQL": a read-only view of the statement the server last ran for
// the active result, so people can verify a number or reproduce it elsewhere.
// The browser never sends SQL; this only displays what the server reports.
import { elements } from "./elements.js";
import { setUnavailable } from "./availability.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { formatBytes } from "./large-export-client.js";
import { scopedFetch } from "./connection-scope.js";
import { isBlankSheetSource } from "./blank-sheet-model.js";
import { activeConnectedTable } from "./workbook-access.js";
import { describeRead } from "./run-history.js";

// queryInfo describes the result on screen: a group, a pivot's detail query,
// or the current page of rows.
export function queryInfo(result) {
	if (!result) return { sql: "", note: "Nothing has been queried yet." };
	if (!result.sql) {
		return { sql: "", note: "This result was not produced by a SQL query (demo data or a cached answer).", queryId: "" };
	}
	return {
		sql: result.sql,
		queryId: result.queryId || "",
		elapsedMs: Number.isFinite(result.elapsedMs) ? result.elapsedMs : null,
		warehouse: result.warehouse || "",
		note: "",
	};
}

// queryHistoryLink is the address of a query in Snowsight's query history, for
// an account named org-account or locator.region; empty when it cannot be built.
export function queryHistoryLink(account, queryId) {
	if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(queryId || "")) return "";
	const name = String(account || "").trim();
	let path = "";
	if (/^[A-Za-z0-9_]+-[A-Za-z0-9_-]+$/.test(name)) {
		const split = name.indexOf("-");
		path = `${name.slice(0, split)}/${name.slice(split + 1)}`;
	} else if (/^[A-Za-z0-9_]+\.[A-Za-z0-9_.-]+$/.test(name)) {
		const split = name.indexOf(".");
		path = `${name.slice(split + 1)}/${name.slice(0, split)}`;
	}
	return path ? `https://app.snowflake.com/${path}/#/compute/history/queries/${queryId}/detail` : "";
}

// formulaReadsInfo is what SQL says of a blank sheet: its figures come from
// formulas, whose questions are answered with a query ID and no statement
// text, so the IDs are listed rather than any SQL made up to look like theirs.
export function formulaReadsInfo(runs, describe) {
	const reads = (runs || []).filter((run) => run.kind === "question");
	if (!reads.length) return { sql: "", note: "This sheet's formulas have read nothing from Snowflake yet." };
	const lines = reads.slice(0, 20).map((run) => `${describe(run)}\n    ${run.failed ? "Failed" : run.queryId ? `Query ID ${run.queryId}` : run.cached ? "Answered from an earlier read" : "No query ID"}`);
	return {
		sql: "",
		queryId: reads.find((run) => run.queryId && !run.queryId.includes(","))?.queryId || "",
		elapsedMs: null,
		note: `This sheet's figures are worked out by formulas. Gridline has no statement text for them; each query ID finds its statement in Snowflake's query history. Latest first:\n\n${lines.join("\n")}${reads.length > lines.length ? `\n\nQuery history lists the other ${reads.length - lines.length}.` : ""}`,
	};
}

export function activeResult() {
	return state.pivotResult?.leaf || state.page;
}

export function describeQuery(info, stats = null) {
	const parts = [];
	if (info.queryId) parts.push(`Query ID ${info.queryId}`);
	if (info.elapsedMs !== null && info.elapsedMs !== undefined) parts.push(`${info.elapsedMs.toLocaleString("en-US")} ms`);
	if (stats && Number.isFinite(stats.bytesScanned)) parts.push(`${formatBytes(stats.bytesScanned)} scanned`);
	if (info.warehouse) parts.push(info.warehouse);
	return parts.join(" · ");
}

// shownInfo is what the dialog says of the sheet on screen.
function shownInfo() {
	if (!isBlankSheetSource(state.source)) return queryInfo(activeResult());
	return formulaReadsInfo(state.runHistory.get(activeConnectedTable()?.id), describeRead);
}

function renderQueryDialog() {
	const info = shownInfo();
	elements.sqlText.textContent = info.sql || info.note;
	elements.sqlText.classList.toggle("empty", !info.sql);
	elements.sqlMeta.textContent = describeQuery(info);
	setUnavailable(elements.sqlCopy, info.sql ? "" : "No SQL ran for this view");
	elements.sqlCopyStatus.textContent = "";
	showHistoryLink(info);
	showScannedBytes(info);
	return info;
}

// showScannedBytes adds how much data the query read, once Snowflake's history
// has it; a live connection only, and silently nothing when it is not there.
async function showScannedBytes(info) {
	if (!info.queryId || !state.source) return;
	try {
		const response = await scopedFetch(`/api/v1/query-stats?${new URLSearchParams({ source: state.source, queryId: info.queryId })}`);
		if (!response.ok) return;
		const stats = await response.json();
		if (queryInfo(activeResult()).queryId === info.queryId) elements.sqlMeta.textContent = describeQuery(info, stats);
	} catch {
		// The size is a convenience; the dialog works without it.
	}
}

// showHistoryLink offers the query in Snowflake's history when a live connection
// names its account; it needs one small request, so it fills in after the dialog opens.
async function showHistoryLink(info) {
	elements.sqlHistoryLink.hidden = true;
	if (!info.queryId) return;
	try {
		const payload = await (await fetch("/api/v1/connection")).json();
		const connection = payload.connection || payload;
		const link = connection.state === "connected" ? queryHistoryLink(connection.account, info.queryId) : "";
		if (link && shownInfo().queryId === info.queryId) {
			elements.sqlHistoryLink.href = link;
			elements.sqlHistoryLink.hidden = false;
		}
	} catch {
		// Without the account there is simply no link.
	}
}

export function registerQueryInfoEvents() {
	elements.sqlButton.addEventListener("click", () => {
		renderQueryDialog();
		elements.sqlDialog.showModal();
	});
	// Query details under Query time opens the same dialog, with the query's ID.
	elements.queryId?.addEventListener?.("click", () => elements.sqlButton.click());
	elements.sqlClose.addEventListener("click", () => elements.sqlDialog.close());
	elements.sqlCopy.addEventListener("click", async () => {
		const info = queryInfo(activeResult());
		if (!info.sql) return;
		try {
			await navigator.clipboard.writeText(info.sql);
			elements.sqlCopyStatus.textContent = "Copied";
		} catch {
			// Clipboard access can be refused; select the text so Ctrl+C works.
			const range = document.createRange();
			range.selectNodeContents(elements.sqlText);
			const selection = getSelection();
			selection.removeAllRanges();
			selection.addRange(range);
			elements.sqlCopyStatus.textContent = "Press Ctrl+C to copy";
		}
	});
}
