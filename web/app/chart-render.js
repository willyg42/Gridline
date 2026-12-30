// Draws the inside of a chart card: bars or lines as SVG, the legend, the
// number tile, or a message when there is nothing to draw. The geometry and the
// decisions are in chart-view.js.
import { chartDataOf } from "./cell-chart-model.js";
import { goToMark } from "./chart-cells.js";
import { drillThroughPivot } from "./pivot-grid.js";
import { pivotMeasureLabel } from "./pivot-panel.js";
import { chartTable } from "./chart-table.js";
import { pivotRowHeading } from "./pivot-draft.js";
import { state } from "./state.js";
import { calendarCoverageText } from "./calendar-coverage.js";
import { chartPartialNote, coveredSpans, monthsWithYears } from "./partial-periods.js";
import {
	axisTicks, axisTickTexts, partialAt, chartSummary, denseMarkers, secondaryTicks, barMarks, cartesianScale, chartLabelText, categoryLabels, chartBodyState, chartDrillPath, chartValueText, donutCentreTitle, legendItems, legendLayout, legendVisible, linePoints, markTitle, categoryLimitFor, barColor,
	maximumChartSeries, noteLines, trendLines, pieSlices, pointTitle, scatterLayout, sliceTitle, stackedBarMarks, targetLine, truncationText, horizontalBarLayout,
	waterfallCategoryLabels, waterfallData, waterfallLabelText, waterfallMarks, waterfallTitle, changeLabels } from "./chart-view.js";
import { seriesColor } from "./chart-palettes.js";
import { groupsRule } from "./small-groups.js";

function svgElement(name, attributes = {}) {
	const element = document.createElementNS("http://www.w3.org/2000/svg", name);
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
	return element;
}

function appendChartLegend(body, data, size) {
	if (!legendVisible(data)) return;
	const legend = document.createElement("div");
	legend.className = "chart-legend";
	const { shown, hidden } = legendLayout(data, Math.max(280, (size?.width || 0) - 24));
	shown.forEach(({ label: text, color, line, trend }) => {
		const item = document.createElement("span");
		item.title = text;
		const swatch = document.createElement("i");
		if (line || trend) swatch.className = trend ? "chart-legend-line chart-legend-trend" : "chart-legend-line";
		// A trendline's dots are drawn in its colour, not a solid swatch.
		if (trend) swatch.style.color = color;
		else swatch.style.background = color;
		const label = document.createElement("b");
		label.textContent = text;
		item.append(swatch, label);
		legend.append(item);
	});
	if (hidden.length) {
		const more = document.createElement("span");
		more.className = "chart-legend-more";
		more.textContent = `+${hidden.length} more`;
		more.title = hidden.map((item) => item.label).join("\n");
		legend.append(more);
	}
	body.append(legend);
}

function appendChartTruncation(body, data, size) {
	const text = truncationText(data);
	if (!text) return;
	const notice = document.createElement("span");
	notice.className = "chart-truncation";
	notice.textContent = text;
	notice.title = text;
	if (size) notice.style.setProperty("-webkit-line-clamp", String(noteLines(data, Math.max(280, size.width - 24), size.height)));
	body.append(notice);
}

// A pivot's mark opens the rows behind it; one drawn from cells goes to its cell.
const openMark = (data, categoryIndex, seriesIndex) => (data.fromCells ? goToMark(data, categoryIndex, seriesIndex) : drillThroughPivot(chartDrillPath(data, categoryIndex, seriesIndex)));
const markOpens = (data) => (data?.fromCells ? "go to its cell" : "show the rows");
const measureName = (measure) => (measure?.fromCells ? measure.name : pivotMeasureLabel(measure));

function appendMark(svg, mark, data, categoryIndex, seriesIndex, value, title) {
	const partial = partialAt(data, categoryIndex, seriesIndex) || data.series[seriesIndex]?.partial;
	if (partial) {
		mark.classList.add("chart-partial");
		// A line's hollow point has its outline already; its fill is the background's.
		if (!mark.getAttribute("stroke")) mark.setAttribute("stroke", mark.getAttribute("fill") || "");
		title = `${title} · ${partial}`;
	}
	const caption = svgElement("title");
	caption.textContent = title;
	mark.append(caption);
	// It opens the rows behind it, on a click or Enter: a button, named so.
	mark.setAttribute("role", "button");
	mark.setAttribute("aria-label", `${title}, ${markOpens(data)}`);
	mark.addEventListener("click", () => openMark(data, categoryIndex, seriesIndex));
	svg.append(mark);
}

