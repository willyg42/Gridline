// A large pivot is drawn as the sheet grid is: only the rows near the view are
// in the page, with a spacer above and below for the rest. Every row is still
// here as light cells (light-cell.js), which the selection, copying, the
// status bar, formulas, files and the banner read, so they cover the whole
// pivot. A small pivot is drawn whole and none of this applies: windowedPivot()
// is null.
import { calculateVirtualWindow } from "./globals.js";
import { showCutRule } from "./cut-column.js";
import { elements } from "./elements.js";
import { labelGridRoles } from "./grid-a11y.js";
import { lightly } from "./light-cell.js";
import { bandClass, headingRows } from "./pivot-band.js";
import { showFrozenRules } from "./pivot-frozen.js";
import { pivotColumnsOf } from "./pivot-scroll.js";
import { asHeld, heldPivot } from "./pivot-steps.js";
import { state, virtualHeaderHeight, virtualRowHeight } from "./state.js";
import { gridScale } from "./zoom.js";

// Up to this many cells a pivot is drawn whole, in well under a tenth of a second.
export const cellsDrawnWhole = 2500;
const rowsDrawnWhole = 60;
// Past this many cells rows are worked out as they are asked for, not all at once.
const cellsReadAhead = 200_000;
// Up to this many, the rest are worked out while the page is idle, so that
// selecting everything has little left to do; past it, only on asking.
const cellsReadIdle = 400_000;

export const drawsWindow = (rows, columns) => rows > rowsDrawnWhole && rows * columns > cellsDrawnWhole;

// pivotRowWindow is the rows to draw at a scroll position: those in view and
// some either side, so a scroll finds them there; fewer for a very wide pivot.
export function pivotRowWindow({ rows, columns, rowHeight, headerHeight, scrollTop, viewportHeight }) {
	const overscan = Math.max(4, Math.min(12, Math.floor(1000 / Math.max(1, columns))));
	return calculateVirtualWindow({ rowCount: rows, rowHeight, headerHeight, scrollTop: Math.min(scrollTop, Math.max(0, headerHeight + (rows * rowHeight) - viewportHeight)), viewportHeight, overscan });
}

// revealingScrollTop is the scroll position that brings a row wholly into view
// below the headings, moving as little as it can.
export function revealingScrollTop(row, { rowHeight, headerHeight, scrollTop, viewportHeight }) {
	const top = row * rowHeight;
	if (top < scrollTop) return top;
	return Math.max(scrollTop, Math.min(top, headerHeight + top + rowHeight - viewportHeight));
}

// widestRows picks the rows to measure the columns by: in each column, the
// longest text of each look (a subtotal is bold, a partial period tagged).
export function widestRows(lines, lookOf = () => "") {
	const widest = new Map();
	lines.forEach((line, row) => {
		const look = lookOf(row);
		line.forEach((cell, column) => {
			const key = `${column}|${look}|${cell.className}`;
			const length = cell.textContent.length;
			if (length > (widest.get(key)?.length ?? -1)) widest.set(key, { length, row });
		});
	});
	return [...new Set([...widest.values()].map(({ row }) => row))].sort((left, right) => left - right);
}

let shown = null;
// The light rows, kept while the pivot and its settings are the same, so
// collapsing a group or coming back to the sheet does not work them out again.
let kept = { result: null, key: "", rows: new Map(), widths: null };

// pivotRowsKept says the light rows were worked out for this result and
// these settings, so drawing it again works out none of them.
export const pivotRowsKept = (settings) => kept.result === state.pivotResult && kept.key === keyFor(settings) && kept.columns === state.availableColumns && kept.rows.size > 0;
// A change of row height changes the text's size with it, and so the widths.
const keyFor = (settings) => `${settings}|${virtualRowHeight}`;

// windowedPivot is the pivot drawn by its rows near the view, or null when the
// grid holds a pivot drawn whole, a sheet's rows or a message.
export function windowedPivot() {
	if (shown && shown.below.parentElement !== elements.body) shown = null;
	return shown;
}

function spacer(columns) {
	const row = document.createElement("tr");
	row.className = "virtual-spacer";
	const cell = document.createElement("td");
	cell.colSpan = columns + 1;
	row.append(cell);
	return row;
}

const withoutNumber = (row) => [...row.children].filter((cell) => !cell.classList.contains("row-number"));

// cellsOfDrawn is the same for a row in the grid, whose cells do not change
// while it is there: marking a wide selection asks for each of them.
const drawnCells = new WeakMap();
function cellsOfDrawn(row) {
	let cells = drawnCells.get(row);
	if (!cells || cells.at(-1) !== row.children[row.children.length - 1]) drawnCells.set(row, cells = withoutNumber(row));
	return cells;
}

