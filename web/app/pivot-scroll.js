// Scrolling a pivot sideways lands on whole columns, as the table grid does
// past its frozen ones: a pivot's row labels, or the first of them, are fixed
// (pivot-frozen.js). The pivot sizes its own columns, so their widths are read
// from its headings, or are known for a wide one, whose columns out of view are
// not in the page (pivot-columns.js). A column cut by the right edge
// draws its values in the part that shows.
import { cutColumnAtRight, revealingScrollLeft, snappedScrollLeft } from "./column-layout.js";
import { showCutRule } from "./cut-column.js";
import { fitPivotFigures } from "./number-fit.js";
import { elements } from "./elements.js";
import { columnPlace, headingCells, setWideWidths, widePivot } from "./pivot-columns.js";
import { frozenRules, showFrozenRules, tailWidths, withFrozenLabels } from "./pivot-frozen.js";
import { heldPivot } from "./pivot-steps.js";
import { state } from "./state.js";
import { gridScale } from "./zoom.js";

// Drawn, though it may be the old one kept while a new one is built.
const pivotDrawn = () => Boolean(state.pivotResult || heldPivot());
const pivotShown = () => pivotDrawn() && !elements.pivotBanner.hidden;

// pivotColumnsOf reads a pivot's columns from its heading cells: the row
// numbers' width (gutter), then each column's width and whether it is a row
// label.
// Measured on screen, so divided by the zoom (scale) for the grid's own pixels.
export function pivotColumnsOf(headings, scale = 1) {
	const width = (cell) => cell.getBoundingClientRect().width / scale;
	const numbers = headings.find((cell) => cell.classList.contains("row-number"));
	const columns = headings.filter((cell) => cell !== numbers).map((cell, index) => ({ key: String(index), width: width(cell), label: cell.classList.contains("pivot-row-label") || cell.classList.contains("pivot-field-label") }));
	return { gutter: numbers ? width(numbers) : 0, columns };
}

export const drawnColumns = () => withFrozenLabels(widePivot() || pivotColumnsOf(headingCells(), gridScale()), grid().clientWidth);

// pivotCutRule pads the values of the column cut by the right edge, holding
// its width, which would otherwise grow with them. The cells' own padding
// gives way, so a short value (-2.3% U) is whole in a narrow part.
export function pivotCutRule({ gutter, columns }, { scrollLeft, viewportWidth, placeOf = (index) => index + 2 }) {
	const cut = cutColumnAtRight(columns, { scrollLeft, viewportWidth, gutter });
	// Less than a pixel or so is rounding, not a cut.
	if (!cut || cut.hidden < 1.5) return "";
	const nth = placeOf(cut.index);
	const width = `${columns[cut.index].width.toFixed(2)}px`;
	return `.summary-view #dataGrid thead tr:not(.pivot-band) th:nth-child(${nth}) { width: ${width}; min-width: ${width}; max-width: ${width}; }
.summary-view #dataGrid tbody td:nth-child(${nth}):is(.pivot-value, .pivot-field-label) { max-width: ${width}; }
.summary-view #dataGrid tbody td:nth-child(${nth}):is(.pivot-value, .pivot-field-label):not(.runs-past-edge) { padding: 0 ${Math.round(cut.hidden) + 1}px 0 1px; }`;
}

const grid = () => elements.grid;

// Where the grid was scrolled when the cut column's rule was last worked out:
// a rebuild replaces the columns and puts the scroll back, which may report no
// scroll of its own, so the rule is checked against this, not the last event.
let cutAt = null;

function showCut(drawn = drawnColumns()) {
	cutAt = grid().scrollLeft;
	const view = { scrollLeft: grid().scrollLeft, viewportWidth: grid().clientWidth };
	showCutRule(pivotCutRule(drawn, { ...view, placeOf: columnPlace }));
	cutFigures = pivotCutFigures(drawn, { ...view, placeOf: columnPlace });
	fitCutFigures();
}

// pivotCutFigures is where the values of that column are and how much of it is
// in view for them, by the padding the rule gives.
export function pivotCutFigures({ gutter, columns }, { scrollLeft, viewportWidth, placeOf = (index) => index + 2 }) {
	const cut = cutColumnAtRight(columns, { scrollLeft, viewportWidth, gutter });
	if (!cut || cut.hidden < 1.5) return {};
	return { place: placeOf(cut.index) - 1, room: columns[cut.index].width - Math.round(cut.hidden) - 3 };
}

// fitCutFigures lets the values run off the edge when they have no room there,
// for the rows drawn now: again once a scroll has drawn others.
let cutFigures = {};
export const fitCutFigures = () => fitPivotFigures(elements.body?.children || [], cutFigures);

// recutPivot works it out for a wide pivot whose columns drawn have changed.
export const recutPivot = () => showCut();

// recut works the rule out again when the grid is not where it was then. A
// scroll there and back within one frame (a refit, then the active cell
// brought into view) reports no scroll event, so it is not left to onScroll.
function recut() {
	if (cutAt !== grid().scrollLeft) showCut();
}

