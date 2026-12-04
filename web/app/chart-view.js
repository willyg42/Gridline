// The numbers and decisions behind drawing a pivot chart: value text, the
// plot's scale, where each bar, point and label goes, what to say when there is
// nothing to draw, and how a card is placed, moved and resized. Pure functions;
// the SVG and the cards that use them live in chart-render.js and charts.js.
// (The shaping of pivot data into series is in web/chart-model.js.)

export const chartPalette = ["#2563eb", "#7c3aed", "#0f9f7f", "#e67e22", "#db3f66", "#16a3c7", "#667085", "#9a6b32", "#4c7d3b", "#a44da8", "#3f6ba8", "#c4573d"];
export const paletteColor = (index) => chartPalette[index % chartPalette.length];

export const minimumChartSize = { width: 320, height: 220 };
export const maximumChartSize = { width: 1600, height: 1000 };
export const defaultChartSize = { width: 640, height: 360 };
export const maximumChartCategories = 30;
export const maximumChartSeries = 12;

export const needsPivotMessage = "Build a pivot table before creating a chart.";

// chartValueText formats a value the way the pivot value it charts is formatted.
// The compact form is for axis and data labels.
export function chartValueText(value, measure, compact = false) {
	if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
	const format = measure?.format || "automatic";
	const chosen = measure?.decimals === null || measure?.decimals === undefined || measure.decimals === "" ? NaN : Number(measure.decimals);
	// Automatic: counts are whole numbers; other aggregates keep fractions.
	const automatic = measure?.function === "count" ? 0 : compact ? 1 : 2;
	const decimals = Number.isInteger(chosen) ? chosen : automatic;
	const options = { maximumFractionDigits: decimals, minimumFractionDigits: compact ? 0 : decimals };
	if (compact) options.notation = "compact";
	if (format === "currency") Object.assign(options, { style: "currency", currency: "USD" });
	if (format === "percent") Object.assign(options, { style: "percent" });
	return new Intl.NumberFormat("en-US", options).format(Number(value));
}

// chartTitleText is the chart's own title, or "<value> by <row fields>".
export function chartTitleText(chart, measureLabel, rowLabels) {
	return chart.title || `${measureLabel} by ${rowLabels.join(" and ")}`;
}

// chartDrillPath is the pivot path (row values, then column values) behind one mark.
export function chartDrillPath(data, categoryIndex, seriesIndex) {
	return [...(data.categories[categoryIndex]?.path || []), ...(data.series[seriesIndex]?.path || [])];
}

export const legendVisible = (data) => Boolean(data.config.showLegend) && data.config.type !== "kpi" && data.series.length >= 2;

// truncationText says how much of a large pivot is charted, or "" if all of it is.
export function truncationText(data) {
	if (!data.truncatedCategories && !data.truncatedSeries) return "";
	return `Showing first ${data.categories.length} categories${data.truncatedSeries ? ` and ${data.series.length} series` : ""}`;
}

// chartBodyState decides what a chart card shows: a message, the number tile, or the plot.
export function chartBodyState(matrix, data) {
	if (!matrix) return { kind: "empty", message: "The linked pivot is not available. Build or refresh the pivot to update this chart." };
	if (!data) return { kind: "empty", message: "The selected pivot measure is no longer available. Edit this chart to choose another value." };
	if (data.config.type === "kpi") return { kind: "kpi" };
	if (!data.categories.length || !data.series.length) return { kind: "empty", message: "No pivot values match the current filters." };
	return { kind: "plot" };
}

// cartesianScale lays out the plot area and maps values to heights.
export function cartesianScale(size, data) {
	const width = Math.max(280, size.width - 24);
	const height = Math.max(155, size.height - 62);
	const plot = { left: 48, top: data.config.showLegend ? 32 : 14, right: 12, bottom: 42 };
	const plotWidth = Math.max(1, width - plot.left - plot.right);
	const plotHeight = Math.max(1, height - plot.top - plot.bottom);
	const values = data.series.flatMap((series) => series.values).filter((value) => value !== null);
	const minimum = Math.min(0, ...values);
	const maximum = Math.max(0, ...values);
	const span = maximum - minimum || 1;
	const yFor = (value) => plot.top + (maximum - value) / span * plotHeight;
	return {
		width, height, plot, plotWidth, plotHeight, minimum, maximum, span, yFor, baseline: yFor(0),
		categoryWidth: plotWidth / Math.max(1, data.categories.length),
	};
}

// axisTicks are the five grid lines with the value each stands for.
export function axisTicks(scale) {
	return Array.from({ length: 5 }, (_, step) => ({
		y: scale.plot.top + scale.plotHeight * step / 4,
		value: scale.maximum - scale.span * step / 4,
	}));
}

const showsLabel = (data, scale) => Boolean(data.config.showLabels) && scale.categoryWidth >= 34;