// showPivotWindow puts a large pivot in the grid. `plan` is its rows, drawn by
// drawRow; `tail` are the rows after them (Other, the grand total), already
// drawn; `settings` is what the values depend on besides the result.
export function showPivotWindow({ plan, drawRow, tail, columns, settings }) {
	if (!pivotRowsKept(settings)) kept = { result: state.pivotResult, key: keyFor(settings), columns: state.availableColumns, rows: new Map(), widths: null };
	const { rows: remembered } = kept;
	const tailLines = tail.map(withoutNumber);
	const rowAt = (index) => {
		const entry = plan[index];
		// With the labels it carries: in a tabular pivot the first row of a group
		// has the group's, whichever row a sort puts first.
		const id = `${entry.kind}${entry.values ? "+" : "-"}${entry.labels.length > 1 ? entry.labels.map((label) => `${label.text}${label.toggle ? "\u001e" : "\u001f"}`).join("") : ""}${entry.node.key}`;
		let row = remembered.get(id);
		if (!row) {
			row = lightly(() => drawRow(entry));
			row.cells = withoutNumber(row);
			remembered.set(id, row);
		}
		return row;
	};
	const count = plan.length + tail.length;
	// A row read once and not kept, for a pass over a very large pivot.
	const passing = (index) => (index < plan.length ? (lines.known?.(index) || lightly(() => withoutNumber(drawRow(plan[index])))) : tailLines[index - plan.length]);
	const lineAt = (index) => (index < plan.length ? rowAt(index).cells : tailLines[index - plan.length]);
	const all = count * columns <= cellsReadAhead;
	const lines = all ? Array.from({ length: count }, (_, index) => lineAt(index)) : lazyLines(count, lineAt);
	shown = {
		plan, drawRow, tail, columns, count, lines, passing,
		headings: headingRows().length || 1,
		// The line of column labels above the values' names, when there is one.
		bandHeight: elements.head.querySelector(`.${bandClass}`)?.offsetHeight || 0,
		// The rows that stand for the pivot where every one is counted or
		// measured: all of them, or a very large pivot's first and its totals.
		read: Array.from({ length: count }, (_, index) => index).filter((index) => all || index < 200 || index >= plan.length),
		lookOf: (index) => (index < plan.length ? rowAt(index).className : tail[index - plan.length].className),
		drawn: new Map(),
		decorate: [],
		above: spacer(columns),
		below: spacer(columns),
	};
	elements.body.replaceChildren(shown.above, shown.below);
	if (!all && count * columns <= cellsReadIdle) readWhenIdle(shown);
	return shown;
}

function readWhenIdle(pivot, from = 0) {
	globalThis.requestIdleCallback?.((time) => {
		// Another pivot is shown, or none: its rows are not needed.
		if (shown !== pivot) return;
		let index = from;
		while (index < pivot.count && time.timeRemaining() > 2) {
			for (const end = Math.min(pivot.count, index + 10); index < end; index += 1) void pivot.lines[index];
		}
		if (index < pivot.count) readWhenIdle(pivot, index);
	});
}

// lazyLines reads as an array of rows, each worked out when first asked for.
function lazyLines(count, lineAt) {
	const memo = new Array(count);
	return new Proxy(memo, {
		has: (target, key) => (typeof key === "string" && /^\d+$/.test(key) ? Number(key) < count : key in target),
		get(target, key) {
			if (typeof key === "string" && /^\d+$/.test(key) && Number(key) < count) return (target[key] ??= lineAt(Number(key)));
			if (key === "known") return (index) => target[index];
			return target[key];
		},
	});
}

// buildRow draws one row for the page, as it is numbered and marked there.
function buildRow(pivot, index) {
	const row = index < pivot.plan.length ? pivot.drawRow(pivot.plan[index]) : pivot.tail[index - pivot.plan.length];
	const place = pivot.headings + index + 1;
	row.pivotRow = index;
	row.setAttribute("aria-rowindex", String(place));
	if (row.children[0]?.classList.contains("row-number")) row.children[0].textContent = place.toLocaleString("en-US");
	const cells = withoutNumber(row);
	for (const mark of pivot.decorate) mark(cells);
	return row;
}

// decoratePivotRows has `mark` finish each row's cells (its note corners, its
// colour rules): those drawn now and those a scroll draws later.
export function decoratePivotRows(mark) {
	const pivot = windowedPivot();
	if (!pivot) return;
	pivot.decorate.push(mark);
	for (const row of pivot.drawn.values()) mark(withoutNumber(row));
}

// fitPivotWindow holds each column at the width its widest value needs, which
// the rows in view alone would not show: the columns would change width as the
// pivot scrolls. `again` measures even when the widths are known.
export function fitPivotWindow(again = false) {
	const pivot = windowedPivot();
	const headings = [...(headingRows()[0]?.children || [])];
	if (!pivot || !headings.length) return;
	if (again || !kept.widths) {
		// Measured without the rules that hold the column the right edge cuts
		// and widen the last ones.
		showCutRule("");
		showFrozenRules("");
		for (const cell of headings) cell.style.minWidth = "";
		const rows = widestRows(pivot.read.map((index) => pivot.lines[index]), (at) => pivot.lookOf(pivot.read[at])).map((at) => {
			const index = pivot.read[at];
			return index < pivot.plan.length ? buildRow(pivot, index) : pivot.tail[index - pivot.plan.length].cloneNode(true);
		});
		pivot.below.before(...rows);
		kept.widths = pivotColumnsOf(headings, gridScale()).columns.map((column) => column.width);
		for (const row of rows) row.remove();
	}
	headings.slice(1).forEach((cell, index) => { cell.style.minWidth = `${kept.widths[index]}px`; });
}