// navigableChart makes a chart one stop for Tab, as a chart in a spreadsheet
// is one object: its marks (bars, points, slices) are reached with the arrow
// keys, Home and End, each read with its value, and Enter or Space opens its
// rows as a click does. Without this a chart of a year by day was 365 stops.
function navigableChart(svg, title, data) {
	const marks = [...svg.querySelectorAll(".chart-mark")];
	if (!marks.length) return svg;
	svg.setAttribute("role", "group");
	svg.setAttribute("aria-roledescription", "chart");
	svg.setAttribute("aria-label", title);
	// What the chart shows first (highest, lowest, the change over time), then how to move in it.
	const summary = data ? chartSummary(data, data.measure ? measureName(data.measure) : "") : "";
	svg.setAttribute("aria-description", `${summary ? `${summary} ` : ""}${marks.length} ${marks.length === 1 ? "mark" : "marks"}; arrow keys move between them, Enter ${data?.fromCells ? "goes to its cell" : "shows the rows"}`);
	let current = 0;
	marks.forEach((mark, index) => mark.setAttribute("tabindex", index === 0 ? "0" : "-1"));
	const moveTo = (index) => {
		marks[current].setAttribute("tabindex", "-1");
		current = Math.max(0, Math.min(marks.length - 1, index));
		marks[current].setAttribute("tabindex", "0");
		marks[current].focus();
	};
	svg.addEventListener("focusin", (event) => {
		const at = marks.indexOf(event.target);
		if (at >= 0 && at !== current) moveTo(at);
	});
	svg.addEventListener("keydown", (event) => {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (step) moveTo(current + step);
		else if (event.key === "Home") moveTo(0);
		else if (event.key === "End") moveTo(marks.length - 1);
		else if (event.key === "Enter" || event.key === " ") marks[current].dispatchEvent(new MouseEvent("click", { bubbles: true }));
		else return;
		event.preventDefault();
	});
	return svg;
}

function appendDataLabel(svg, position, value, data, seriesIndex) {
	const label = svgElement("text", { x: position.x, y: position.y, "text-anchor": "middle", class: "chart-data-label" });
	// Each value is labelled in its own format: a percentage beside dollars stays a percentage.
	label.textContent = chartLabelText(value, data.series[seriesIndex]?.measure || data.measure, data.series[seriesIndex]?.values || []);
	svg.append(label);
}

// appendChangeLabels writes the change between the two periods of each pair.
function appendChangeLabels(svg, marks, anchor) {
	for (const mark of marks) {
		const label = svgElement("text", { x: mark.x, y: mark.y, "text-anchor": anchor, class: "chart-data-label chart-change-label" });
		label.textContent = mark.text;
		svg.append(label);
	}
}

// appendAxisTitles draws a chart's axis titles, if it has any.
function appendAxisTitles(svg, scale) {
	for (const place of scale.axisTitles || []) {
		const text = svgElement("text", { x: place.x, y: place.y, "text-anchor": "middle", class: "chart-axis-title", ...(place.rotate ? { transform: `rotate(${place.rotate} ${place.x} ${place.y})` } : {}) });
		text.textContent = place.text;
		svg.append(text);
	}
}