// barMarks places every bar: grouped by category, one per series, down from zero for negatives.
export function barMarks(data, scale) {
	const groupWidth = Math.min(scale.categoryWidth * .76, 60);
	const barWidth = Math.max(1, groupWidth / Math.max(1, data.series.length));
	const marks = [];
	data.categories.forEach((category, categoryIndex) => {
		data.series.forEach((series, seriesIndex) => {
			const value = series.values[categoryIndex];
			if (value === null) return;
			const x = scale.plot.left + scale.categoryWidth * categoryIndex + (scale.categoryWidth - groupWidth) / 2 + barWidth * seriesIndex;
			const y = value >= 0 ? scale.yFor(value) : scale.baseline;
			const height = Math.max(1, Math.abs(scale.yFor(value) - scale.baseline));
			marks.push({
				categoryIndex, seriesIndex, value, x, y, width: Math.max(1, barWidth - 1), height,
				label: showsLabel(data, scale) ? { x: x + barWidth / 2, y: value >= 0 ? y - 4 : y + height + 10 } : null,
			});
		});
	});
	return marks;
}

// linePoints places each series' line and its points.
export function linePoints(data, scale) {
	return data.series.map((series, seriesIndex) => {
		let path = "";
		const points = [];
		series.values.forEach((value, categoryIndex) => {
			if (value === null) return;
			const x = scale.plot.left + scale.categoryWidth * (categoryIndex + .5);
			const y = scale.yFor(value);
			path += `${path ? " L" : "M"} ${x} ${y}`;
			points.push({ categoryIndex, value, x, y, label: showsLabel(data, scale) ? { x, y: y - 7 } : null });
		});
		return { seriesIndex, path, points };
	});
}

// categoryLabels are the axis labels: every nth category so they do not collide, shortened if long.
export function categoryLabels(data, scale) {
	const step = Math.max(1, Math.ceil(data.categories.length / Math.max(1, Math.floor(scale.plotWidth / 75))));
	const labels = [];
	data.categories.forEach((category, index) => {
		if (index % step) return;
		labels.push({
			x: scale.plot.left + scale.categoryWidth * (index + .5),
			y: scale.height - 19,
			text: category.label.length > 16 ? `${category.label.slice(0, 15)}…` : category.label,
		});
	});
	return labels;
}

// markTitle is the hover text of a bar or point.
export const markTitle = (data, categoryIndex, seriesIndex, value) => `${data.categories[categoryIndex].label} · ${data.series[seriesIndex].label}: ${chartValueText(value, data.measure)}`;

// displaySize is the size a card is drawn at: its saved size, but never more than
// fits in the layer from where it sits, and never below the minimum.
export function displaySize(chart, available) {
	const width = available.width || chart.size.width;
	const height = available.height || chart.size.height;
	return {
		width: Math.max(minimumChartSize.width, Math.min(chart.size.width, width - Math.min(chart.anchor.x, Math.max(0, width - minimumChartSize.width)))),
		height: Math.max(minimumChartSize.height, Math.min(chart.size.height, height - Math.min(chart.anchor.y, Math.max(0, height - minimumChartSize.height)))),
	};
}

// movedAnchor is a card's position after dragging, kept inside the layer.
export function movedAnchor(startAnchor, delta, layer, card) {
	const maxX = Math.max(0, layer.width - card.width);
	const maxY = Math.max(0, layer.height - card.height);
	return {
		x: Math.round(Math.max(0, Math.min(maxX, startAnchor.x + delta.x))),
		y: Math.round(Math.max(0, Math.min(maxY, startAnchor.y + delta.y))),
	};
}

// resizedSize is a card's size after dragging its corner, within the allowed range.
export function resizedSize(startSize, delta) {
	return {
		width: Math.round(Math.max(minimumChartSize.width, Math.min(maximumChartSize.width, startSize.width + delta.x))),
		height: Math.round(Math.max(minimumChartSize.height, Math.min(maximumChartSize.height, startSize.height + delta.y))),
	};
}

// newChartAnchor places a new chart in the bottom-right corner of the chart
// layer, where it is least likely to cover the pivot's row labels, and staggers
// each further chart so it does not cover the last one. Without a layer size it
// falls back to the top-left corner.
export function newChartAnchor(existingCount, layer = null, size = null) {
	const step = { x: existingCount * 26, y: existingCount * 22 };
	if (!layer || !size) return { x: 24 + step.x, y: 24 + step.y };
	return {
		x: Math.max(0, layer.width - size.width - 24 - step.x),
		y: Math.max(0, layer.height - size.height - 24 - step.y),
	};
}

// dialogOptions: a number tile has neither legend nor data labels.
export const dialogOptions = (type) => ({ legendDisabled: type === "kpi", labelsDisabled: type === "kpi" });

// clampedMeasureIndex keeps a saved value choice inside the pivot's current values.
export const clampedMeasureIndex = (index, measureCount) => Math.min(index || 0, Math.max(0, measureCount - 1));