const gridView = (pivot) => ({ rowHeight: virtualRowHeight, headerHeight: virtualHeaderHeight + pivot.bandHeight, scrollTop: elements.grid.scrollTop, viewportHeight: elements.grid.clientHeight });

let onDrawn = () => {};
// whenPivotRowsDraw is told after rows are drawn, to mark the selection on them.
export function whenPivotRowsDraw(listener) {
	onDrawn = listener;
}

// drawPivotWindow draws the rows near the view, keeping those already there.
export function drawPivotWindow({ scrollTop } = {}) {
	// Rows of a pivot kept in view while another builds are drawn as that one's.
	const held = heldPivot();
	if (held) return asHeld(held, () => drawPivotWindow({ scrollTop }));
	const pivot = windowedPivot();
	if (!pivot) return;
	const view = gridView(pivot);
	const next = pivotRowWindow({ ...view, scrollTop: scrollTop ?? view.scrollTop, rows: pivot.count, columns: pivot.columns });
	if (pivot.window && pivot.window.start === next.start && pivot.window.end === next.end) return;
	pivot.window = next;
	for (const [index, row] of pivot.drawn) {
		if (index >= next.start && index < next.end) continue;
		// A button scrolled away gives the keyboard back to the grid.
		if (row.contains(document.activeElement)) elements.grid.focus({ preventScroll: true });
		row.remove();
		pivot.drawn.delete(index);
	}
	let before = pivot.below;
	for (let index = next.end - 1; index >= next.start; index -= 1) {
		const row = pivot.drawn.get(index) || buildRow(pivot, index);
		if (row.nextSibling !== before || row.parentElement !== elements.body) before.before(row);
		pivot.drawn.set(index, row);
		before = row;
	}
	pivot.above.children[0].style.height = `${next.topSpacer}px`;
	pivot.below.children[0].style.height = `${next.bottomSpacer}px`;
	labelGridRoles();
	onDrawn();
}

// pivotRowAt finds a row of a large pivot by the field items it is for, without
// working out the rows that show values; `other` looks at the few that show
// none and the rows after them (Other, the grand total). -1 when there is none.
export function pivotRowAt(byPath, other) {
	const { plan, count } = windowedPivot();
	const found = plan.findIndex((entry, index) => (entry.values ? byPath(entry.node.path) : other(index)));
	if (found >= 0) return found;
	for (let index = plan.length; index < count; index += 1) if (other(index)) return index;
	return -1;
}

// revealPivotRow scrolls until a row is in view, and draws it there.
export function revealPivotRow(index) {
	const pivot = windowedPivot();
	if (!pivot) return;
	const top = revealingScrollTop(index, gridView(pivot));
	if (Math.abs(top - elements.grid.scrollTop) >= 1) elements.grid.scrollTop = top;
	drawPivotWindow();
}

// drawnPivotCell is the cell in the page at a place in the pivot, or null when
// it is not drawn.
export const drawnPivotCell = (row, column) => {
	const drawn = windowedPivot()?.drawn.get(row);
	return drawn ? cellsOfDrawn(drawn)[column] || null : null;
};

// groupsInPlan are the groups of rows a large pivot can close or open, drawn or
// not: { group, shut, row } each, where row is the one its button is on.
export function groupsInPlan(plan, collapsed) {
	return plan.flatMap((entry, row) => entry.labels.filter((label) => label.toggle).map(({ toggle }) => ({ group: toggle, shut: collapsed.has(toggle.key), row })));
}

// pivotRowsForPrint is every row of the pivot, for a printed page: those
// drawn, or a large pivot's drawn for it.
export function pivotRowsForPrint() {
	const pivot = windowedPivot();
	if (!pivot) return [...elements.body.children].map((row) => row.cloneNode(true));
	return Array.from({ length: pivot.count }, (_, index) => buildRow(pivot, index).cloneNode(true));
}

// pivotCellsWith counts the cells of the pivot shown with any of the classes.
export function pivotCellsWith(...names) {
	const pivot = windowedPivot();
	if (!pivot) return elements.body.querySelectorAll(names.map((name) => `td.${name}`).join(", ")).length;
	const key = names.join(" ");
	// Counted once for each row, and kept with it: a collapse counts nothing again.
	return pivot.read.reduce((total, index) => {
		const line = pivot.lines[index];
		line.counted ??= {};
		return total + (line.counted[key] ??= line.filter((cell) => names.some((name) => cell.className.includes(name))).length);
	}, 0);
}

export function registerPivotWindow() {
	elements.grid.addEventListener("scroll", () => drawPivotWindow(), { passive: true });
	if (typeof ResizeObserver === "function") new ResizeObserver(() => drawPivotWindow()).observe(elements.grid);
}