// fitPivotEdges runs once a pivot is drawn or its room changes.
export function fitPivotEdges() {
	if (!pivotDrawn() || !grid()?.style?.setProperty || !elements.head?.querySelector) return;
	// Measured without the last rules, which hold columns' widths. The columns
	// are narrower meanwhile, and a grid scrolled to its end would be moved.
	const { scrollLeft } = grid();
	showCutRule("");
	showFrozenRules("");
	// A wide pivot's widths are its own to set, not a rule by place.
	const wide = widePivot();
	let drawn = wide ? withFrozenLabels({ gutter: wide.gutter, columns: wide.fitted }, grid().clientWidth) : drawnColumns();
	const tail = tailWidths(drawn, grid().clientWidth);
	showFrozenRules(frozenRules(drawn, wide ? [] : tail));
	if (wide) {
		const wider = new Map(tail.map(({ index, width }) => [index, width]));
		setWideWidths(wide, wide.fitted.map((column, index) => (wider.has(index) ? { ...column, width: wider.get(index) } : column)));
		wide.redraw();
	}
	if (grid().scrollLeft !== scrollLeft) grid().scrollLeft = scrollLeft;
	drawn = drawnColumns();
	const frozen = drawn.columns.filter((column) => column.pinned).reduce((total, column) => total + column.width, drawn.gutter);
	grid().style.setProperty("--pivot-frozen", `${Math.round(frozen)}px`);
	// The width in view, which the message of an empty pivot keeps to.
	grid().style.setProperty("--pivot-room", `${grid().clientWidth}px`);
	showCut(drawn);
}

// pivotColumnShown is how much of a column is in view past the fixed labels,
// from 0 to 1; a fixed label is always in view.
export function pivotColumnShown(index) {
	const { gutter, columns } = drawnColumns();
	return columnShown({ gutter, columns }, index, { scrollLeft: grid().scrollLeft, viewportWidth: grid().clientWidth });
}

export function columnShown({ gutter, columns }, index, { scrollLeft, viewportWidth }) {
	const column = columns[index];
	if (!column) return 0;
	if (column.pinned) return 1;
	const frozen = gutter + columns.reduce((total, each) => total + (each.pinned ? each.width : 0), 0);
	const left = frozen - scrollLeft + columns.slice(0, index).reduce((total, each) => total + (each.pinned ? 0 : each.width), 0);
	const seen = Math.min(left + column.width, viewportWidth) - Math.max(left, frozen);
	return Math.max(0, Math.min(1, seen / Math.max(1, column.width)));
}

// revealPivotColumn scrolls across until a column is wholly in view past the
// fixed labels. The label column itself is always in view.
export function revealPivotColumn(index) {
	const { gutter, columns } = drawnColumns();
	const scrollLeft = grid().scrollLeft;
	const next = revealingScrollLeft(columns, index, { scrollLeft, viewportWidth: grid().clientWidth, gutter, maxScroll: grid().scrollWidth - grid().clientWidth });
	if (Math.abs(next - scrollLeft) >= 1) grid().scrollLeft = next;
	recut();
}

// settlePivotScroll moves the view to a column's start, so none is cut at the
// frozen edge.
export function settlePivotScroll() {
	const next = snappedScrollLeft(drawnColumns().columns, grid().scrollLeft, grid().scrollWidth - grid().clientWidth);
	if (Math.abs(next - grid().scrollLeft) >= 1) grid().scrollLeft = next;
	recut();
}

// A sideways scroll by hand settles on a column's start too.
let snapTimer = 0;
let frame = 0;

function onScroll() {
	if (!pivotShown() || grid().scrollLeft === cutAt) return;
	frame ||= requestAnimationFrame(() => {
		frame = 0;
		if (pivotShown()) showCut();
	});
	clearTimeout(snapTimer);
	snapTimer = setTimeout(() => {
		if (pivotShown()) settlePivotScroll();
	}, 150);
}

// whenPivotRoomChanges is told once the pivot is fitted to a grid of another
// size: a docked panel or the charts beside it opened or closed.
let onRoomChanged = () => {};
export function whenPivotRoomChanges(listener) {
	onRoomChanged = listener;
}

export function registerPivotScroll() {
	grid().addEventListener("scroll", onScroll, { passive: true });
	if (typeof ResizeObserver !== "function") return;
	// A docked panel opening or closing changes the room the pivot has, and so
	// does the banner above it going from two lines to one.
	let width = 0;
	let height = 0;
	new ResizeObserver(() => {
		if (grid().clientWidth === width && grid().clientHeight === height) return;
		width = grid().clientWidth;
		height = grid().clientHeight;
		requestAnimationFrame(() => {
			fitPivotEdges();
			if (state.pivotResult && pivotShown()) onRoomChanged();
		});
	}).observe(grid());
}