function renderCartesianChart(body, chart, data, title) {
	const scale = cartesianScale(chart.size, data);
	const svg = svgElement("svg", { viewBox: `0 0 ${scale.width} ${scale.height}`, role: "img", "aria-label": title });
	appendAxisTitles(svg, scale);
	// Tick labels take as many decimals as it needs to tell them apart.
	const ticks = axisTicks(scale);
	const tickTexts = axisTickTexts(ticks.map((tick) => tick.value), data.measure);
	ticks.forEach((tick, index) => {
		svg.append(svgElement("line", { x1: scale.plot.left, y1: tick.y, x2: scale.width - scale.plot.right, y2: tick.y, class: "chart-grid-line" }));
		const label = svgElement("text", { x: scale.plot.left - 6, y: tick.y + 3, "text-anchor": "end", class: "chart-axis-label" });
		label.textContent = tickTexts[index];
		svg.append(label);
	});
	const rightTicks = secondaryTicks(scale);
	const rightTexts = rightTicks.length ? axisTickTexts(rightTicks.map((tick) => tick.value), scale.secondary.measure) : [];
	rightTicks.forEach((tick, index) => {
		const label = svgElement("text", { x: tick.x, y: tick.y + 3, "text-anchor": "start", class: "chart-axis-label chart-axis-secondary" });
		label.textContent = rightTexts[index];
		svg.append(label);
	});
	if (data.config.type === "bar" || data.config.type === "stacked_bar") {
		const bars = data.config.type === "bar" ? barMarks(data, scale) : stackedBarMarks(data, scale);
		for (const bar of bars) {
			const mark = svgElement("rect", { x: bar.x, y: bar.y, width: bar.width, height: bar.height, rx: 1, fill: barColor(data, bar), class: "chart-mark" });
			appendMark(svg, mark, data, bar.categoryIndex, bar.seriesIndex, bar.value, markTitle(data, bar.categoryIndex, bar.seriesIndex, bar.value));
			if (bar.label) appendDataLabel(svg, bar.label, bar.value, data, bar.seriesIndex);
		}
		if (data.config.type === "bar") appendChangeLabels(svg, changeLabels(data, scale, bars), "middle");
	}
	// A line chart's lines, or the values a bar chart draws as lines over its bars.
	// Points closer than a marker's width draw as the line alone; each keeps an
	// unseen mark to hover or focus for its value.
	const dense = denseMarkers(scale, data);
	const lines = linePoints(data, scale);
	// An area chart's fills go under every line, so no fill hides a line.
	for (const line of lines) if (line.area) svg.append(svgElement("path", { d: line.area, fill: seriesColor(data, line.seriesIndex), "fill-opacity": .18, stroke: "none", class: "chart-area" }));
	for (const line of lines) {
		if (line.path) svg.append(svgElement("path", { d: line.path, fill: "none", stroke: seriesColor(data, line.seriesIndex), "stroke-width": 2 }));
		if (line.partialPath) svg.append(svgElement("path", { d: line.partialPath, fill: "none", stroke: seriesColor(data, line.seriesIndex), "stroke-width": 2, "stroke-dasharray": "4 3", class: "chart-partial-line" }));
		for (const point of line.points) {
			// A partial period's point is hollow, as its step is dashed.
			const fill = point.partial ? "var(--surface)" : seriesColor(data, line.seriesIndex);
			const mark = svgElement("circle", { cx: point.x, cy: point.y, r: 3.5, fill, ...(point.partial ? { stroke: seriesColor(data, line.seriesIndex), "stroke-width": 1.5 } : {}), class: `${dense && !point.partial ? "chart-mark chart-mark-quiet" : "chart-mark"}${point.partial ? " chart-mark-partial" : ""}` });
			appendMark(svg, mark, data, point.categoryIndex, line.seriesIndex, point.value, markTitle(data, point.categoryIndex, line.seriesIndex, point.value));
			if (point.label) appendDataLabel(svg, point.label, point.value, data, line.seriesIndex);
		}
	}
	for (const trend of trendLines(data, scale)) {
		const line = svgElement("line", { x1: trend.x1, y1: trend.y1, x2: trend.x2, y2: trend.y2, stroke: seriesColor(data, trend.seriesIndex), class: "chart-trend-line" });
		const caption = svgElement("title");
		caption.textContent = trend.title;
		line.append(caption);
		svg.append(line);
	}
	const target = targetLine(data, scale);
	if (target) {
		const line = svgElement("line", { x1: target.x1, y1: target.y, x2: target.x2, y2: target.y, class: "chart-target-line" });
		const caption = svgElement("title");
		caption.textContent = `${target.label.text} · ${chartValueText(data.config.target, data.measure)}`;
		line.append(caption);
		const text = svgElement("text", { x: target.label.x, y: target.label.y, "text-anchor": "end", class: "chart-target-label" });
		text.textContent = target.label.text;
		svg.append(line, text);
	}
	for (const label of categoryLabels(data, scale)) {
		const text = svgElement("text", { x: label.x, y: label.y, "text-anchor": "middle", class: "chart-axis-label" });
		// A name wrapped to fit its bar takes a line under the first.
		if (label.lines) {
			label.lines.forEach((line, index) => {
				const span = svgElement("tspan", { x: label.x, ...(index ? { dy: 10 } : {}) });
				span.textContent = line;
				text.append(span);
			});
		} else text.textContent = label.text;
		svg.append(text);
	}
	body.append(navigableChart(svg, title, data));
	appendChartLegend(body, data, chart.size);
	appendChartTruncation(body, data, chart.size);
}

