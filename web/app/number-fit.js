// Numbers and dates that do not fit. A number is never drawn cut short:
// "$505,418,666…" for $505,418,666,789 reads as millions. As in a spreadsheet
// the cell shows ##### instead, with the whole value in its tooltip; its own
// text stays in the cell, for screen readers and copies. Text may be cut.
// Only the column's own width counts. A column the grid's right edge cuts is
// wide enough all the same: its figures move into the part that shows when
// they all fit there (cut-column.js), and otherwise run off the edge.
//
// The grid is redrawn as it scrolls, so a text's width is worked out from the
// font, not by laying the cell out, and only the column the grid's right edge
// cuts is looked at again as it moves.
import { cutColumnAtRight } from "./column-layout.js";

const numericTypes = new Set(["currency", "number", "percent"]);
const isoDate = /^\d{4}-\d{2}-\d{2}/;

// isFigure says whether a cell shows a number or a date, which cannot be cut
// short. `text` is what it shows.
export function isFigure(value, text, type, format = null) {
	if (value === null || value === undefined || typeof value === "boolean" || !text || text.startsWith("#")) return false;
	if (format?.numberFormat === "text") return false;
	if (typeof value === "number") return true;
	const shownAs = format?.numberFormat || type;
	if (numericTypes.has(shownAs)) return String(value).trim() !== "" && Number.isFinite(Number(value));
	if (shownAs === "date") return /\d/.test(text);
	return ["general", "custom"].includes(shownAs) && isoDate.test(String(value));
}

// hashesFor is as many # as the room holds, and at least one.
export const hashesFor = (room, characterWidth) => "#".repeat(Math.max(1, Math.min(200, Math.floor(room / Math.max(1, characterWidth)))));

let context;
const widths = new WeakMap();

// measureIn gives the font and padding of the grid's cells, read from one of
// them, or null where nothing can be measured.
function measureIn(cell) {
	context ??= globalThis.document?.createElement?.("canvas")?.getContext?.("2d") || null;
	if (!context || typeof getComputedStyle !== "function") return null;
	const { fontWeight, fontSize, fontFamily } = getComputedStyle(cell);
	const font = `${fontWeight} ${fontSize} ${fontFamily}`;
	context.font = font;
	return { font, character: context.measureText("#").width };
}

// textWidth is kept with the cell while its text and font are the same.
function textWidth(cell, text, font) {
	const kept = widths.get(cell);
	if (kept?.text === text && kept.font === font) return kept.width;
	const { width } = context.measureText(text);
	widths.set(cell, { text, font, width });
	return width;
}

// showFit marks a cell that has `room` for its text, or lifts the mark.
const titles = new WeakMap();
export function showFit(cell, fits, text, { room = 0, character = 8 } = {}) {
	const marked = titles.has(cell);
	if (fits) {
		if (!marked) return;
		cell.classList.remove("does-not-fit");
		cell.title = titles.get(cell);
		titles.delete(cell);
		return;
	}
	if (!marked) {
		titles.set(cell, cell.title);
		cell.classList.add("does-not-fit");
		cell.title = cell.title ? `${text}\n${cell.title}` : text;
	}
	cell.dataset.hashes = hashesFor(room, character);
}

// leaveAtEdge keeps a cut column's figures where they are, running off the
// grid's edge, when the part in view has no room for them: all of them or none,
// so they stay in line.
function leaveAtEdge(cells, leave) {
	for (const cell of cells) cell.classList.toggle("runs-past-edge", leave);
}

const padding = 8;
const iconPadding = 20;

// The figures of the table on screen: column index → [{ cell, text }].
let drawn = new Map();
let cut = null;

// noteFigure remembers a cell just drawn with a number or a date, or, with
// `mayCut`, with a formula's text on a blank sheet: its column widens for it
// too, as it often arrives after the column was fitted, but it is never #####.
export function noteFigure(columnIndex, cell, { mayCut = false } = {}) {
	if (!drawn.has(columnIndex)) drawn.set(columnIndex, []);
	drawn.get(columnIndex).push({ cell, text: cell.textContent, mayCut });
}

export function forgetFigures() {
	drawn = new Map();
	cut = null;
}

// fitFigures marks the figures drawn that their columns have no room for, and
// gives the width each column would need for its own ("general" columns widen
// for them; see column-fit.js).
export function fitFigures(columns, geometry, only = null) {
	const needs = new Map();
	cut = cutColumnAtRight(columns, geometry);
	const first = [...drawn.values()][0]?.[0]?.cell;
	const font = first ? measureIn(first) : null;
	if (!font) return needs;
	for (const [index, cells] of drawn) {
		const column = columns[index];
		if (!column || (only && !only.has(index))) continue;
		const room = (cell) => column.width - padding - 1 - (cell.classList.contains("cf-icon-cell") ? iconPadding : padding);
		const beyond = cut?.index === index ? cut.hidden : 0;
		const figures = cells.filter(({ mayCut }) => !mayCut);
		leaveAtEdge(figures.map(({ cell }) => cell), beyond > 0 && figures.some(({ cell, text }) => textWidth(cell, text, font.font) > room(cell) - beyond + 0.5));
		for (const { cell, text, mayCut } of cells) {
			const width = textWidth(cell, text, font.font);
			// A rounding of the browser's own is no cut.
			const fits = width <= room(cell) + 0.5;
			if (!mayCut) showFit(cell, fits, text, { room: room(cell), character: font.character });
			if (!fits) needs.set(column.key, Math.max(needs.get(column.key) || 0, Math.ceil(width + column.width - room(cell))));
		}
	}
	return needs;
}

// refitCutColumn looks again at the column the right edge cuts now and the one
// it cut before, as the grid scrolls sideways over cells already drawn.
export function refitCutColumn(columns, geometry) {
	const next = cutColumnAtRight(columns, geometry);
	if (next?.index === cut?.index && next?.hidden === cut?.hidden) return;
	fitFigures(columns, geometry, new Set([next?.index, cut?.index]));
}

// fitPivotFigures does the same for the values of a pivot, whose columns are
// as wide as their values: `place` is the cut column's cells' place in their
// rows and `room` what shows of it.
let past = [];
export function fitPivotFigures(rows, { place = -1, room = 0 } = {}) {
	const cells = place < 0 ? [] : [...rows].map((row) => row.children[place]).filter((cell) => cell?.dataset?.value !== undefined && cell.classList.contains("pivot-value"));
	const font = cells.length ? measureIn(cells[0]) : null;
	leaveAtEdge(past, false);
	past = cells;
	if (!font) return;
	// A change from a part period has a * after it (styles.css).
	const starred = (cell) => (["pivot-partial-drawn", "pivot-partial-change"].some((name) => cell.classList.contains(name)) ? "*" : "");
	leaveAtEdge(cells, cells.some((cell) => textWidth(cell, `${cell.textContent}${starred(cell)}`, font.font) > room + 0.5));
}
