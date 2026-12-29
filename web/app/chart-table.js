// A chart as a table: the same numbers the plot draws, as text. And the kind of
// chart a pivot suggests. Pure functions.
import { bandOf, splitDimension } from "./field-keys.js";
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

// suggestedChart is what a new chart starts as: dates along the category axis
// are a line, a line per series when there are several (months by region),
// and anything else bars, largest first unless the pivot has an order of its
// own. Dates across the columns (Region by Month) go along the axis, rows and
// columns switched, so every month is drawn rather than the latest few as
// series, a line per region. Groups over dates down the rows (Region, then
// Month) are a line per group too. Two values over dates alone start as bars,
// as an inserted chart does; Scatter is a choice, for two values that are
// compared with each other. A line over two or three dates says little, so with
// several series (`rows` by `columns` as the pivot has them) and so few dates
// it is bars side by side, the pivot's rows along the axis.
const fewestDatesForALine = 4;

export function suggestedChart(pivot, columns, { rows = 0, columns: across = 0 } = {}) {
	const [field] = pivot.rows;
	const isDate = (key) => {
		const { column, bucket } = splitDimension(key || "");
		// Days of the week and bands of a number are a category like any other; months of the year, a line.
		if (bucket === "weekday" || bandOf(bucket)) return false;
		return Boolean(bucket) || columns.find((candidate) => candidate.key === column)?.type === "date";
	};
	const single = pivot.rows.length === 1;
	const columnFields = pivot.columns || [];
	const fewDates = (dates, series) => dates > 0 && dates < fewestDatesForALine && series > 1;
	if (single && columnFields.length && isDate(field) && fewDates(rows, across)) return { type: "bar", sort: "pivot" };
	if (single && columnFields.length === 1 && isDate(columnFields[0]) && fewDates(across, rows)) return { type: "bar", sort: "pivot" };
	if (single && isDate(field)) return { type: "line", sort: "pivot" };
	if (single && columnFields.length === 1 && isDate(columnFields[0])) return { type: "line", sort: "pivot", switched: true };
	// Region then Month, nothing across: the chart draws a line per region.
	if (pivot.rows.length >= 2 && !columnFields.length && isDate(pivot.rows.at(-1)) && !pivot.rows.slice(0, -1).some(isDate)) return { type: "line", sort: "pivot" };
	return { type: "bar", sort: single && !splitDimension(field).bucket && !pivot.labelSort && !pivot.rowRule ? "value" : "pivot" };
}
