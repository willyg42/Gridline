// Draws a pivot result: row labels with collapse toggles and drill buttons,
// one column per column value and measure, row and column totals, and a grand
// total row. Double-clicking a cell shows the rows behind it.
import { buildPivotMatrix } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { measureFormat, nextHeaderRule, pivotBannerText, pivotRowHeading } from "./pivot-draft.js";

// sortPivotRows ranks the pivot's rows by one value's totals, cycling largest
// first, smallest first, and off, and asks Snowflake for the new order.
export function sortPivotRows(measureIndex) {
	if (measureIndex < 0) return;
	state.pivot = { ...state.pivot, rowRule: nextHeaderRule(state.pivot.rowRule, measureIndex) };
	state.pivotResult = null;
	actions.persistWorkbook();
	actions.loadPivot();
}

// drillThroughPivot opens the rows behind a pivot cell (a path of row and column values) in a new worksheet.
export function drillThroughPivot(path) {
	actions.drillThroughPath(path || [], { truncated: state.pivotResult?.leaf?.truncated });
}

export function renderPivotGrid() {
	const matrix = buildPivotMatrix(state.pivotResult, state.pivot);
	const measureMetadata = new Map(state.pivotResult.leaf.columns.map((column) => [column.key, column]));
	const rowFieldLabel = pivotRowHeading(matrix.rowFields, state.availableColumns);
	// Rows only: the totals are the values, so the per-column block is skipped.
	// Columns only: one row of totals, so the separate grand total row is skipped.
	const rowsOnly = !matrix.columnFields.length;
	const columnsOnly = !matrix.rowFields.length;
	const valueColumns = rowsOnly ? [] : matrix.columns;
	const header = document.createElement("tr");
	const corner = document.createElement("th");
	corner.className = "row-number";
	corner.textContent = "#";
	const rowHeader = document.createElement("th");
	rowHeader.className = "pivot-row-label";
	rowHeader.textContent = rowFieldLabel;
	header.append(corner, rowHeader);
	for (const column of valueColumns) {
		for (const measure of matrix.measures) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("th");
			cell.textContent = `${column.label} · ${measureMetadata.get(key)?.label || key}`;
			header.append(cell);
		}
	}
	for (const measure of matrix.measures) {
		const key = matrix.aggregateKey(measure);
		const cell = document.createElement("th");
		cell.className = "pivot-total-cell sortable";
		const measureIndex = state.pivot.measures.indexOf(measure);
		const ranked = state.pivot.rowRule?.measureIndex === measureIndex ? state.pivot.rowRule.direction : "";
		cell.textContent = `${rowsOnly ? "" : "Total · "}${measureMetadata.get(key)?.label || key}${ranked === "desc" ? " ↓" : ranked === "asc" ? " ↑" : ""}`;
		cell.title = "Sort rows by this total";
		cell.addEventListener("click", () => sortPivotRows(measureIndex));
		header.append(cell);
	}
	elements.head.replaceChildren(header);
	const fragment = document.createDocumentFragment();
	let visibleIndex = 0;
	const appendRows = (nodes) => {
		for (const node of nodes) {
			const row = document.createElement("tr");
			if (node.children.length) row.className = "pivot-parent-row";
			const numberCell = document.createElement("td");
			numberCell.className = "row-number";
			numberCell.textContent = number.format(++visibleIndex);
			const labelCell = document.createElement("td");
			labelCell.className = "pivot-row-label";
			const label = document.createElement("div");
			label.className = "pivot-label";
			label.style.paddingLeft = `${node.level * 18}px`;
			if (node.children.length) {
				const toggle = document.createElement("button");
				toggle.type = "button";
				toggle.textContent = state.pivotCollapsed.has(node.key) ? "▶" : "▼";
				toggle.setAttribute("aria-label", `${state.pivotCollapsed.has(node.key) ? "Expand" : "Collapse"} ${node.label}`);
				toggle.addEventListener("click", () => {
					if (state.pivotCollapsed.has(node.key)) state.pivotCollapsed.delete(node.key);
					else state.pivotCollapsed.add(node.key);
					renderPivotGrid();
				});
				label.append(toggle);
			} else label.append(document.createElement("span"));
			const text = document.createElement("span");
			text.textContent = node.label;
			label.append(text);
			const drill = document.createElement("button");
			drill.type = "button";
			drill.className = "pivot-drill";
			drill.textContent = "↗";
			drill.setAttribute("aria-label", `Show underlying rows for ${node.label}`);
			drill.addEventListener("click", () => drillThroughPivot(node.path));
			label.append(drill);
			labelCell.append(label);
			row.append(numberCell, labelCell);
			for (const column of valueColumns) {
				const source = node.leaf ? matrix.cells.get(`${node.key}\u001f${column.key}`) : matrix.parentCells.get(`${node.key}\u001f${column.key}`);
				for (const measure of matrix.measures) {
					const key = matrix.aggregateKey(measure);
					const cell = document.createElement("td");
					cell.className = "pivot-value";
					const value = source?.[key];
					if (value === undefined || value === null) cell.textContent = "—";
					else actions.setCellContent(cell, value, measureMetadata.get(key)?.type || "number", "", measureFormat(measure));
					if (source && node.leaf) {
						cell.title = "Double-click to show underlying rows";
						cell.addEventListener("dblclick", () => drillThroughPivot([...node.path, ...column.path]));
					}
					row.append(cell);
				}
			}
			const total = node.leaf ? matrix.rowTotals.get(node.key) : matrix.parentTotals.get(node.key);
			for (const measure of matrix.measures) {
				const key = matrix.aggregateKey(measure);
				const cell = document.createElement("td");
				cell.className = "pivot-value pivot-total-cell";
				const value = total?.[key];
				if (value === undefined || value === null) cell.textContent = "—";
				else actions.setCellContent(cell, value, measureMetadata.get(key)?.type || "number", "", measureFormat(measure));
				if (total && node.leaf) cell.addEventListener("dblclick", () => drillThroughPivot(node.path));
				row.append(cell);
			}
			fragment.append(row);
			if (node.children.length && !state.pivotCollapsed.has(node.key)) appendRows(node.children);
		}
	};
	appendRows(matrix.rows);
	if (columnsOnly) return finishPivotGrid(fragment, header, visibleIndex, matrix);
	const totalRow = document.createElement("tr");
	totalRow.className = "pivot-total-row";
	const totalNumber = document.createElement("td");
	totalNumber.className = "row-number";
	const totalLabel = document.createElement("td");
	totalLabel.className = "pivot-row-label";
	totalLabel.textContent = "Grand total";
	totalRow.append(totalNumber, totalLabel);
	for (const column of valueColumns) {
		const total = matrix.columnTotals.get(column.key);
		for (const measure of matrix.measures) {
			const key = matrix.aggregateKey(measure);
			const cell = document.createElement("td");
			cell.className = "pivot-value";
			actions.setCellContent(cell, total?.[key], measureMetadata.get(key)?.type || "number", "", measureFormat(measure));
			cell.addEventListener("dblclick", () => drillThroughPivot(column.path));
			totalRow.append(cell);
		}
	}
	for (const measure of matrix.measures) {
		const key = matrix.aggregateKey(measure);
		const cell = document.createElement("td");
		cell.className = "pivot-value pivot-total-cell";
		actions.setCellContent(cell, matrix.grandTotal[key], measureMetadata.get(key)?.type || "number", "", measureFormat(measure));
		cell.addEventListener("dblclick", () => drillThroughPivot([]));
		totalRow.append(cell);
	}
	fragment.append(totalRow);
	finishPivotGrid(fragment, header, visibleIndex + 1, matrix);
}

function finishPivotGrid(fragment, header, bodyRows, matrix) {
	elements.body.replaceChildren(fragment);
	elements.dataGrid.setAttribute("aria-rowcount", String(bodyRows + 1));
	elements.dataGrid.setAttribute("aria-colcount", String(header.children.length));
	elements.pivotBanner.hidden = false;
	elements.pivotBannerText.textContent = pivotBannerText({ rowFields: matrix.rowFields, columnFields: matrix.columnFields, pivot: state.pivot, result: state.pivotResult, empty: !matrix.rows.length }, state.availableColumns, (value) => number.format(value));
	elements.pivotButton.classList.add("active");
}

