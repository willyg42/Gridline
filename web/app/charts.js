// Pivot charts as cards on the worksheet: drawing the cards, moving and
// resizing them with the pointer, and the dialog to create, edit and delete
// one. Geometry and decisions are in chart-view.js and the drawing inside a card
// is in chart-render.js; this file reads and writes the live state and the DOM.
import { buildPivotMatrix, buildChartData, normalizeChartObject } from "./globals.js";
import { elements } from "./elements.js";
import { state } from "./state.js";
import { actions } from "./actions.js";
import { activeConnectedTable, activeWorksheet } from "./workbook-access.js";
import { pivotActive, pivotMeasureLabel } from "./pivot-panel.js";
import { renderChartBody } from "./chart-render.js";
import {
	chartTitleText, clampedMeasureIndex, defaultChartSize, dialogOptions, displaySize, movedAnchor, needsPivotMessage, newChartAnchor, resizedSize,
} from "./chart-view.js";

const columnLabel = (key) => state.availableColumns.find((column) => column.key === key)?.label || key;

// activeCharts are the charts on the open worksheet that belong to its table.
function activeCharts() {
	const table = activeConnectedTable();
	return (activeWorksheet()?.objects || []).filter((object) => object.type === "chart" && object.sourceObjectId === table?.id);
}

// startChartPointerInteraction follows a drag on a card's header (move) or its
// corner (resize), saving when the pointer is released.
function startChartPointerInteraction(event, chart, card, mode) {
	if (event.button !== 0 || event.target.closest("button")) return;
	event.preventDefault();
	state.selectedChartId = chart.id;
	card.classList.add("selected");
	const cardBounds = card.getBoundingClientRect();
	const start = { x: event.clientX, y: event.clientY, anchor: { ...chart.anchor }, size: { width: cardBounds.width, height: cardBounds.height } };
	const move = (moveEvent) => {
		const delta = { x: moveEvent.clientX - start.x, y: moveEvent.clientY - start.y };
		if (mode === "move") {
			chart.anchor = movedAnchor(start.anchor, delta, { width: elements.chartLayer.clientWidth, height: elements.chartLayer.clientHeight }, cardBounds);
			card.style.left = `${chart.anchor.x}px`;
			card.style.top = `${chart.anchor.y}px`;
		} else {
			chart.size = resizedSize(start.size, delta);
			card.style.width = `${chart.size.width}px`;
			card.style.height = `${chart.size.height}px`;
		}
	};
	const finish = () => {
		window.removeEventListener("pointermove", move);
		window.removeEventListener("pointerup", finish);
		actions.persistWorkbook();
		if (mode === "resize") renderCharts();
	};
	window.addEventListener("pointermove", move);
	window.addEventListener("pointerup", finish, { once: true });
}

// renderCharts redraws the chart cards for the open worksheet. Charts belong to
// the pivot, so they are drawn only while the pivot is showing; they are kept in
// the workbook and come back when the pivot does.
export function renderCharts() {
	const allCharts = activeCharts();
	const matrix = state.pivotResult && pivotActive() ? buildPivotMatrix(state.pivotResult, state.pivot) : null;
	const charts = matrix ? allCharts : [];
	const fragment = document.createDocumentFragment();
	for (const chart of charts) {
		const size = displaySize(chart, { width: elements.chartLayer.clientWidth, height: elements.chartLayer.clientHeight });
		const card = document.createElement("article");
		card.className = `chart-card${state.selectedChartId === chart.id ? " selected" : ""}`;
		card.dataset.chartId = chart.id;
		card.style.left = `${chart.anchor.x}px`;
		card.style.top = `${chart.anchor.y}px`;
		card.style.width = `${size.width}px`;
		card.style.height = `${size.height}px`;
		const header = document.createElement("header");
		header.className = "chart-card-header";
		const title = document.createElement("strong");
		const data = matrix ? buildChartData(matrix, chart.config) : null;
		title.textContent = data ? chartTitleText(chart, pivotMeasureLabel(data.measure), state.pivot.rows.map(columnLabel)) : chart.title || chart.name;
		const edit = document.createElement("button");
		edit.type = "button";
		edit.textContent = "✎";
		edit.title = "Edit chart";
		edit.setAttribute("aria-label", `Edit ${title.textContent}`);
		edit.addEventListener("click", () => openChartDialog(chart));
		const close = document.createElement("button");
		close.type = "button";
		close.textContent = "×";
		close.title = "Delete chart";
		close.setAttribute("aria-label", `Delete ${title.textContent}`);
		close.addEventListener("click", () => removeChart(chart.id));
		header.append(title, edit, close);
		header.addEventListener("pointerdown", (event) => startChartPointerInteraction(event, chart, card, "move"));
		const body = document.createElement("div");
		body.className = "chart-card-body";
		renderChartBody(body, { ...chart, size }, matrix, title.textContent);
		const resize = document.createElement("div");
		resize.className = "chart-resize-handle";
		resize.setAttribute("aria-label", "Resize chart");
		resize.addEventListener("pointerdown", (event) => startChartPointerInteraction(event, chart, card, "resize"));
		card.addEventListener("pointerdown", () => {
			state.selectedChartId = chart.id;
			for (const sibling of elements.chartLayer.querySelectorAll(".chart-card")) sibling.classList.toggle("selected", sibling === card);
		});
		card.append(header, body, resize);
		fragment.append(card);
	}
	elements.chartLayer.replaceChildren(fragment);
	elements.chartButton.classList.toggle("active", allCharts.length > 0);
	elements.chartButton.title = allCharts.length && !matrix ? "Charts are shown while the pivot is open" : "";
}

