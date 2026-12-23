// Zoom: how large the grid is drawn, per worksheet, from 50% to 200%. The grid's
// scrolling box is scaled as a whole (CSS zoom), so the rows it draws, its
// scrolling and its frozen columns all keep working in its own measure; only
// pointer distances, which arrive in screen pixels, are divided by the zoom.
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { announce } from "./announce.js";
import { setUnavailable } from "./availability.js";
import { maximumZoom, minimumZoom, nextZoom, validZoom, zoomLevels } from "./zoom-model.js";

export { nextZoom, validZoom, zoomLevels };

// gridScale is the zoom as a factor, for turning screen distances into the
// grid's own.
export function gridScale() {
	return validZoom(state.zoom) / 100;
}

// applyZoom draws the grid at the worksheet's zoom and shows it in the footer.
export function applyZoom() {
	const percent = validZoom(state.zoom);
	if (elements.grid?.style) elements.grid.style.zoom = percent === 100 ? "" : String(percent / 100);
	if (elements.zoomLevel) {
		const known = zoomLevels.includes(percent);
		elements.zoomLevel.querySelector("option[data-custom]")?.remove();
		if (!known) {
			const option = new Option(`${percent}%`, String(percent));
			option.dataset.custom = "";
			elements.zoomLevel.append(option);
		}
		elements.zoomLevel.value = String(percent);
		setUnavailable(elements.zoomOut, percent <= minimumZoom ? "The grid is at its smallest zoom" : "");
		setUnavailable(elements.zoomIn, percent >= maximumZoom ? "The grid is at its largest zoom" : "");
	}
}

// setZoom changes the worksheet's zoom. The grid scrolls in its own pixels,
// which zooming does not change, so the same row and column stay at the top
// left. It returns false when the zoom does not change.
export function setZoom(value) {
	const percent = validZoom(value);
	if (percent === validZoom(state.zoom)) return false;
	state.zoom = percent;
	applyZoom();
	actions.renderVirtualRows(true);
	actions.persistWorkbook();
	announce(`Zoom ${percent}%`);
	return true;
}

export function zoomIn() {
	return setZoom(nextZoom(state.zoom, 1));
}

export function zoomOut() {
	return setZoom(nextZoom(state.zoom, -1));
}

// registerZoomEvents wires the footer control and Ctrl with the mouse wheel
// over the grid (the browser's own page zoom is left to Ctrl with + and -).
export function registerZoomEvents() {
	elements.zoomOut?.addEventListener("click", () => zoomOut());
	elements.zoomIn?.addEventListener("click", () => zoomIn());
	elements.zoomLevel?.addEventListener("change", () => setZoom(elements.zoomLevel.value));
	elements.grid.addEventListener("wheel", (event) => {
		if (!event.ctrlKey || event.altKey || event.shiftKey) return;
		zoomByWheel(event);
	}, { passive: false });
	applyZoom();
}

// zoomByWheel takes Ctrl with the wheel: a mouse notch is one level, and a
// trackpad pinch, which sends many small steps, a level per 50 pixels of them.
// What is left of a pinch is forgotten after a pause.
let wheelRest = 0;
let wheelAt = 0;
export function zoomByWheel(event) {
	event.preventDefault();
	const now = Date.now();
	if (now - wheelAt > 300) wheelRest = 0;
	wheelAt = now;
	wheelRest += event.deltaMode === 0 ? event.deltaY : event.deltaY * 33;
	if (Math.abs(wheelRest) < 50) return;
	const direction = wheelRest < 0 ? 1 : -1;
	wheelRest = 0;
	setZoom(nextZoom(state.zoom, direction));
}