// renderWaterfallChart draws each row as a step up or down from where the
// last one ended, joined by thin connectors, and a Total bar at the end.
function renderWaterfallChart(body, chart, data, title) {
	const waterfall = waterfallData(data);
	const scale = cartesianScale(chart.size, waterfall);
	const svg = svgElement("svg", { viewBox: `0 0 ${scale.width} ${scale.height}`, role: "img", "aria-label": title });
	appendAxisTitles(svg, scale);
	for (const tick of axisTicks(scale)) {
		svg.append(svgElement("line", { x1: scale.plot.left, y1: tick.y, x2: scale.width - scale.plot.right, y2: tick.y, class: "chart-grid-line" }));
		const label = svgElement("text", { x: scale.plot.left - 6, y: tick.y + 3, "text-anchor": "end", class: "chart-axis-label" });
		label.textContent = chartValueText(tick.value, waterfall.measure, true);
		svg.append(label);
	}
	const { marks, connectors } = waterfallMarks(waterfall, scale);
	for (const connector of connectors) svg.append(svgElement("line", { x1: connector.x1, y1: connector.y, x2: connector.x2, y2: connector.y, class: "chart-waterfall-connector" }));
	for (const bar of marks) {
		const mark = svgElement("rect", { x: bar.x, y: bar.y, width: bar.width, height: bar.height, rx: 1, fill: bar.color, class: `chart-mark chart-waterfall-${bar.kind}` });
		const caption = svgElement("title");
		caption.textContent = waterfallTitle(waterfall, bar);
		mark.append(caption);
		// A row's bar opens the rows behind it; the Total, the rows behind them all.
		const path = bar.kind === "total" ? [] : waterfall.categories[bar.categoryIndex].path || [];
		mark.addEventListener("click", () => {
			if (!data.fromCells) drillThroughPivot(path);
			else if (bar.kind !== "total") goToMark(data, bar.categoryIndex, 0);
		});
		svg.append(mark);
		if (bar.label) {
			const text = svgElement("text", { x: bar.label.x, y: bar.label.y, "text-anchor": "middle", class: "chart-data-label" });
			text.textContent = waterfallLabelText(bar, waterfall.measure);
			svg.append(text);
		}
	}
	svg.append(svgElement("line", { x1: scale.plot.left, y1: scale.baseline, x2: scale.width - scale.plot.right, y2: scale.baseline, class: "chart-zero-line" }));
	for (const label of waterfallCategoryLabels(waterfall, scale)) {
		const text = svgElement("text", { x: label.x, y: label.y, "text-anchor": "middle", class: "chart-axis-label" });
		text.textContent = label.text;
		svg.append(text);
	}
	body.append(navigableChart(svg, title, data));
	appendChartLegend(body, waterfall);
	appendChartTruncation(body, data, chart.size);
}

// renderHorizontalBarChart draws bars along a value axis at the bottom, with
// the categories down the left, for long names or a ranking read top down.
function renderHorizontalBarChart(body, chart, data, title) {
	const layout = horizontalBarLayout(chart.size, data);
	const svg = svgElement("svg", { viewBox: `0 0 ${layout.width} ${layout.height}`, role: "img", "aria-label": title });
	const valueTexts = axisTickTexts(layout.ticks.map((tick) => tick.value), data.measure);
	for (const [index, tick] of layout.ticks.entries()) {
		svg.append(svgElement("line", { x1: tick.x, y1: layout.plot.top, x2: tick.x, y2: layout.axisY, class: "chart-grid-line" }));
		const label = svgElement("text", { x: tick.x, y: layout.axisY + 13, "text-anchor": "middle", class: "chart-axis-label" });
		label.textContent = valueTexts[index];
		svg.append(label);
	}
	for (const bar of layout.bars) {
		const mark = svgElement("rect", { x: bar.x, y: bar.y, width: bar.width, height: bar.height, rx: 1, fill: barColor(data, bar), class: "chart-mark" });
		appendMark(svg, mark, data, bar.categoryIndex, bar.seriesIndex, bar.value, markTitle(data, bar.categoryIndex, bar.seriesIndex, bar.value));
		if (bar.label) {
			const text = svgElement("text", { x: bar.label.x, y: bar.label.y, "text-anchor": bar.label.anchor, class: "chart-data-label" });
			text.textContent = chartLabelText(bar.value, data.series[bar.seriesIndex].measure || data.measure, data.series[bar.seriesIndex].values);
			svg.append(text);
		}
	}
	appendChangeLabels(svg, layout.changes, "start");
	svg.append(svgElement("line", { x1: layout.zero, y1: layout.plot.top, x2: layout.zero, y2: layout.axisY, class: "chart-zero-line" }));
	for (const label of layout.categoryLabels) {
		const text = svgElement("text", { x: label.x, y: label.y, "text-anchor": "end", class: "chart-axis-label" });
		text.textContent = label.text;
		svg.append(text);
	}
	if (layout.target) {
		const line = svgElement("line", { x1: layout.target.x, y1: layout.target.y1, x2: layout.target.x, y2: layout.target.y2, class: "chart-target-line" });
		const caption = svgElement("title");
		caption.textContent = `${layout.target.label.text} · ${chartValueText(data.config.target, data.measure)}`;
		line.append(caption);
		const text = svgElement("text", { x: layout.target.label.x, y: layout.target.label.y, "text-anchor": "middle", class: "chart-target-label" });
		text.textContent = layout.target.label.text;
		svg.append(line, text);
	}
	body.append(navigableChart(svg, title, data));
	appendChartLegend(body, data, chart.size);
	appendChartTruncation(body, data, chart.size);
}

