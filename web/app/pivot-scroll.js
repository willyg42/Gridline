// Scrolling a pivot sideways lands on whole columns, as the table grid does
// past its frozen ones: a pivot's first label column is always fixed. The
// pivot is drawn whole and sizes its own columns, so their widths are read
// from its headings. A column cut by the right edge draws its values in the
// part that shows.
import { cutColumnAtRight, revealingScrollLeft, snappedScrollLeft } from "./column-layout.js";
import { showCutRule } from "./cut-column.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { gridScale } from "./zoom.js";

const pivotShown = () => Boolean(state.pivotResult) && !elements.pivotBanner.hidden;

// pivotColumnsOf reads a pivot's columns from its heading cells: the row
// numbers' width (gutter), then each column's width and whether it is fixed.
// Measured on screen, so divided by the zoom (scale) for the grid's own pixels.
export function pivotColumnsOf(headings, scale = 1) {
	const width = (cell) => cell.getBoundingClientRect().width / scale;
	const numbers = headings.find((cell) => cell.classList.contains("row-number"));
	const columns = headings.filter((cell) => cell !== numbers).map((cell, index) => ({ key: String(index), width: width(cell), pinned: cell.classList.contains("pivot-row-label") }));
	return { gutter: numbers ? width(numbers) : 0, columns };
}

const drawnColumns = () => pivotColumnsOf([...(elements.head.querySelector("tr")?.children || [])], gridScale());

// spareWidth is the space needed past the last column for the grid to stop,
// all the way right, at the start of a column rather than part-way across it.
export function spareWidth({ gutter, columns }, viewportWidth) {
	const past = gutter + columns.reduce((total, column) => total + column.width, 0) - viewportWidth;
	return past > 0 ? Math.max(0, snappedScrollLeft(columns, past, Infinity, "up") - past) : 0;
}

// pivotCutRule pads the values of the column cut by the right edge, holding
// its width, which would otherwise grow with them. The cells' own padding
// gives way, so a short value (-2.3% U) is whole in a narrow part.
export function pivotCutRule({ gutter, columns }, { scrollLeft, viewportWidth }) {
	const cut = cutColumnAtRight(columns, { scrollLeft, viewportWidth, gutter });
	if (!cut) return "";
	const nth = cut.index + 2;
	const width = `${columns[cut.index].width.toFixed(2)}px`;
	return `.summary-view #dataGrid thead th:nth-child(${nth}) { width: ${width}; min-width: ${width}; max-width: ${width}; }
.summary-view #dataGrid tbody td:nth-child(${nth}):is(.pivot-value, .pivot-field-label) { max-width: ${width}; padding: 0 ${Math.round(cut.hidden) + 1}px 0 1px; }`;
}

const grid = () => elements.grid;

function showCut(drawn = drawnColumns()) {
	showCutRule(pivotCutRule(drawn, { scrollLeft: grid().scrollLeft, viewportWidth: grid().clientWidth }));
}

// fitPivotEdges runs once a pivot is drawn or its room changes.
export function fitPivotEdges() {
	if (!state.pivotResult || !grid()?.style?.setProperty || !elements.head?.querySelector) return;
	// Measured without the last cut's rule, which holds a column's width.
	showCutRule("");
	const drawn = drawnColumns();
	grid().style.setProperty("--pivot-spare", `${Math.ceil(spareWidth(drawn, grid().clientWidth))}px`);
	// The width in view, which the message of an empty pivot keeps to.
	grid().style.setProperty("--pivot-room", `${grid().clientWidth}px`);
	showCut(drawn);
}

// revealPivotColumn scrolls across until a column is wholly in view past the
// fixed labels. The label column itself is always in view.
export function revealPivotColumn(index) {
	const { gutter, columns } = drawnColumns();
	const scrollLeft = grid().scrollLeft;
	const next = revealingScrollLeft(columns, index, { scrollLeft, viewportWidth: grid().clientWidth, gutter, maxScroll: grid().scrollWidth - grid().clientWidth });
	if (Math.abs(next - scrollLeft) >= 1) grid().scrollLeft = next;
}

// A sideways scroll by hand settles on a column's start too.
let snapTimer = 0;
let lastScrollLeft = 0;
let frame = 0;

function onScroll() {
	if (!pivotShown() || grid().scrollLeft === lastScrollLeft) return;
	lastScrollLeft = grid().scrollLeft;
	frame ||= requestAnimationFrame(() => {
		frame = 0;
		if (pivotShown()) showCut();
	});
	clearTimeout(snapTimer);
	snapTimer = setTimeout(() => {
		if (!pivotShown()) return;
		const next = snappedScrollLeft(drawnColumns().columns, grid().scrollLeft, grid().scrollWidth - grid().clientWidth);
		if (Math.abs(next - grid().scrollLeft) >= 1) grid().scrollLeft = next;
	}, 150);
}

export function registerPivotScroll() {
	grid().addEventListener("scroll", onScroll, { passive: true });
	if (typeof ResizeObserver !== "function") return;
	// A docked panel opening or closing changes the room the pivot has.
	let width = 0;
	new ResizeObserver(() => {
		if (grid().clientWidth === width) return;
		width = grid().clientWidth;
		requestAnimationFrame(fitPivotEdges);
	}).observe(grid());
}
