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

export function exportCSV() {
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

export function registerExportEvents() {
	elements.export.addEventListener("click", exportCSV);
}
