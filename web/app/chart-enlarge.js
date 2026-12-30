// Enlarge: a chart drawn as large as the window allows, in a dialog over the
// workbook, to read its labels or show it in a meeting. Nothing about the
// chart changes; Escape or Close puts the workbook back as it was.
import { renderChartBody } from "./chart-render.js";
import { state } from "./state.js";

let shown = null;
// How much larger an enlarged chart's text and marks are than a card's.
const enlargement = 1.4;

// enlargedSize is the size a chart is drawn at in the dialog: the window less
// room for the dialog's frame and heading, within the sizes a card may have.
export function enlargedSize(viewport) {
	return {
		width: Math.round(Math.max(320, Math.min(1600, viewport.width - 96))),
		height: Math.round(Math.max(220, Math.min(1000, viewport.height - 150))),
	};
}

function dialogParts() {
	const dialog = document.querySelector("#chartEnlargeDialog");
	return dialog ? { dialog, title: dialog.querySelector("#chartEnlargeTitle"), body: dialog.querySelector(".chart-enlarge-body") } : null;
}

function draw(chart, matrix, title) {
	const parts = dialogParts();
	if (!parts) return;
	parts.title.textContent = title;
	const size = enlargedSize({ width: window.innerWidth, height: window.innerHeight });
	// The body is given the size, as a card is, so the chart is drawn at it.
	// Drawn smaller and magnified, so that its text grows with it.
	const drawn = { width: Math.round(size.width / enlargement), height: Math.round(size.height / enlargement) };
	parts.body.style.zoom = String(enlargement);
	parts.body.style.width = `${drawn.width}px`;
	parts.body.style.height = `${Math.round((size.height - 40) / enlargement)}px`;
	renderChartBody(parts.body, { ...chart, size: drawn }, matrix, title);
}

// openEnlargedChart shows one chart, at the size of the window.
export function openEnlargedChart(chart, matrix, title) {
	const parts = dialogParts();
	if (!parts?.dialog.showModal) return;
	shown = { id: chart.id, title };
	draw(chart, matrix, title);
	parts.dialog.showModal();
	parts.dialog.querySelector("#chartEnlargeClose")?.focus();
}

// refreshEnlargedChart draws the enlarged chart again as the pivot is drawn,
// so it never shows numbers the pivot no longer has; it closes when the chart
// is gone (deleted, or another worksheet).
export function refreshEnlargedChart(charts, matrixOf, titleOf) {
	const parts = dialogParts();
	if (!shown || !parts?.dialog.open) return;
	const chart = charts.find((item) => item.id === shown.id);
	const matrix = chart && matrixOf(chart);
	if (!matrix) {
		parts.dialog.close();
		return;
	}
	shown.title = titleOf(chart) || shown.title;
	draw(chart, matrix, shown.title);
}

export function registerChartEnlargeEvents() {
	const parts = dialogParts();
	if (!parts) return;
	parts.dialog.querySelector("#chartEnlargeClose")?.addEventListener("click", () => parts.dialog.close());
	parts.dialog.addEventListener("close", () => {
		shown = null;
		parts.body.replaceChildren();
	});
	// A click that shows a value's rows opens another sheet: the dialog steps
	// aside so that sheet is what the person sees.
	parts.body.addEventListener("click", () => {
		const sheet = state.activeWorksheetId;
		setTimeout(() => {
			if (parts.dialog.open && state.activeWorksheetId !== sheet) parts.dialog.close();
		}, 0);
	});
}
