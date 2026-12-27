// A pivot's frozen edge: its row labels stay in view while the values scroll
// under them, as a sheet's frozen columns do. In a tabular pivot each row
// field has a column of its own; as many as leave the values enough room are
// frozen, from the left. Scrolled all the way right, the last columns fill
// the room beside the labels exactly: they are widened a little rather than
// cut at the frozen edge or followed by empty space.
import { snappedScrollLeft } from "./column-layout.js";

// labelShare is the most of the grid's width the row numbers and frozen
// labels take together; the first label is always frozen.
const labelShare = 0.6;

// withFrozenLabels marks the label columns that are frozen (pinned) in a grid
// this wide.
export function withFrozenLabels({ gutter, columns }, viewportWidth) {
	let taken = gutter;
	let frozen = true;
	return {
		gutter,
		columns: columns.map((column, index) => {
			taken += column.width;
			frozen = frozen && Boolean(column.label) && (index === 0 || taken <= viewportWidth * labelShare);
			return { ...column, pinned: frozen };
		}),
	};
}

const total = (columns) => columns.reduce((sum, column) => sum + column.width, 0);

// tailWidths are the widths ({ index, width }) that make the last columns
// fill the room beside the frozen labels, from the first that is whole when
// the grid is scrolled all the way right; empty when nothing scrolls, or the
// room is less than the last column. When the first of them is in view before
// any scroll (a panel opened beside a pivot that just fitted), only the last
// is widened: widening the ones before it would push it out of view.
export function tailWidths({ gutter, columns }, viewportWidth) {
	const past = gutter + total(columns) - viewportWidth;
	if (past <= 0) return [];
	const start = snappedScrollLeft(columns, past, Infinity, "up");
	const tail = [];
	let left = 0;
	const labels = gutter + total(columns.filter((column) => column.pinned));
	columns.forEach((column, index) => {
		if (column.pinned) return;
		if (left >= start - 0.5) tail.push({ index, width: column.width });
		left += column.width;
	});
	const spare = start - past;
	if (!tail.length || spare < 1) return [];
	const last = tail.at(-1);
	if (labels + start < viewportWidth) return [{ index: last.index, width: last.width + spare }];
	return tail.map(({ index, width }) => ({ index, width: width + spare / tail.length }));
}

// frozenRules are the style rules for both: where each frozen label after the
// first is held (the first is by its class), and the last columns' widths,
// which win over the ones a large pivot holds (pivot-window.js).
export function frozenRules({ gutter, columns }, widths) {
	const rules = [];
	let left = gutter;
	columns.forEach((column, index) => {
		if (column.pinned && index > 0) {
			rules.push(`.summary-view #dataGrid :is(th, td):nth-child(${index + 2}):is(.pivot-field-label, .pivot-band-label) { position: sticky; left: ${left.toFixed(2)}px; z-index: 3; }`);
			rules.push(`.summary-view #dataGrid th:nth-child(${index + 2}):is(.pivot-field-label, .pivot-band-label) { z-index: 5; }`);
		}
		left += column.width;
	});
	for (const { index, width } of widths) rules.push(`.summary-view #dataGrid thead tr:not(.pivot-band) th:nth-child(${index + 2}) { width: ${width.toFixed(2)}px; min-width: ${width.toFixed(2)}px !important; }`);
	return rules.join("\n");
}

let style = null;
let shown = "";

// showFrozenRules puts the rules in place of the last ones.
export function showFrozenRules(rules) {
	if (rules === shown) return;
	if (!style) {
		if (typeof document === "undefined" || typeof document.createElement !== "function" || !document.head?.append) return;
		style = document.createElement("style");
		style.id = "pivotFrozenStyle";
		document.head.append(style);
	}
	shown = rules;
	style.textContent = rules;
}
