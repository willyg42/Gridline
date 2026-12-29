// A large pivot is drawn as the sheet grid is: only the rows near the view are
// in the page, with a spacer above and below for the rest, and of a wide one
// only the columns near it (pivot-columns.js). Every row is still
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
import { columnsDrawnWhole, drawAcross, drawHeadings, headingCells, holdWideColumns, pivotColumnWindow, setWideWidths, wholeHeadings, widePivot } from "./pivot-columns.js";
import { drawnColumns, fitCutFigures, fitPivotEdges, pivotColumnsOf, recutPivot } from "./pivot-scroll.js";
import { asHeld, heldPivot } from "./pivot-steps.js";
import { state, virtualHeaderHeight, virtualRowHeight } from "./state.js";
import { gridScale } from "./zoom.js";

// Up to this many cells a pivot is drawn whole, in well under a tenth of a second.
export const cellsDrawnWhole = 2500;
// Up to this many cells every row is worked out as the pivot is shown; past it
// only a few are, spread over the pivot, so that the page never stops.
const cellsReadAhead = 10_000;
// Up to this many, the rest are worked out while the page is idle, so that
// selecting everything has little left to do; past it, only on asking.
const cellsReadIdle = 400_000;

// rowsToRead are the rows that stand for a large pivot when it is first shown:
// the first ones, some spread over the rest, and those after its own (totals).
export function rowsToRead(rows, count, columns, cells = cellsReadAhead) {
	const some = Math.max(4, Math.floor(cells / Math.max(1, columns)));
	if (count <= some) return Array.from({ length: count }, (_, index) => index);
	const first = Math.floor(some / 2);
	const step = Math.max(1, (rows - first) / (some - first));
	const picked = new Set(Array.from({ length: Math.min(first, rows) }, (_, index) => index));
	for (let at = first; at < rows; at += step) picked.add(Math.floor(at));
	for (let index = rows; index < count; index += 1) picked.add(index);
	return [...picked];
}

export const drawsWindow = (rows, columns) => rows * columns > cellsDrawnWhole;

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

