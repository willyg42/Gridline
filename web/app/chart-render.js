// Draws the inside of a chart card: bars or lines as SVG, the legend, the
// number tile, or a message when there is nothing to draw. The geometry and the
// decisions are in chart-view.js.
import { buildChartData } from "./globals.js";
import { drillThroughPivot } from "./pivot-grid.js";
import { pivotMeasureLabel } from "./pivot-panel.js";
import {
	axisTicks, barMarks, cartesianScale, categoryLabels, chartBodyState, chartDrillPath, chartValueText, legendVisible, linePoints, markTitle, maximumChartCategories,
	maximumChartSeries, paletteColor, truncationText,
} from "./chart-view.js";

function svgElement(name, attributes = {}) {
	const element = document.createElementNS("http://www.w3.org/2000/svg", name);
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
	return element;
}

function appendChartLegend(body, data) {
	if (!legendVisible(data)) return;
	const legend = document.createElement("div");
	legend.className = "chart-legend";
	data.series.forEach((series, index) => {
		const item = document.createElement("span");
		const swatch = document.createElement("i");
		swatch.style.background = paletteColor(index);
		const label = document.createElement("b");
		label.textContent = series.label;
		item.append(swatch, label);
		legend.append(item);
	});
	body.append(legend);
}

function appendChartTruncation(body, data) {
	const text = truncationText(data);
	if (!text) return;
	const notice = document.createElement("span");
	notice.className = "chart-truncation";
	notice.textContent = text;
	body.append(notice);
}

function appendMark(svg, mark, data, categoryIndex, seriesIndex, value, title) {
	const caption = svgElement("title");
	caption.textContent = title;
	mark.append(caption);
	mark.addEventListener("click", () => drillThroughPivot(chartDrillPath(data, categoryIndex, seriesIndex)));
	svg.append(mark);
}

function appendDataLabel(svg, position, value, data) {
	const label = svgElement("text", { x: position.x, y: position.y, "text-anchor": "middle", class: "chart-data-label" });
	label.textContent = chartValueText(value, data.measure, true);
	svg.append(label);
}

function renderCartesianChart(body, chart, data, title) {
	const scale = cartesianScale(chart.size, data);
	const svg = svgElement("svg", { viewBox: `0 0 ${scale.width} ${scale.height}`, role: "img", "aria-label": title });
	for (const tick of axisTicks(scale)) {
		svg.append(svgElement("line", { x1: scale.plot.left, y1: tick.y, x2: scale.width - scale.plot.right, y2: tick.y, class: "chart-grid-line" }));
		const label = svgElement("text", { x: scale.plot.left - 6, y: tick.y + 3, "text-anchor": "end", class: "chart-axis-label" });
		label.textContent = chartValueText(tick.value, data.measure, true);
		svg.append(label);
	}
	if (data.config.type === "bar") {
		for (const bar of barMarks(data, scale)) {
			const mark = svgElement("rect", { x: bar.x, y: bar.y, width: bar.width, height: bar.height, rx: 1, fill: paletteColor(bar.seriesIndex), class: "chart-mark", tabindex: 0 });
			appendMark(svg, mark, data, bar.categoryIndex, bar.seriesIndex, bar.value, markTitle(data, bar.categoryIndex, bar.seriesIndex, bar.value));
			if (bar.label) appendDataLabel(svg, bar.label, bar.value, data);
		}
	} else {
		for (const line of linePoints(data, scale)) {
			if (line.path) svg.append(svgElement("path", { d: line.path, fill: "none", stroke: paletteColor(line.seriesIndex), "stroke-width": 2 }));
			for (const point of line.points) {
				const mark = svgElement("circle", { cx: point.x, cy: point.y, r: 3.5, fill: paletteColor(line.seriesIndex), class: "chart-mark", tabindex: 0 });
				appendMark(svg, mark, data, point.categoryIndex, line.seriesIndex, point.value, markTitle(data, point.categoryIndex, line.seriesIndex, point.value));
				if (point.label) appendDataLabel(svg, point.label, point.value, data);
			}
		}
	}
	for (const label of categoryLabels(data, scale)) {
		const text = svgElement("text", { x: label.x, y: label.y, "text-anchor": "middle", class: "chart-axis-label" });
		text.textContent = label.text;
		svg.append(text);
	}
	body.append(svg);
	appendChartLegend(body, data);
	appendChartTruncation(body, data);
}

// renderChartBody fills a card's body for a chart and the current pivot matrix
// (null when there is no pivot). `title` is the chart's accessible name.
export function renderChartBody(body, chart, matrix, title) {
	body.replaceChildren();
	const data = matrix ? buildChartData(matrix, chart.config, { maxCategories: maximumChartCategories, maxSeries: maximumChartSeries }) : null;
	const view = chartBodyState(matrix, data);
	if (view.kind === "empty") {
		const empty = document.createElement("div");
		empty.className = "chart-card-empty";
		empty.textContent = view.message;
		body.append(empty);
		return;
	}
	if (view.kind === "kpi") {
		const kpi = document.createElement("div");
		kpi.className = "chart-kpi";
		kpi.title = "Click to show underlying rows";
		const value = document.createElement("strong");
		value.textContent = chartValueText(data.total, data.measure);
		const label = document.createElement("span");
		label.textContent = pivotMeasureLabel(data.measure);
		kpi.append(value, label);
		kpi.addEventListener("click", () => drillThroughPivot([]));
		body.append(kpi);
		return;
	}
	renderCartesianChart(body, chart, data, title);
}