function openChartDialog(chart = null) {
	if (!chart && (!state.pivotResult || !pivotActive())) {
		actions.showToast(needsPivotMessage);
		return;
	}
	state.editingChartId = chart?.id || "";
	elements.chartDialogTitle.textContent = chart ? "Edit chart" : "Create chart";
	elements.chartTitle.value = chart?.title || "";
	elements.chartType.value = chart?.config?.type || "bar";
	elements.chartMeasure.replaceChildren();
	state.pivot.measures.forEach((measure, index) => elements.chartMeasure.append(new Option(pivotMeasureLabel(measure), String(index))));
	elements.chartMeasure.value = String(clampedMeasureIndex(chart?.config?.measureIndex, state.pivot.measures.length));
	elements.chartShowLegend.checked = chart?.config?.showLegend !== false;
	elements.chartShowLabels.checked = chart?.config?.showLabels === true;
	elements.chartCategories.textContent = state.pivot.rows.map(columnLabel).join(" → ") || "Pivot rows";
	elements.chartSeries.textContent = state.pivot.columns.map(columnLabel).join(" → ") || "Pivot columns";
	elements.deleteChart.hidden = !chart;
	updateChartDialogOptions();
	elements.chartDialog.showModal();
	elements.chartTitle.focus();
}

function updateChartDialogOptions() {
	const options = dialogOptions(elements.chartType.value);
	elements.chartShowLegend.disabled = options.legendDisabled;
	elements.chartShowLabels.disabled = options.labelsDisabled;
}

function saveChart(event) {
	event.preventDefault();
	const sheet = activeWorksheet();
	const existing = activeCharts().find((chart) => chart.id === state.editingChartId);
	const chart = normalizeChartObject({
		...(existing || {}),
		id: existing?.id || crypto.randomUUID(),
		name: elements.chartTitle.value.trim() || "Pivot chart",
		title: elements.chartTitle.value.trim(),
		sourceObjectId: activeConnectedTable()?.id || "",
		anchor: existing?.anchor || newChartAnchor(activeCharts().length, { width: elements.chartLayer.clientWidth, height: elements.chartLayer.clientHeight }, defaultChartSize),
		size: existing?.size || { ...defaultChartSize },
		config: {
			type: elements.chartType.value,
			measureIndex: Number(elements.chartMeasure.value),
			showLegend: elements.chartShowLegend.checked,
			showLabels: elements.chartShowLabels.checked,
		},
	});
	if (existing) Object.assign(existing, chart);
	else sheet.objects.push(chart);
	state.selectedChartId = chart.id;
	state.editingChartId = "";
	elements.chartDialog.close();
	actions.persistWorkbook();
	renderCharts();
}

// removeChart deletes a chart from the open worksheet and redraws.
function removeChart(chartId) {
	const sheet = activeWorksheet();
	const index = sheet?.objects?.findIndex((object) => object.type === "chart" && object.id === chartId) ?? -1;
	if (index < 0) return false;
	sheet.objects.splice(index, 1);
	state.selectedChartId = "";
	actions.persistWorkbook();
	renderCharts();
	actions.showToast("Chart deleted");
	return true;
}

function deleteEditingChart() {
	const editing = state.editingChartId;
	state.editingChartId = "";
	if (!removeChart(editing)) return;
	elements.chartDialog.close();
}

export function registerChartEvents() {
	elements.chartButton.addEventListener("click", () => openChartDialog());
	elements.chartForm.addEventListener("submit", saveChart);
	elements.chartType.addEventListener("change", updateChartDialogOptions);
	elements.cancelChart.addEventListener("click", () => {
		state.editingChartId = "";
		elements.chartDialog.close();
	});
	elements.deleteChart.addEventListener("click", deleteEditingChart);
}
