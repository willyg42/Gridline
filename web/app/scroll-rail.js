// Dragging or clicking the whole-table scrollbar. Rows that are loaded scroll
// as the thumb moves; any other row is read once, when the thumb is let go, so
// a drag across a billion rows runs one query. The keyboard has Go to,
// Ctrl+Home and Ctrl+End for the same moves, so the rail itself takes no focus.
import { elements } from "./elements.js";
import { state, virtualRowHeight } from "./state.js";
import { showToast } from "./toast.js";
import { goToReference } from "./navigation.js";
import { fillViewport } from "./page-loading.js";
import { renderPagination } from "./row-count.js";
import { rowAt } from "./scroll-rail-model.js";
import { drawThumb, rail } from "./scroll-rail-view.js";
import { gridScale, zoomByWheel } from "./zoom.js";

let drag = null;

const pointerTop = (event) => event.clientY - elements.scrollRail.getBoundingClientRect().top;

function moveTo(top) {
	const room = Math.max(0, rail.track - rail.thumb.height);
	const at = Math.min(room, Math.max(0, top));
	const row = rowAt({ rows: rail.size.rows, top: at, height: rail.thumb.height, visible: rail.visible, track: rail.track });
	rail.held = { top: at, row };
	drag.moved = true;
	drag.loaded = false;
	const index = state.pageRowNumbers.indexOf(row);
	// Only when the loaded rows can put this row at the top of the view.
	if (index >= 0 && index * virtualRowHeight <= elements.grid.scrollHeight - elements.grid.clientHeight + virtualRowHeight) {
		drag.loaded = true;
		elements.grid.scrollTop = Math.max(1, index * virtualRowHeight);
	}
	drawThumb();
}

function letGo() {
	drag = null;
	rail.held = null;
	renderPagination();
}

async function finish() {
	const { moved, loaded } = drag;
	const { held, size } = rail;
	drag = null;
	if (!moved || loaded || !held) {
		letGo();
		return;
	}
	try {
		if (await goToReference(String(held.row), { align: "top" })) fillViewport();
	} catch (error) {
		showToast(size.exact ? error.message : `${error.message}. The table's size is an estimate, and may be too high.`);
	} finally {
		// A newer drag, or a newer jump, has its own thumb to look after.
		if (rail.held === held) letGo();
	}
}

export function registerScrollRailEvents() {
	const element = elements.scrollRail;
	element.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || !rail.size) return;
		event.preventDefault();
		element.setPointerCapture(event.pointerId);
		const at = pointerTop(event);
		const thumbTop = rail.held ? rail.held.top : rail.thumb.top;
		const onThumb = at >= thumbTop && at <= thumbTop + rail.thumb.height;
		drag = { grip: onThumb ? at - thumbTop : rail.thumb.height / 2, moved: false, loaded: false };
		if (!onThumb) moveTo(at - drag.grip);
	});
	element.addEventListener("pointermove", (event) => {
		if (drag && rail.size) moveTo(pointerTop(event) - drag.grip);
	});
	element.addEventListener("pointerup", () => { if (drag) finish(); });
	element.addEventListener("pointercancel", () => { if (drag) letGo(); });
	// The wheel over the rail scrolls the rows, as over any scrollbar.
	element.addEventListener("wheel", (event) => {
		event.preventDefault();
		// Ctrl with the wheel zooms the grid, as over the grid itself.
		if (event.ctrlKey && !event.altKey && !event.shiftKey) {
			zoomByWheel(event);
			return;
		}
		// Pixels on screen, which are fewer of the grid's own when it is zoomed in.
		elements.grid.scrollTop += event.deltaMode === 1 ? event.deltaY * virtualRowHeight : event.deltaY / gridScale();
	}, { passive: false });
	document.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !drag) return;
		event.preventDefault();
		event.stopPropagation();
		letGo();
	}, true);
	if (typeof ResizeObserver === "function") new ResizeObserver(() => renderPagination()).observe(elements.grid);
}