// longestCells picks the cells to measure a wide pivot's columns by, a few
// whatever its size: in each column the longest text of each look, once for
// every text of the same shape (digits are all as wide). Each is { row, column,
// columns }, with the columns it stands for. Row labels are not alike by shape.
export function longestCells(lines, labels, lookOf = () => "") {
	const longest = new Map();
	lines.forEach((line, row) => {
		const look = lookOf(row);
		let byColumn = longest.get(look);
		if (!byColumn) longest.set(look, byColumn = []);
		line.forEach((cell, column) => {
			const known = (byColumn[column] ??= {});
			const length = cell.textContent.length;
			const so = known[cell.className];
			if (!so) known[cell.className] = { length, row, cell };
			else if (length > so.length) Object.assign(so, { length, row, cell });
		});
	});
	const samples = new Map();
	for (const [look, byColumn] of longest) {
		byColumn.forEach((known, column) => {
			for (const { row, cell } of Object.values(known)) {
				const shape = column < labels ? `${column}|${row}` : cell.textContent.replace(/\d/g, "0");
				const key = [look, cell.className, cell.dataset?.ruleColumn || "", shape].join("\u001f");
				const sample = samples.get(key);
				if (sample) sample.columns.push(column);
				else samples.set(key, { row, column, columns: [column] });
			}
		});
	}
	return [...samples.values()];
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

// drawnIn are a drawn row's cells that are in the page.
const drawnIn = (row) => row.pivotCells.filter(Boolean);

// showPivotWindow puts a large pivot in the grid. `plan` is its rows, drawn by
// drawRow (or, for some of its value cells, drawCells); `tail` are the rows
// after them (Other, the grand total), already drawn; `labels` is how many
// columns are row labels, `band` the line of headings above; `settings` is what
// the values depend on besides the result.
export function showPivotWindow({ plan, drawRow, drawCells, tail, columns, labels = 1, band = null, settings }) {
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
	const all = count * columns <= (kept.complete ? cellsReadIdle : cellsReadAhead);
	const lines = all ? Array.from({ length: count }, (_, index) => lineAt(index)) : lazyLines(count, lineAt);
	shown = {
		plan, drawRow, drawCells, tail, tailLines, columns, labels, count, lines, passing,
		wide: columns > columnsDrawnWhole ? holdWideColumns({ row: headingRows()[0], labels, band, redraw: () => drawPivotWindow() }) : null,
		headings: headingRows().length || 1,
		// The line of column labels above the values' names, when there is one.
		bandHeight: elements.head.querySelector(`.${bandClass}`)?.offsetHeight || 0,
		// The rows that stand for the pivot where every one is counted or
		// measured: all of them, or some until the rest have been worked out.
		read: rowsToRead(plan.length, count, columns, all ? Infinity : cellsReadAhead),
		complete: all,
		lookOf: (index) => (index < plan.length ? rowAt(index).className : tail[index - plan.length].className),
		// The classes counted so far, for the rows read later.
		counted: new Map(),
		drawn: new Map(),
		decorate: [],
		above: spacer(columns),
		below: spacer(columns),
	};
	elements.body.replaceChildren(shown.above, shown.below);
	if (!all) readWhenIdle(shown);
	return shown;
}

// asShown runs what works out rows of the pivot in the grid, which may be one
// kept in view while another builds, with that one's settings.
function asShown(work) {
	const held = heldPivot();
	return held ? asHeld(held, work) : work();
}

// readWhenIdle works out the rows left, as many as are kept, while the page is
// idle; then the pivot is measured and counted by them all.
function readWhenIdle(pivot, from = 0) {
	const end = Math.min(pivot.count, Math.floor(cellsReadIdle / pivot.columns));
	globalThis.requestIdleCallback?.((time) => {
		// Another pivot is shown, or none: its rows are not needed.
		if (shown !== pivot || (!state.pivotResult && !heldPivot())) return;
		const until = performance.now() + Math.max(8, Math.min(30, time.timeRemaining()));
		let index = from;
		asShown(() => {
			while (index < end && performance.now() < until) {
				const line = pivot.lines[index];
				noteLonger(pivot, line);
				for (const names of pivot.counted.values()) countIn(line, names);
				index += 1;
			}
		});
		if (index < end) readWhenIdle(pivot, index);
		else asShown(() => allRead(pivot, end));
	}, { timeout: 1000 });
}

function allRead(pivot, end) {
	pivot.read = [...new Set([...Array.from({ length: end }, (_, index) => index), ...pivot.read])];
	pivot.complete = end === pivot.count;
	kept.complete = pivot.complete;
	if (pivot.longer) {
		pivot.longer = false;
		fitPivotWindow(true);
		fitPivotEdges();
	}
	pivot.onRead?.();
}

// noteLonger notes that a row has a longer text than its column was measured by.
function noteLonger(pivot, cells) {
	if (pivot.longer || !kept.longest) return;
	pivot.longer = cells.some((cell, column) => cell.textContent.length > kept.longest[column]);
}

// everyPivotRow gives `visit` each row of a large pivot in turn, a slice of
// them at a time so the page never stops, and then calls `done`. It ends
// quietly once another pivot is shown. The rows of a very large one are not kept.
export function everyPivotRow(pivot, visit, done) {
	const keeps = pivot.count * pivot.columns <= cellsReadIdle;
	let index = 0;
	const slice = () => {
		if (shown !== pivot || (!state.pivotResult && !heldPivot())) return;
		const until = performance.now() + 30;
		asShown(() => {
			while (index < pivot.count && performance.now() < until) {
				visit(keeps ? pivot.lines[index] : pivot.passing(index));
				index += 1;
			}
			if (index >= pivot.count) done();
		});
		if (index < pivot.count) setTimeout(slice, 0);
	};
	setTimeout(slice, 0);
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

// buildRow draws one row for the page, as it is numbered and marked there:
// every cell of it, or those of a wide pivot's window of columns.
function buildRow(pivot, index, across = null) {
	const tail = index - pivot.plan.length;
	const { labels } = pivot;
	const row = tail >= 0 ? pivot.tail[tail] : across ? pivot.drawRow(pivot.plan[index], across.start - labels, across.end - labels) : pivot.drawRow(pivot.plan[index]);
	const place = pivot.headings + index + 1;
	row.pivotRow = index;
	row.setAttribute("aria-rowindex", String(place));
	if (row.children[0]?.classList.contains("row-number")) row.children[0].textContent = place.toLocaleString("en-US");
	if (!across) row.pivotCells = tail >= 0 ? pivot.tailLines[tail] : withoutNumber(row);
	else {
		const cells = [...row.children].slice(1);
		row.pivotCells = cells.slice(0, labels);
		if (tail < 0) cells.slice(labels).forEach((cell, at) => { row.pivotCells[across.start + at] = cell; });
		row.children[0].setAttribute("aria-colindex", "1");
		row.pivotCells.forEach(placeCell);
		row.drawnAcross = null;
		drawAcross(row, labels + 1, across, (start, end) => (tail >= 0 ? tailCells(pivot, row, tail, start, end) : row.pivotCells.slice(start, end)));
	}
	const drawn = drawnIn(row);
	mark(pivot, drawn);
	if (!pivot.complete) noteLonger(pivot, row.pivotCells);
	return row;
}

const placeCell = (cell, column) => cell.setAttribute("aria-colindex", String(column + 2));

function mark(pivot, cells) {
	for (const finish of pivot.decorate) finish(cells);
}

// tailCells are some cells of a row after the pivot's own, which are drawn once.
function tailCells(pivot, row, tail, start, end) {
	const cells = pivot.tailLines[tail].slice(start, end);
	cells.forEach((cell, at) => {
		placeCell(cell, start + at);
		row.pivotCells[start + at] = cell;
	});
	return cells;
}

// moveRowAcross has a drawn row show another window of columns.
function moveRowAcross(pivot, index, row, across) {
	const was = row.drawnAcross;
	drawAcross(row, pivot.labels + 1, across, (start, end) => {
		const tail = index - pivot.plan.length;
		const cells = tail >= 0 ? tailCells(pivot, row, tail, start, end) : pivot.drawCells(pivot.plan[index], start - pivot.labels, end - pivot.labels);
		cells.forEach((cell, at) => {
			placeCell(cell, start + at);
			row.pivotCells[start + at] = cell;
		});
		mark(pivot, cells);
		return cells;
	});
	if (!pivot.complete) noteLonger(pivot, row.pivotCells);
	for (let column = was.start; column < was.end; column += 1) if (column < across.start || column >= across.end) delete row.pivotCells[column];
}

// decoratePivotRows has `finish` finish each row's cells (its note corners, its
// colour rules): those drawn now and those a scroll draws later. `icons` says
// it may put an icon beside a value that has a colour rule.
export function decoratePivotRows(finish, { icons = false } = {}) {
	const pivot = windowedPivot();
	if (!pivot) return;
	pivot.decorate.push(finish);
	pivot.icons ||= icons;
	for (const row of pivot.drawn.values()) finish(drawnIn(row));
}

// fitPivotWindow holds each column at the width its widest value needs, which
// the rows in view alone would not show: the columns would change width as the
// pivot scrolls. `again` measures even when the widths are known.
export function fitPivotWindow(again = false) {
	const pivot = windowedPivot();
	const headings = headingCells();
	if (!pivot || !headings.length) return;
	if (again || !kept.widths) kept.longest = longestTexts(pivot);
	if (pivot.wide) {
		if (again || !kept.widths) Object.assign(kept, measureWide(pivot, headings));
		pivot.wide.gutter = kept.gutter;
		pivot.wide.fitted = headings.slice(1).map((cell, index) => ({ key: String(index), width: kept.widths[index], label: index < pivot.labels }));
		setWideWidths(pivot.wide, pivot.wide.fitted);
		return;
	}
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

// longestTexts is how long the longest text read of each column is.
function longestTexts(pivot) {
	const longest = [];
	for (const index of pivot.read) pivot.lines[index].forEach((cell, column) => { longest[column] = Math.max(longest[column] ?? 0, cell.textContent.length); });
	return longest;
}

// growColumns widens the columns that a row just drawn has a wider value for
// than those read: the page has made room for it, which the heading now holds.
function growColumns(pivot) {
	pivot.longer = false;
	const drawn = [...pivot.drawn.values()];
	const headings = headingCells();
	const scale = gridScale();
	showCutRule("");
	showFrozenRules("");
	let grown = false;
	kept.longest.forEach((length, column) => {
		const longest = Math.max(0, ...drawn.map((row) => row.pivotCells[column]?.textContent.length || 0));
		if (longest <= length) return;
		kept.longest[column] = longest;
		const width = headings[column + 1].getBoundingClientRect().width / scale;
		if (width <= kept.widths[column] + 0.5) return;
		kept.widths[column] = width;
		grown = true;
	});
	if (grown) fitPivotWindow();
	fitPivotEdges();
}

// measureWide works out a wide pivot's column widths from a few cells of each
// look, measured in a table of their own out of sight: laying out whole rows of
// every column takes seconds.
function measureWide(pivot, headings) {
	const scale = gridScale();
	const table = document.createElement("table");
	table.className = "data-grid";
	table.setAttribute("aria-hidden", "true");
	table.style.cssText = "position: fixed; top: 0; left: 0; visibility: hidden;";
	const measured = [];
	// Each look has a table section of its own, so its cells do not share columns.
	const line = (section, look, items) => {
		const holder = table.cloneNode(false);
		const part = document.createElement(section);
		const row = document.createElement("tr");
		row.className = look;
		row.append(...items.map(({ cell }) => cell));
		part.append(row);
		holder.append(part);
		measured.push(...items);
		return holder;
	};
	const plain = (cell) => {
		const copy = cell.cloneNode(true);
		copy.removeAttribute("id");
		copy.style.minWidth = "";
		return copy;
	};
	const shapes = new Map();
	headings.forEach((heading, index) => {
		const key = index <= pivot.labels ? String(index) : `${heading.className}|${heading.innerHTML.replace(/\d/g, "0")}`;
		if (shapes.has(key)) shapes.get(key).columns.push(index - 1);
		else shapes.set(key, { cell: plain(heading), columns: [index - 1] });
	});
	for (const { cell } of shapes.values()) withWidestDigits(cell);
	const looks = new Map();
	for (const { row, column, columns } of longestCells(pivot.read.map((index) => pivot.lines[index]), pivot.labels, (at) => pivot.lookOf(pivot.read[at]))) {
		const index = pivot.read[row];
		const tail = index - pivot.plan.length;
		const cell = tail >= 0 ? plain(pivot.tailLines[tail][column])
			: column < pivot.labels ? withoutNumber(pivot.drawRow(pivot.plan[index], 0, 0))[column]
				: pivot.drawCells(pivot.plan[index], column - pivot.labels, column - pivot.labels + 1)[0];
		mark(pivot, tail >= 0 ? [] : [cell]);
		// Another cell this one stands for may have an icon where it has none.
		if (pivot.icons && cell.dataset.ruleColumn) cell.classList.add("cf-icon-cell");
		const look = pivot.lookOf(index);
		if (!looks.has(look)) looks.set(look, []);
		looks.get(look).push({ cell, columns });
	}
	// A name in the line above needs the room of its group's columns.
	const { groups } = pivot.wide;
	const names = groups.map(({ cell, start }) => {
		const copy = plain(cell);
		copy.colSpan = 1;
		return { cell: withWidestDigits(copy), group: { start, count: cell.colSpan }, columns: [] };
	});
	const holder = document.createElement("div");
	holder.append(line("thead", "", [...shapes.values()]), ...(names.length ? [line("thead", bandClass, names)] : []), ...[...looks].map(([look, items]) => line("tbody", look, items)));
	elements.grid.append(holder);
	const widths = headings.slice(1).map(() => 0);
	let gutter = 0;
	const needed = [];
	for (const { cell, columns, group } of measured) {
		const width = cell.getBoundingClientRect().width / scale;
		for (const column of columns) {
			if (column < 0) gutter = width;
			else widths[column] = Math.max(widths[column], width);
		}
		if (group) needed.push({ ...group, width });
	}
	holder.remove();
	for (const { start, count, width } of needed) {
		const short = width - widths.slice(start, start + count).reduce((sum, each) => sum + each, 0);
		if (short > 0) for (let column = start; column < start + count; column += 1) widths[column] += short / count;
	}
	return { widths, gutter };
}

// withWidestDigits writes a heading's digits as noughts, among the widest, so
// one of many days stands for them all.
function withWidestDigits(node) {
	for (const child of node.childNodes) {
		if (child.nodeType === 3) child.data = child.data.replace(/\d/g, "0");
		else withWidestDigits(child);
	}
	return node;
}

const gridView = (pivot) => ({ rowHeight: virtualRowHeight, headerHeight: virtualHeaderHeight + pivot.bandHeight, scrollTop: elements.grid.scrollTop, viewportHeight: elements.grid.clientHeight });

// columnsNear is the window of a wide pivot's columns at a scroll position.
const columnsNear = (pivot, scrollLeft) => pivotColumnWindow(drawnColumns(), { scrollLeft: scrollLeft ?? elements.grid.scrollLeft, viewportWidth: elements.grid.clientWidth, starts: pivot.wide.starts });

let onDrawn = () => {};
// whenPivotRowsDraw is told after rows are drawn, to mark the selection on them.
export function whenPivotRowsDraw(listener) {
	onDrawn = listener;
}

const sameSpan = (left, right) => Boolean(left && right && left.start === right.start && left.end === right.end);

// drawPivotWindow draws the rows and columns near the view, keeping those
// already there.
export function drawPivotWindow({ scrollTop, scrollLeft } = {}) {
	// Rows of a pivot kept in view while another builds are drawn as that one's.
	const held = heldPivot();
	if (held) return asHeld(held, () => drawPivotWindow({ scrollTop, scrollLeft }));
	const pivot = windowedPivot();
	if (!pivot) return;
	const view = gridView(pivot);
	const across = pivot.wide ? columnsNear(pivot, scrollLeft) : null;
	const next = pivotRowWindow({ ...view, scrollTop: scrollTop ?? view.scrollTop, rows: pivot.count, columns: across ? pivot.labels + across.end - across.start : pivot.columns });
	const moved = Boolean(across) && !(sameSpan(pivot.across, across) && pivot.across.left === across.left && pivot.across.right === across.right);
	if (sameSpan(pivot.window, next) && !moved) return;
	pivot.window = next;
	for (const [index, row] of pivot.drawn) {
		if (index >= next.start && index < next.end) continue;
		// A button scrolled away gives the keyboard back to the grid.
		if (row.contains(document.activeElement)) elements.grid.focus({ preventScroll: true });
		row.remove();
		pivot.drawn.delete(index);
	}
	if (moved) {
		pivot.across = across;
		drawHeadings(pivot.wide, across);
		for (const [index, row] of pivot.drawn) moveRowAcross(pivot, index, row, across);
		for (const space of [pivot.above, pivot.below]) space.children[0].colSpan = pivot.labels + across.end - across.start + 3;
	}
	let before = pivot.below;
	for (let index = next.end - 1; index >= next.start; index -= 1) {
		const row = pivot.drawn.get(index) || buildRow(pivot, index, across);
		if (row.nextSibling !== before || row.parentElement !== elements.body) before.before(row);
		pivot.drawn.set(index, row);
		before = row;
	}
	pivot.above.children[0].style.height = `${next.topSpacer}px`;
	pivot.below.children[0].style.height = `${next.bottomSpacer}px`;
	if (pivot.longer && kept.widths) growColumns(pivot);
	// The rule for the column the right edge cuts goes by its place in the row.
	else if (moved) recutPivot();
	else fitCutFigures();
	labelGridRoles();
	onDrawn();
}

// pivotRowAt finds a row of a large pivot by the field items it is for, without
// working out the rows that show values; `other` looks at the few that show
// none, the groups' Other rows and the rows after them (Other, the grand total). -1 when there is none.
export function pivotRowAt(byPath, other) {
	const { plan, count } = windowedPivot();
	const found = plan.findIndex((entry, index) => (entry.values && !entry.node.other ? byPath(entry.node.path) : other(index)));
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
	return drawn?.pivotCells[column] || null;
};

// groupsInPlan are the groups of rows a large pivot can close or open, drawn or
// not: { group, shut, row } each, where row is the one its button is on.
export function groupsInPlan(plan, collapsed) {
	return plan.flatMap((entry, row) => entry.labels.filter((label) => label.toggle).map(({ toggle }) => ({ group: toggle, shut: collapsed.has(toggle.key), row })));
}

// pivotHeadingsForPrint is every heading of the pivot, for the same page.
export const pivotHeadingsForPrint = wholeHeadings;

// pivotRowsForPrint is every row of the pivot, for a printed page: those
// drawn, or a large pivot's drawn for it.
export function pivotRowsForPrint() {
	const pivot = windowedPivot();
	if (!pivot) return [...elements.body.children].map((row) => row.cloneNode(true));
	return Array.from({ length: pivot.count }, (_, index) => {
		const tail = index - pivot.plan.length;
		if (tail < 0 || !pivot.wide) return buildRow(pivot, index).cloneNode(true);
		// Drawn once, with only the columns in view in it.
		mark(pivot, pivot.tailLines[tail]);
		const row = pivot.tail[tail].cloneNode(false);
		row.append(pivot.tail[tail].children[0].cloneNode(true), ...pivot.tailLines[tail].map((cell) => cell.cloneNode(true)));
		row.children[0].textContent = (pivot.headings + index + 1).toLocaleString("en-US");
		return row;
	});
}

// pivotCellsWith counts the cells of the pivot shown with any of the classes.
export function pivotCellsWith(...names) {
	const pivot = windowedPivot();
	if (!pivot) return elements.body.querySelectorAll(names.map((name) => `td.${name}`).join(", ")).length;
	pivot.counted.set(names.join(" "), names);
	return pivot.read.reduce((total, index) => total + countIn(pivot.lines[index], names), 0);
}

// countIn counts them in one row, once, and keeps it with the row: a collapse
// counts nothing again.
function countIn(line, names) {
	line.counted ??= {};
	return (line.counted[names.join(" ")] ??= line.reduce((total, cell) => total + (names.some((name) => cell.className.includes(name)) ? 1 : 0), 0));
}

export function registerPivotWindow() {
	elements.grid.addEventListener("scroll", () => drawPivotWindow(), { passive: true });
	if (typeof ResizeObserver === "function") new ResizeObserver(() => drawPivotWindow()).observe(elements.grid);
}
