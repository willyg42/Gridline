// "Export view": downloads what is on screen as a CSV file. Only the current,
// bounded view is exported (the loaded detail rows, the group table, or the
// pivot grid) — never the full source table.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { buildCsv, csvFileName, exportQualifier } from "./csv.js";

// collectView returns the headers and rows of whatever the grid is showing.
function collectView() {
	if (state.groupResult) {
		const { columns, rows } = state.groupResult;
		return { headers: columns.map((column) => column.label), rows: rows.map((row) => columns.map((column) => row[column.key] ?? "")) };
	}
	if (state.pivotResult) {
		// The pivot is laid out from several levels of totals, so export it as shown.
		return {
			headers: [...elements.head.querySelectorAll("th")].slice(1).map((cell) => cell.textContent),
			rows: [...elements.body.querySelectorAll("tr")].map((row) => [...row.querySelectorAll("td")].slice(1).map((cell) => cell.textContent ?? "")),
		};
	}
	const { columns, rows } = state.page;
	return {
		headers: columns.map((column) => (column.calculated ? column.label : column.key)),
		rows: rows.map((_, rowIndex) => columns.map((__, columnIndex) => actions.getCellValue(rowIndex, columnIndex) ?? "")),
	};
}

function exportCSV() {
	if (!state.page) return;
	const { headers, rows } = collectView();
	const link = document.createElement("a");
	link.href = URL.createObjectURL(new Blob([buildCsv(headers, rows)], { type: "text/csv" }));
	link.download = csvFileName(state.worksheetName);
	link.click();
	URL.revokeObjectURL(link.href);
	const qualifier = exportQualifier({ groupTruncated: state.groupResult?.truncated, pivotTruncated: state.pivotResult?.leaf?.truncated });
	actions.showToast(`${number.format(rows.length)} current-view rows exported${qualifier}`);
}

// exportDefinition is the structured query the server exports: the same
// definition the grid shows, without paging. Never SQL.
export function exportDefinition(snapshot, fileName, format = "csv") {
	const { pageSize, ...definition } = snapshot;
	void pageSize;
	return { ...definition, fileName, format };
}

// exportAll asks the server for a one-time download link and lets the browser
// stream the file to disk, so no rows pass through page memory.
async function exportAll() {
	if (!state.page || elements.exportAll.disabled) return;
	elements.exportAll.disabled = true;
	try {
		const response = await fetch("/api/v1/exports", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(exportDefinition(actions.createQuerySnapshot(), state.worksheetName, elements.exportFormat.value)),
		});
		const body = await response.json().catch(() => ({}));
		if (!response.ok) {
			actions.showToast(body.error || "The export could not be started");
			return;
		}
		const link = document.createElement("a");
		link.href = `/api/v1/exports/${encodeURIComponent(body.id)}/download`;
		link.download = body.fileName || "export.csv";
		document.body.append(link);
		link.click();
		link.remove();
		actions.showToast(`Export started: every matching row, up to ${number.format(body.rowLimit)}, downloads as ${body.fileName}`);
	} catch {
		actions.showToast("The export could not be started");
	} finally {
		setTimeout(() => { elements.exportAll.disabled = false; }, 1500);
	}
}

export function registerExportEvents() {
	elements.export.addEventListener("click", exportCSV);
	elements.exportAll.addEventListener("click", exportAll);
}