function renderPieChart(body, chart, data, title) {
	const layout = pieSlices(data, chart.size);
	const svg = svgElement("svg", { viewBox: `0 0 ${layout.width} ${layout.height}`, role: "img", "aria-label": title });
	for (const slice of layout.slices) {
		const mark = svgElement("path", { d: slice.path, fill: slice.color, class: "chart-mark chart-slice" });
		appendMark(svg, mark, data, slice.categoryIndex, -1, slice.value, sliceTitle(data, slice));
		if (slice.label) {
			const label = svgElement("text", { x: slice.label.x, y: slice.label.y, "text-anchor": "middle", class: "chart-slice-label" });
			label.textContent = slice.label.text;
			svg.append(label);
		}
	}
	if (layout.inner) {
		// The centre is the whole of the ring: the slices drawn. With a top 10
		// or a cut list that is less than the pivot's grand total, which the
		// centre's tooltip gives.
		// The tooltip is the group's, so the centre's text is only the total.
		const centre = svgElement("g", { class: "chart-donut-centre" });
		const caption = svgElement("title");
		caption.textContent = donutCentreTitle(layout.sum, data.total, data.measure);
		const total = svgElement("text", { x: layout.cx, y: layout.cy + 5, "text-anchor": "middle", class: "chart-donut-total" });
		total.textContent = chartValueText(layout.sum, data.measure, true);
		centre.append(caption, total);
		svg.append(centre);
	}
	body.append(navigableChart(svg, title, data));
	appendChartLegend(body, data, chart.size);
	appendChartTruncation(body, data, chart.size);
}

function renderScatterChart(body, chart, data, title) {
	const layout = scatterLayout(data, chart.size);
	const xLabel = measureName(data.measure);
	const yLabel = measureName(data.yMeasure);
	const svg = svgElement("svg", { viewBox: `0 0 ${layout.width} ${layout.height}`, role: "img", "aria-label": title });
	for (const tick of layout.yTicks) {
		svg.append(svgElement("line", { x1: layout.plot.left, y1: tick.y, x2: layout.width - layout.plot.right, y2: tick.y, class: "chart-grid-line" }));
		const label = svgElement("text", { x: layout.plot.left - 6, y: tick.y + 3, "text-anchor": "end", class: "chart-axis-label" });
		label.textContent = tick.text;
		svg.append(label);
	}
	for (const tick of layout.xTicks) {
		const label = svgElement("text", { x: tick.x, y: layout.height - 24, "text-anchor": "middle", class: "chart-axis-label" });
		label.textContent = tick.text;
		svg.append(label);
	}
	const xName = svgElement("text", { x: layout.plot.left + layout.plotWidth / 2, y: layout.height - 6, "text-anchor": "middle", class: "chart-axis-title" });
	xName.textContent = xLabel;
	const yName = svgElement("text", { x: 12, y: layout.plot.top + layout.plotHeight / 2, "text-anchor": "middle", class: "chart-axis-title", transform: `rotate(-90 12 ${layout.plot.top + layout.plotHeight / 2})` });
	yName.textContent = yLabel;
	svg.append(xName, yName);
	for (const point of layout.points) {
		const mark = svgElement("circle", { cx: point.cx, cy: point.cy, r: 4, fill: seriesColor(data, point.seriesIndex), "fill-opacity": .8, class: "chart-mark" });
		appendMark(svg, mark, data, point.categoryIndex, point.seriesIndex, point.x, pointTitle(data, point, xLabel, yLabel));
	}
	body.append(navigableChart(svg, title, data));
	appendChartLegend(body, data, chart.size);
	appendChartTruncation(body, data, chart.size);
}

