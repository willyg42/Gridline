// "Show the SQL": a read-only view of the statement the server last ran for
// the active result, so people can verify a number or reproduce it elsewhere.
// The browser never sends SQL; this only displays what the server reports.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";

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

export function activeResult() {
	return state.groupResult || state.pivotResult?.leaf || state.page;
}

export function describeQuery(info) {
	const parts = [];
	if (info.queryId) parts.push(`Query ID ${info.queryId}`);
	if (info.elapsedMs !== null && info.elapsedMs !== undefined) parts.push(`${info.elapsedMs.toLocaleString("en-US")} ms`);
	if (info.warehouse) parts.push(info.warehouse);
	return parts.join(" · ");
}

function renderQueryDialog() {
	const info = queryInfo(activeResult());
	elements.sqlText.textContent = info.sql || info.note;
	elements.sqlText.classList.toggle("empty", !info.sql);
	elements.sqlMeta.textContent = describeQuery(info);
	elements.sqlCopy.disabled = !info.sql;
	elements.sqlCopyStatus.textContent = "";
	return info;
}

export function registerQueryInfoEvents() {
	elements.sqlButton.addEventListener("click", () => {
		renderQueryDialog();
		elements.sqlDialog.showModal();
	});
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
