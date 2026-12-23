(function initializeChartModel(root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineCharts = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function chartModelFactory() {
	"use strict";

	const chartTypes = new Set(["bar", "stacked_bar", "line", "pie", "donut", "scatter", "kpi"]);

	function clamp(value, minimum, maximum, fallback) {
		const number = Number(value);
		return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
	}

	function normalizeChartConfig(config, measureCount = Number.MAX_SAFE_INTEGER) {
		const source = config && typeof config === "object" ? config : {};
		const lastMeasure = Math.max(0, measureCount - 1);
		const measureIndex = Math.floor(clamp(source.measureIndex, 0, lastMeasure, 0));
		// A scatter chart plots a second value up the vertical axis.
		const yMeasureIndex = Math.floor(clamp(source.yMeasureIndex, 0, lastMeasure, Math.min(1, lastMeasure)));
		return {
			type: chartTypes.has(source.type) ? source.type : "bar",
			measureIndex,
			yMeasureIndex,
			showLegend: source.showLegend !== false,
			showLabels: source.showLabels === true,
			// "value" orders bars and slices largest first; otherwise the pivot's order.
			...(source.sort === "value" ? { sort: "value" } : {}),
			...(source.showTable === true ? { showTable: true } : {}),
		};
	}

	function normalizeChartObject(object, idFactory = () => `chart-${Date.now()}`) {
		const source = object && typeof object === "object" ? object : {};
		return {
			id: typeof source.id === "string" && source.id ? source.id : idFactory(),
			type: "chart",
			name: typeof source.name === "string" && source.name.trim() ? source.name.trim().slice(0, 80) : "Pivot chart",
			title: typeof source.title === "string" ? source.title.trim().slice(0, 120) : "",
			sourceObjectId: typeof source.sourceObjectId === "string" ? source.sourceObjectId : "",
			anchor: {
				x: Math.round(clamp(source.anchor?.x, 0, 10000, 24)),
				y: Math.round(clamp(source.anchor?.y, 0, 10000, 24)),
			},
			size: {
				width: Math.round(clamp(source.size?.width, 320, 1600, 640)),
				height: Math.round(clamp(source.size?.height, 220, 1000, 360)),
			},
			config: normalizeChartConfig(source.config),
			runtime: null,
		};
	}

	function leafNodes(nodes) {
		const leaves = [];
		const visit = (items) => {
			for (const node of items || []) {
				if (node.children?.length) visit(node.children);
				else leaves.push(node);
			}
		};
		visit(nodes);
		return leaves;
	}

	function buildChartData(matrix, chartConfig, limits = {}) {
		const config = normalizeChartConfig(chartConfig, matrix?.measures?.length || 0);
		const measure = matrix?.measures?.[config.measureIndex];
		if (!matrix || !measure) return null;
		const measureKey = matrix.aggregateKey(measure);
		const maxCategories = Math.floor(clamp(limits.maxCategories, 1, 100, 30));
		const maxSeries = Math.floor(clamp(limits.maxSeries, 1, 30, 12));
		const leaves = leafNodes(matrix.rows);
		// Sorted before the limit is applied, so a long list keeps its largest.
		const orderOf = (node) => {
			const value = matrix.rowTotals?.get?.(node.key)?.[measureKey];
			return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? -Infinity : Number(value);
		};
		const sorted = config.sort === "value" && ["bar", "stacked_bar", "pie", "donut"].includes(config.type);
		const allCategories = sorted ? leaves.map((node) => [node, orderOf(node)]).sort((a, b) => (a[1] === b[1] ? 0 : b[1] - a[1])).map(([node]) => node) : leaves;
		const allSeries = matrix.columns || [];
		const categories = allCategories.slice(0, maxCategories).map((node) => ({
			key: node.key,
			label: (node.path?.length && matrix.labelFor ? matrix.labelFor(node.path) : "") || node.label,
			path: (node.path || []).map((part) => ({ ...part })),
		}));
		const series = allSeries.slice(0, maxSeries).map((column) => ({
			key: column.key,
			label: column.label,
			path: (column.path || []).map((part) => ({ ...part })),
			values: categories.map((category) => {
				// A value shown as a share or a change is drawn as the grid shows it.
				const value = matrix.shownValue ? matrix.shownValue(measure, category.key, column.key) : matrix.cells.get(`${category.key}\u001f${column.key}`)?.[measureKey];
				return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
			}),
		}));
		const total = matrix.grandTotal?.[measureKey];
		const numberOrNull = (value) => (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);
		// Each category's own total (the pivot's row total), for one-slice-per-row charts.
		const totals = categories.map((category) => numberOrNull(matrix.shownRowTotal ? matrix.shownRowTotal(measure, category.key) : matrix.rowTotals?.get?.(category.key)?.[measureKey]));
		const yMeasure = matrix.measures[config.yMeasureIndex];
		const yMeasureKey = yMeasure ? matrix.aggregateKey(yMeasure) : "";
		// Scatter points pair the two values of the same pivot cell.
		const points = config.type === "scatter" && yMeasure && config.yMeasureIndex !== config.measureIndex
			? series.flatMap((column, seriesIndex) => categories.map((category, categoryIndex) => {
				const cell = matrix.cells.get(`${category.key}\u001f${column.key}`);
				const x = numberOrNull(cell?.[measureKey]);
				const y = numberOrNull(cell?.[yMeasureKey]);
				return x === null || y === null ? null : { categoryIndex, seriesIndex, x, y };
			})).filter(Boolean)
			: [];
		// A percentage keeps one decimal unless the value's own format is
		// Percentage (as percentDecimals in web/app/pivot-draft.js).
		const ownDecimals = Number(measure.decimals);
		const percentDecimals = measure.format === "percent" && Number.isInteger(ownDecimals) && ownDecimals >= 0 ? ownDecimals : 1;
		// A value left on Automatic takes its column's currency, as the pivot's cells do.
		const automatic = !measure.format || measure.format === "automatic";
		const plainMeasure = automatic && matrix.valueType?.(measureKey) === "currency" ? { ...measure, format: "currency" } : measure;
		const shownMeasure = matrix.shownAsPercent?.(measure) ? { ...measure, format: "percent", decimals: percentDecimals } : plainMeasure;
		return {
			config,
			measure: shownMeasure,
			measureKey,
			yMeasure: yMeasure || null,
			yMeasureKey,
			categories,
			series,
			totals,
			points,
			total: Number.isFinite(Number(total)) ? Number(total) : null,
			truncatedCategories: allCategories.length > categories.length,
			truncatedSeries: allSeries.length > series.length,
		};
	}

	return { buildChartData, normalizeChartConfig, normalizeChartObject };
});
