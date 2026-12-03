// Draws a grouping's result as an outline grid: one row per group, nested by
// level, with collapse toggles and a button to see the rows behind a group.
import { buildGroupedNodes } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { number } from "./format.js";
import { groupBannerText, groupHeaderText } from "./group-draft.js";

// drillThroughGroup opens a group's underlying rows in a new worksheet.
function drillThroughGroup(node) {
	if (!node?.path?.length) return;
	actions.drillThroughPath(node.path, { truncated: state.groupResult?.truncated });
}

export function renderGroupedGrid() {
	const result = state.groupResult;
	const measureColumns = result.columns.slice(result.dimensions.length);
	elements.dataGrid.setAttribute("aria-rowcount", String(result.rows.length + 1));
	elements.dataGrid.setAttribute("aria-colcount", String(measureColumns.length + 2));
	const header = document.createElement("tr");
	const corner = document.createElement("th");
	corner.className = "row-number";
	corner.textContent = "#";
	const groupHeader = document.createElement("th");
	groupHeader.className = "group-label-cell";
	groupHeader.textContent = groupHeaderText(result, state.availableColumns);
	header.append(corner, groupHeader);
	measureColumns.forEach((column) => {
		const cell = document.createElement("th");
		cell.textContent = column.label;
		cell.style.width = `${column.width || 150}px`;
		header.append(cell);
	});
	elements.head.replaceChildren(header);
	const fragment = document.createDocumentFragment();
	const nodes = buildGroupedNodes(result.rows, result.dimensions, result.measures, { allowParentSummaries: !result.truncated });
	let visibleIndex = 0;
	const appendNodes = (items, level) => {
		for (const node of items) {
			const row = document.createElement("tr");
			row.className = `group-level-${Math.min(level, 2)}`;
			const numberCell = document.createElement("td");
			numberCell.className = "row-number";
			numberCell.textContent = number.format(++visibleIndex);
			const labelCell = document.createElement("td");
			labelCell.className = "group-label-cell";
			const label = document.createElement("div");
			label.className = "group-label";
			label.style.paddingLeft = `${level * 18}px`;
			if (node.children.length) {
				const toggle = document.createElement("button");
				toggle.type = "button";
				toggle.textContent = state.groupCollapsed.has(node.key) ? "▶" : "▼";
				toggle.setAttribute("aria-label", `${state.groupCollapsed.has(node.key) ? "Expand" : "Collapse"} ${node.label}`);
				toggle.addEventListener("click", () => {
					if (state.groupCollapsed.has(node.key)) state.groupCollapsed.delete(node.key);
					else state.groupCollapsed.add(node.key);
					renderGroupedGrid();
				});
				label.append(toggle);
			} else {
				const spacer = document.createElement("span");
				spacer.className = "leaf-spacer";
				label.append(spacer);
			}
			const text = document.createElement("span");
			text.textContent = node.label;
			label.append(text);
			const drill = document.createElement("button");
			drill.type = "button";
			drill.className = "group-drill-button";
			drill.textContent = "↗";
			drill.title = `Show underlying rows for ${node.label}`;
			drill.setAttribute("aria-label", `Show underlying rows for ${node.label}`);
			drill.addEventListener("click", (event) => {
				event.stopPropagation();
				drillThroughGroup(node);
			});
			label.append(drill);
			labelCell.append(label);
			labelCell.title = "Double-click to show underlying rows in a new worksheet";
			labelCell.addEventListener("dblclick", (event) => {
				if (!event.target.closest("button")) drillThroughGroup(node);
			});
			row.append(numberCell, labelCell);
			measureColumns.forEach((column, index) => {
				const cell = document.createElement("td");
				const value = node.values[column.key];
				if (value === undefined || value === null) {
					cell.textContent = "—";
					cell.className = "group-value-muted";
				} else actions.setCellContent(cell, value, column.type, column.format);
				cell.dataset.measure = String(index);
				row.append(cell);
			});
			fragment.append(row);
			if (node.children.length && !state.groupCollapsed.has(node.key)) appendNodes(node.children, level + 1);
		}
	};
	appendNodes(nodes, 0);
	elements.body.replaceChildren(fragment);
	elements.groupBanner.hidden = false;
	elements.groupBannerText.textContent = groupBannerText(result, state.availableColumns);
	elements.groupButton.classList.add("active");
}
