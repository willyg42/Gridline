// What assistive technology is told about the grid. The grid is drawn as an
// HTML table for layout, but announced as a spreadsheet grid: the scrolling
// container is the grid, the table itself is only presentation, and every row
// and cell carries its role. Keyboard focus stays on the container while the
// active cell is named by aria-activedescendant, so a screen reader follows
// the selection even as the virtual rows are replaced while scrolling.
import { elements } from "./elements.js";
import { cellRole } from "./grid-a11y-model.js";
import { bandClass } from "./pivot-band.js";

export const activeCellId = "gridActiveCell";

const presentational = (element) => {
	element.setAttribute("role", "presentation");
	element.setAttribute("aria-hidden", "true");
};

// labelGridRoles gives every row and cell of the drawn table its role. It runs
// after each redraw, of the detail rows or a pivot.
export function labelGridRoles() {
	const table = elements.dataGrid;
	if (typeof table?.querySelectorAll !== "function") return;
	for (const row of table.querySelectorAll("tr")) {
		if (row.classList.contains("virtual-spacer") || row.classList.contains("virtual-loading-row") || row.classList.contains(bandClass)) {
			presentational(row);
			continue;
		}
		row.setAttribute("role", "row");
		const inHeader = row.parentElement?.tagName === "THEAD";
		for (const cell of row.children) {
			const role = cellRole({ tag: cell.tagName.toLowerCase(), inHeader, classes: [...cell.classList] });
			if (role === "presentation") presentational(cell);
			else cell.setAttribute("role", role);
			if (role === "gridcell" && !cell.hasAttribute("aria-selected")) cell.setAttribute("aria-selected", "false");
		}
	}
}

// registerGridReveal scrolls the workspace, which scrolls in a short window,
// so the grid is in view whenever the keyboard is on it. A pointer is where
// the grid already shows, so a click never moves the page.
export function registerGridReveal() {
	const grid = elements.grid;
	const reveal = () => grid.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	grid.addEventListener("focus", () => { if (grid.matches(":focus-visible")) reveal(); });
	grid.addEventListener("keydown", (event) => { if (!["Control", "Shift", "Alt", "Meta"].includes(event.key)) reveal(); });
}

// nameGrid names the grid after its table, so arriving at it says what it shows.
export function nameGrid(name) {
	elements.grid?.setAttribute?.("aria-label", name || "Data grid");
}

// describeGrid sets the grid's size. rows is null when the result's size is
// not known, which is said as -1.
export function describeGrid({ rows, columns, readOnly = false }) {
	const grid = elements.grid;
	if (!grid?.setAttribute) return;
	grid.setAttribute("aria-rowcount", rows === null ? "-1" : String(rows + 1));
	grid.setAttribute("aria-colcount", String(columns));
	grid.setAttribute("aria-readonly", String(readOnly));
}

// pointAtActiveCell names the active cell, or nothing when it is not drawn.
export function pointAtActiveCell(cell) {
	const grid = elements.grid;
	if (!grid?.setAttribute) return;
	const previous = typeof document.getElementById === "function" ? document.getElementById(activeCellId) : null;
	if (previous && previous !== cell) previous.removeAttribute("id");
	if (cell) {
		cell.id = activeCellId;
		grid.setAttribute("aria-activedescendant", activeCellId);
	} else grid.removeAttribute?.("aria-activedescendant");
}
