// The columns of a wide pivot (a year of days across). Like its rows
// (pivot-window.js), only those near the view are in the page: the row labels
// are always drawn, and a spacer at each side of the others holds the room of
// the rest, so the pivot scrolls as far as if every column were there. Every
// heading is kept, drawn or not, for what reads them: copying, files, printing
// and going to a column by name.
import { headingRows } from "./pivot-band.js";
import { elements } from "./elements.js";

// Up to this many columns are drawn whole.
export const columnsDrawnWhole = 40;
// How far past the view columns are drawn, so a scroll finds them there.
const overscan = 320;

// pivotColumnWindow is the columns after the labels to draw at a scroll
// position ({ start, end }), and the widths of the ones left out before and
// after them. `starts` are the columns a heading band's groups start at: a
// group is drawn whole, as its name needs the room of all its columns.
export function pivotColumnWindow({ gutter = 0, columns }, { scrollLeft, viewportWidth, starts = null }) {
	const labels = columns.findIndex((column) => !column.label);
	if (labels < 0) return { start: columns.length, end: columns.length, left: 0, right: 0 };
	const pinned = columns.reduce((sum, column) => sum + (column.pinned ? column.width : 0), gutter);
	const total = columns.reduce((sum, column) => sum + (column.pinned ? 0 : column.width), 0);
	const room = Math.max(1, viewportWidth - pinned);
	// Past the end, as after columns went, the last ones are drawn.
	const from = Math.min(scrollLeft, Math.max(0, total - room));
	const offsets = [];
	let offset = 0;
	for (const column of columns) {
		offsets.push(offset);
		if (!column.pinned) offset += column.width;
	}
	offsets.push(offset);
	let start = labels;
	while (start < columns.length - 1 && offsets[start + 1] <= from - overscan) start += 1;
	let end = start + 1;
	while (end < columns.length && offsets[end] < from + room + overscan) end += 1;
	if (starts) {
		start = starts.findLast((at) => at <= start) ?? labels;
		end = starts.find((at) => at >= end) ?? columns.length;
	}
	return { start, end, left: offsets[start] - offsets[labels], right: offset - offsets[end] };
}

// The wide pivot's headings and columns, or null when all are in the page.
let wide = null;

// widePivot is the wide pivot in the grid, or null.
export const widePivot = () => (wide && wide.row.parentElement === elements.head ? wide : null);

// headingCells are the pivot's headings, the row numbers' first, drawn or not.
export const headingCells = () => widePivot()?.cells || [...(headingRows()[0]?.children || [])];

// holdWideColumns is told of a wide pivot as it is put in the grid: its heading
// row, how many of its columns are row labels, the band above them
// ({ row, cells }) if it has one, and how to draw it again once its columns'
// widths change.
export function holdWideColumns({ row, labels, band, redraw = () => {} }) {
	const cells = [...row.children];
	cells.forEach((cell, index) => cell.setAttribute("aria-colindex", String(index + 1)));
	let at = labels;
	const groups = (band?.cells || []).map((cell) => {
		const start = at;
		at += cell.colSpan;
		return { cell, start };
	});
	// Only the labels' headings until a window is drawn: laying out thousands
	// takes long.
	row.replaceChildren(...cells.slice(0, labels + 1));
	band?.row.replaceChildren(...[...band.row.children].slice(0, labels + 1));
	wide = { row, cells, labels, band: band?.row || null, groups, starts: groups.length ? groups.map(({ start }) => start) : null, gutter: 0, fitted: [], columns: [], window: null, redraw };
	return wide;
}

// columnPlace is a column's place among the cells drawn in a row, as a style
// rule's nth-child counts them: after the row number and, past the labels, the
// spacer before the columns.
export function columnPlace(index) {
	const held = widePivot();
	return held?.window && index >= held.labels ? index - held.window.start + held.labels + 3 : index + 2;
}

function spacer(tag) {
	const cell = document.createElement(tag);
	cell.className = "virtual-column-spacer";
	cell.setAttribute("aria-hidden", "true");
	return cell;
}

const sized = (cell, width) => {
	// The space is always there, so a column's place does not depend on it.
	cell.style.display = width > 0 ? "" : "none";
	for (const side of ["width", "minWidth", "maxWidth"]) cell.style[side] = `${width}px`;
};

// drawAcross puts the cells of one window in a row in place of those of the
// window it had, leaving the ones in both where they are. `fixed` is how many
// cells come first (the row number and labels); cellsIn gives the cells for a
// range of columns. The spacers of a heading row have the widths; a body row's
// follow them.
export function drawAcross(row, fixed, window, cellsIn, tag = "td") {
	row.spacers ??= [spacer(tag), spacer(tag)];
	const [left, right] = row.spacers;
	if (!row.drawnAcross) {
		row.replaceChildren(...[...row.children].slice(0, fixed), left, ...cellsIn(window.start, window.end), right);
	} else {
		const { start, end } = row.drawnAcross;
		const kept = window.start < end && window.end > start;
		for (let gone = (kept ? Math.max(0, window.start - start) : end - start); gone > 0; gone -= 1) left.nextSibling.remove();
		if (!kept) left.after(...cellsIn(window.start, window.end));
		else {
			for (let gone = end - window.end; gone > 0; gone -= 1) right.previousSibling.remove();
			if (window.start < start) left.after(...cellsIn(window.start, start));
			if (window.end > end) right.before(...cellsIn(end, window.end));
		}
	}
	row.drawnAcross = { start: window.start, end: window.end };
	if (tag === "th") {
		sized(left, window.left);
		sized(right, window.right);
	} else {
		left.style.display = window.left > 0 ? "" : "none";
		right.style.display = window.right > 0 ? "" : "none";
	}
}

// drawHeadings draws the headings of a window's columns.
export function drawHeadings(held, window) {
	held.window = window;
	const fixed = held.labels + 1;
	drawAcross(held.row, fixed, window, (start, end) => held.cells.slice(start + 1, end + 1), "th");
	if (!held.band) return;
	const group = (at) => { const index = held.starts.findIndex((start) => start >= at); return index < 0 ? held.groups.length : index; };
	drawAcross(held.band, fixed, { ...window, start: group(window.start), end: group(window.end) }, (start, end) => held.groups.slice(start, end).map(({ cell }) => cell), "th");
}

// setWideWidths gives each column its width, held by its heading.
export function setWideWidths(held, columns) {
	columns.forEach((column, index) => {
		if (held.columns[index]?.width !== column.width) held.cells[index + 1].style.minWidth = `${column.width}px`;
	});
	held.columns = columns;
}

// wholeHeadings are copies of the heading rows with every column, for a
// printed page.
export function wholeHeadings() {
	const held = widePivot();
	if (!held) return [...elements.head.children].map((row) => row.cloneNode(true));
	const copyOf = (row, cells) => {
		const copy = row.cloneNode(false);
		copy.append(...cells.map((cell) => cell.cloneNode(true)));
		return copy;
	};
	return [
		...(held.band ? [copyOf(held.band, [...[...held.band.children].slice(0, held.labels + 1), ...held.groups.map(({ cell }) => cell)])] : []),
		copyOf(held.row, held.cells),
	];
}
