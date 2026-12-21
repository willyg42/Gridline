// A chart as a table: the same numbers the plot draws, as text. And the kind of
// chart a pivot suggests. Pure functions.
import { splitDimension } from "./field-keys.js";
import { chartValueText, isPie } from "./chart-view.js";

// chartTable returns { headings, rows } for a chart's data; the first column
// names the category and the others are formatted numbers.
export function chartTable(data, { rowLabel = "", valueLabel = "Value", yLabel = "" } = {}) {
	const { categories, series, config } = data;
	const text = (value) => chartValueText(value, data.measure);
	if (config.type === "kpi") return { headings: ["", valueLabel], rows: [["Total", text(data.total)]] };
	if (isPie(config.type)) {
		const sum = data.totals.reduce((total, value) => total + (value > 0 ? value : 0), 0);
		const share = (value) => (value > 0 && sum ? `${((value / sum) * 100).toFixed(1)}%` : "—");
		return { headings: [rowLabel, valueLabel, "Share"], rows: categories.map((category, index) => [category.label, text(data.totals[index]), share(data.totals[index])]) };
	}
	if (config.type === "scatter") {
		const several = series.length > 1;
		return {
			headings: [rowLabel, ...(several ? ["Series"] : []), valueLabel, yLabel],
			rows: data.points.map((point) => [categories[point.categoryIndex].label, ...(several ? [series[point.seriesIndex].label] : []), text(point.x), chartValueText(point.y, data.yMeasure)]),
		};
	}
	return {
		headings: [rowLabel, ...(series.length > 1 ? series.map((item) => item.label) : [valueLabel])],
		rows: categories.map((category, index) => [category.label, ...series.map((item) => text(item.values[index]))]),
	};
}

// suggestedChart is what a new chart starts as: a date down the rows is a line,
// two values for each category a scatter, and anything else bars, largest first
// unless the pivot has an order of its own.
export function suggestedChart(pivot, columns) {
	const [field] = pivot.rows;
	const { column, bucket } = splitDimension(field || "");
	const single = pivot.rows.length === 1;
	if (single && (bucket || columns.find((candidate) => candidate.key === column)?.type === "date")) return { type: "line", sort: "pivot" };
	if (single && !pivot.columns.length && pivot.measures.length === 2) return { type: "scatter", sort: "pivot" };
	return { type: "bar", sort: single && !pivot.labelSort && !pivot.rowRule ? "value" : "pivot" };
}
