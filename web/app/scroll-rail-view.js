// Drawing the whole-table scrollbar over the grid's own vertical scrollbar. It
// shows only when the result has more rows than are loaded and its size is
// known; otherwise the grid's own scrollbar is there and is right.
import { elements } from "./elements.js";
import { state, virtualHeaderHeight, virtualRowHeight } from "./state.js";
import { loadedMark, railLabel, thumbAt } from "./scroll-rail-model.js";
import { validZoom } from "./zoom-model.js";

const narrowestRail = 14;

// What is drawn now, for the pointer handling to measure against.
export const rail = { size: null, visible: 1, track: 0, thumb: { top: 0, height: 0 }, held: null };

function layOut(shown) {
	const grid = elements.grid;
	elements.scrollRail.hidden = !shown;
	grid.classList.toggle("has-scroll-rail", shown);
	if (!shown) return;
	// Some systems draw scrollbars over the content and give them no width, so
	// the grid gives up the room itself there. The grid measures itself in its
	// own (zoomed) pixels and the rail, beside it, is in the page's.
	const scale = validZoom(state.zoom) / 100;
	const own = (grid.offsetWidth - grid.clientWidth) * scale;
	const width = Math.max(narrowestRail, own);
	grid.style.setProperty?.("--rail-gap", `${(width - own) / scale}px`);
	elements.scrollRail.style.width = `${width}px`;
	elements.scrollRail.style.bottom = `${(grid.offsetHeight - grid.clientHeight) * scale}px`;
}

function place(element, { top, height }) {
	element.style.top = `${top}px`;
	element.style.height = `${height}px`;
}

// renderScrollRail draws the rail for a result of this size (see resultSize).
export function renderScrollRail(size) {
	if (!elements.scrollRail) return;
	const numbers = state.pageRowNumbers || [];
	const shown = Boolean(size) && !state.pivotResult && numbers.length > 0 && size.rows > numbers.length;
	rail.size = shown ? size : null;
	layOut(shown);
	if (!shown) return;
	const grid = elements.grid;
	rail.track = elements.scrollRail.clientHeight;
	rail.visible = Math.max(1, (grid.clientHeight - virtualHeaderHeight) / virtualRowHeight);
	const first = numbers[0] - 1 + Math.max(0, grid.scrollTop) / virtualRowHeight;
	rail.thumb = thumbAt({ rows: size.rows, first, visible: rail.visible, track: rail.track });
	place(elements.scrollRailLoaded, loadedMark({ rows: size.rows, firstRow: numbers[0], lastRow: numbers.at(-1), track: rail.track }));
	drawThumb();
}

// drawThumb puts the thumb where it is held, while it is being dragged or its
// rows are loading, and otherwise where the view is.
export function drawThumb() {
	const { held, thumb, size } = rail;
	const top = held ? held.top : thumb.top;
	place(elements.scrollRailThumb, { top, height: thumb.height });
	elements.scrollRailLabel.hidden = !held;
	elements.scrollRail.classList.toggle("held", Boolean(held));
	if (!held || !size) return;
	elements.scrollRailLabel.textContent = railLabel(held.row, size);
	elements.scrollRailLabel.style.top = `${Math.min(Math.max(top + thumb.height / 2, 14), Math.max(14, rail.track - 14))}px`;
}
