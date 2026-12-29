// The column cut by the grid's right edge draws its values in the part that
// shows: its cells are padded on the right by as much as lies out of view, so
// a number (set against the right) and a fill's text stay readable rather
// than leaving a blank or colour-only strip. Figures too wide for that part are
// left where they are, running off the edge (number-fit.js). One style rule, rewritten as the
// grid scrolls, so no cell is touched.
import { cutColumnAtRight } from "./column-layout.js";

let style = null;
let shown = "";

function styleElement() {
	if (style || typeof document === "undefined" || typeof document.createElement !== "function" || !document.head?.append) return style;
	style = document.createElement("style");
	style.id = "cutColumnStyle";
	document.head.append(style);
	return style;
}

// cutColumnRule is the style rule for a cut column, or "" for none.
export function cutColumnRule(cut) {
	if (!cut) return "";
	// By key, so a summary drawn in the same grid is never padded.
	const key = String(cut.key).replace(/["\\]/g, "\\$&").replace(/[\r\n\f]/g, (character) => `\\${character.charCodeAt(0).toString(16)} `);
	return `#dataGrid tbody td[data-column="${cut.index}"][data-column-key="${key}"]:not(.runs-past-edge) { padding-right: calc(var(--space-2) + ${Math.round(cut.hidden)}px); }`;
}

// showCutColumn pads the column cut by the right edge, for the columns drawn
// and where the grid is scrolled.
export function showCutColumn(columns, geometry) {
	showCutRule(cutColumnRule(cutColumnAtRight(columns, geometry)));
}

// showCutRule puts a rule in place of the last one: a table's, or a pivot's
// (see pivot-scroll.js).
export function showCutRule(rule) {
	if (rule === shown) return;
	const element = styleElement();
	if (!element) return;
	shown = rule;
	element.textContent = rule;
}

// withoutCutPadding runs measure with the padding lifted, so a column fitted
// to its values is not widened by it.
export function withoutCutPadding(measure) {
	if (!style || !shown) return measure();
	style.disabled = true;
	try {
		return measure();
	} finally {
		style.disabled = false;
	}
}