// renderChartTable shows the chart's numbers as a table, in a region the
// keyboard can scroll.
function renderChartTable(body, data, title) {
	const content = chartTable(data, {
		rowLabel: data.fromCells ? data.categoryName || "" : pivotRowHeading(state.pivot.rows, state.availableColumns) || "Pivot",
		valueLabel: measureName(data.measure),
		yLabel: data.yMeasure ? measureName(data.yMeasure) : "",
	});
	const scroller = document.createElement("div");
	scroller.className = "chart-table";
	scroller.tabIndex = 0;
	scroller.setAttribute("role", "region");
	scroller.setAttribute("aria-label", `${title} as a table`);
	const table = document.createElement("table");
	const line = (cells, heading) => {
		const row = document.createElement("tr");
		cells.forEach((text, index) => {
			const cell = document.createElement(heading || index === 0 ? "th" : "td");
			cell.scope = heading ? "col" : index === 0 ? "row" : "";
			cell.textContent = text;
			row.append(cell);
		});
		return row;
	};
	const head = document.createElement("thead");
	head.append(line(content.headings, true));
	const rows = document.createElement("tbody");
	rows.append(...content.rows.map((cells) => line(cells, false)));
	table.append(head, rows);
	const note = truncationText(data);
	if (note) {
		const caption = document.createElement("caption");
		caption.textContent = note;
		table.prepend(caption);
	}
	scroller.append(table);
	body.append(scroller);
}

// renderChartBody fills a card's body for a chart and the current pivot matrix
// (null when there is no pivot). `title` is the chart's accessible name.
export function renderChartBody(body, chart, matrix, title) {
	body.replaceChildren();
	const spans = coveredSpans(state.pivotResult);
	// Months of the year beside their years are judged a month at a time.
	const partialPoint = (path) => (monthsWithYears(path) === path ? null : partialOf(path));
	const partialOf = (path) => chartPartialNote(path, spans, (steps) => matrix?.labelFor?.(steps) || String(steps[0]?.value ?? ""));
	const data = matrix ? chartDataOf(matrix, chart.config, { partialOf, partialPoint, maxCategories: categoryLimitFor(chart.config?.type), maxSeries: maximumChartSeries, measureLabel: pivotMeasureLabel }) : null;
	if (data && !data.fromCells) {
		const plotted = [...new Set(data.series.map((series) => series.measureIndex))].map((index) => matrix.measures[index]);
		// A Top N or value filter keeps some of the rows, which are the categories.
		const rule = state.pivot?.rowRule;
		data.rowsLeftOut = Boolean(rule && (rule.limit > 0 || rule.operator)) && !data.config.switched && state.pivotResult?.otherGroups !== 0;
		if (data.hasHidden && state.pivot?.hideBelow) data.hiddenRule = groupsRule(state.pivot.hideBelow, state.pivot.hideOf ? state.availableColumns.find((column) => column.key === state.pivot.hideOf)?.label || state.pivot.hideOf : "");
		data.coverage = calendarCoverageText({ fields: [...matrix.rowFields, ...matrix.columnFields], measures: plotted, filters: state.pivotResult?.conditions, spans });
	}
	const view = chartBodyState(matrix, data);
	if (view.kind === "empty") {
		const empty = document.createElement("div");
		empty.className = "chart-card-empty";
		empty.textContent = view.message;
		body.append(empty);
		return;
	}
	if (data.config.showTable) {
		renderChartTable(body, data, title);
		return;
	}
	if (view.kind === "kpi") {
		const kpi = document.createElement("div");
		kpi.className = "chart-kpi";
		kpi.title = "Click to show underlying rows";
		const value = document.createElement("strong");
		value.textContent = chartValueText(data.total, data.measure);
		const label = document.createElement("span");
		label.textContent = measureName(data.measure);
		kpi.append(value, label);
		kpi.addEventListener("click", () => drillThroughPivot([]));
		body.append(kpi);
		return;
	}
	if (view.kind === "pie") renderPieChart(body, chart, data, title);
	else if (view.kind === "scatter") renderScatterChart(body, chart, data, title);
	else if (data.config.type === "horizontal_bar") renderHorizontalBarChart(body, chart, data, title);
	else if (data.config.type === "waterfall") renderWaterfallChart(body, chart, data, title);
	else renderCartesianChart(body, chart, data, title);
}
